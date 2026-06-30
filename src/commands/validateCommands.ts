/**
 * Commands for on-demand validation (linting) of JavaDoc comments,
 * surfaced via the command palette, editor context menu, and explorer context menu.
 *
 * These commands are deliberately separate from generation: they never modify
 * documentation content except in the "fix all" / "fix issue" paths, where the
 * fix is applied via the standard generation pipeline (regenerating the
 * affected comment block from scratch, which is correct for every quick-fix
 * kind since a freshly generated block always satisfies all lint rules).
 */
import * as vscode from 'vscode';
import { JavaDocDiagnosticsManager, issuesToDiagnostics, refreshSymbolIndexFromUnits } from '../providers/diagnosticsManager';
import { scanWorkspaceJavaFiles, parseDocument } from '../services/workspaceScanner';
import { buildSymbolIndex, detectBrokenLinks } from '../analyzers/linkAnalyzer';
import { lintCompilationUnit } from '../analyzers/lintAnalyzer';
import { readConfig } from '../config/configuration';
import { allTypesIn, allMethodsIn, allFieldsIn } from '../utils/astTraversal';
import { planTypeEdit, planMethodEdit, planFieldEdit, appendEditsToWorkspaceEdit, PlannedEdit } from '../services/editPlanner';
import type { GenerationContext } from '../generators/javadocGenerator';
import type { LintIssue, LintSeverityCounts } from '../models/coverage';
import { logger } from '../utils/logger';

/** Tallies issues by severity for a concise summary line. */
function countBySeverity(issues: LintIssue[]): LintSeverityCounts {
  const counts: LintSeverityCounts = { error: 0, warning: 0, info: 0, hint: 0 };
  for (const issue of issues) {
    if (issue.severity === 'off') {
      continue;
    }
    counts[issue.severity] += 1;
  }
  return counts;
}

/** Renders a `LintSeverityCounts` as a short human-readable summary, e.g. "3 errors, 2 warnings". */
function formatCounts(counts: LintSeverityCounts): string {
  const parts: string[] = [];
  if (counts.error > 0) {
    parts.push(`${counts.error} error${counts.error === 1 ? '' : 's'}`);
  }
  if (counts.warning > 0) {
    parts.push(`${counts.warning} warning${counts.warning === 1 ? '' : 's'}`);
  }
  if (counts.info > 0) {
    parts.push(`${counts.info} info`);
  }
  if (counts.hint > 0) {
    parts.push(`${counts.hint} hint${counts.hint === 1 ? '' : 's'}`);
  }
  return parts.length > 0 ? parts.join(', ') : 'no issues';
}

function buildContext(extensionContext: vscode.ExtensionContext, document: vscode.TextDocument, overwriteExisting: boolean): GenerationContext {
  const config = readConfig(document.uri);
  return {
    config: { ...config, overwriteExisting },
    extensionContext,
    workspaceFolder: vscode.workspace.getWorkspaceFolder(document.uri),
    sourceText: document.getText()
  };
}

/**
 * Registers `javadocPro.validateFile`: lints the active editor's document and
 * publishes diagnostics to the Problems panel, then shows a summary notification.
 */
function registerValidateFile(diagnostics: JavaDocDiagnosticsManager): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.validateFile', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'java') {
      void vscode.window.showWarningMessage('JavaDoc Pro: open a Java file to validate.');
      return;
    }

    const issues = diagnostics.lintDocumentNow(editor.document);
    const counts = countBySeverity(issues);

    if (issues.length === 0) {
      void vscode.window.showInformationMessage('JavaDoc Pro: no issues found. ✓');
      return;
    }

    const action = await vscode.window.showWarningMessage(
      `JavaDoc Pro: ${formatCounts(counts)} found.`,
      'Show Problems'
    );
    if (action === 'Show Problems') {
      await vscode.commands.executeCommand('workbench.actions.view.problems');
    }
  });
}

/**
 * Registers `javadocPro.validateWorkspace`: scans every Java file in the workspace,
 * builds a cross-file symbol index (so `{@link}`/`@see` references can be checked
 * across file boundaries), lints each file, publishes diagnostics per file, and
 * reports an aggregate summary.
 */
function registerValidateWorkspace(diagnostics: JavaDocDiagnosticsManager): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.validateWorkspace', async () => {
    const config = readConfig();

    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'JavaDoc Pro: validating workspace',
        cancellable: true
      },
      async (progress, token) => {
        const scanned = await scanWorkspaceJavaFiles(config.excludeGlobs, undefined, (current, total, fileName) => {
          progress.report({ message: `Scanning ${fileName} (${current}/${total})`, increment: 100 / Math.max(total, 1) });
        });

        if (token.isCancellationRequested) {
          return;
        }

        const units = scanned.map((s) => s.unit);
        const index = buildSymbolIndex(units);
        refreshSymbolIndexFromUnits(diagnostics, units);

        const allIssues: LintIssue[] = [];
        let filesWithIssues = 0;

        for (const unit of units) {
          if (token.isCancellationRequested) {
            break;
          }
          const lintIssues = lintCompilationUnit(unit, config);
          const linkIssues = detectBrokenLinks(unit, index);
          const combined = [...lintIssues, ...linkIssues];

          if (combined.length > 0) {
            filesWithIssues += 1;
          }
          allIssues.push(...combined);

          try {
            const uri = vscode.Uri.file(unit.filePath);
            diagnostics.getCollection().set(uri, issuesToDiagnostics(combined));
          } catch (error) {
            logger.warn(`Failed to publish diagnostics for ${unit.filePath}: ${String(error)}`);
          }
        }

        const counts = countBySeverity(allIssues);
        if (allIssues.length === 0) {
          void vscode.window.showInformationMessage(
            `JavaDoc Pro: scanned ${units.length} file(s), no issues found. ✓`
          );
        } else {
          const action = await vscode.window.showWarningMessage(
            `JavaDoc Pro: ${formatCounts(counts)} across ${filesWithIssues} file(s).`,
            'Show Problems'
          );
          if (action === 'Show Problems') {
            await vscode.commands.executeCommand('workbench.actions.view.problems');
          }
        }
      }
    );
  });
}

/**
 * Registers `javadocPro.fixAllLintIssuesInFile`: finds every fixable issue in the
 * active file and resolves them in a single undoable edit by regenerating the
 * JavaDoc block for each affected member (the same robust "regenerate whole block"
 * strategy used by the single-issue quick fixes in the CodeActionProvider).
 */
function registerFixAllInFile(
  extensionContext: vscode.ExtensionContext,
  diagnostics: JavaDocDiagnosticsManager
): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.fixAllLintIssuesInFile', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'java') {
      void vscode.window.showWarningMessage('JavaDoc Pro: open a Java file to fix.');
      return;
    }

    const document = editor.document;
    const issues = diagnostics.lintDocumentNow(document);
    const fixableLines = new Set<number>();
    for (const issue of issues) {
      if (issue.quickFix) {
        fixableLines.add(issue.range.start.line);
      }
    }

    if (fixableLines.size === 0) {
      void vscode.window.showInformationMessage('JavaDoc Pro: nothing to fix in this file.');
      return;
    }

    const unit = parseDocument(document);
    const ctx = buildContext(extensionContext, document, true);

    const edits: PlannedEdit[] = [];

    for (const type of allTypesIn(unit)) {
      if (fixableLines.has(type.range.start.line)) {
        const planned = await planTypeEdit(type, document, ctx);
        if (planned) {
          edits.push(planned);
        }
      }
    }
    for (const method of allMethodsIn(unit)) {
      if (fixableLines.has(method.signatureRange.start.line) || fixableLines.has(method.range.start.line)) {
        const planned = await planMethodEdit(method, document, ctx);
        if (planned) {
          edits.push(planned);
        }
      }
    }
    for (const field of allFieldsIn(unit)) {
      if (fixableLines.has(field.range.start.line)) {
        const planned = await planFieldEdit(field, document, ctx);
        if (planned) {
          edits.push(planned);
        }
      }
    }

    if (edits.length === 0) {
      void vscode.window.showInformationMessage('JavaDoc Pro: nothing to fix in this file.');
      return;
    }

    const workspaceEdit = new vscode.WorkspaceEdit();
    appendEditsToWorkspaceEdit(workspaceEdit, document.uri, edits);
    await vscode.workspace.applyEdit(workspaceEdit);

    diagnostics.lintDocumentNow(document);
    void vscode.window.showInformationMessage(`JavaDoc Pro: fixed ${edits.length} item(s).`);
  });
}

/**
 * Registers `javadocPro.fixLintIssue`: programmatic single-issue fix, invoked with
 * a target URI and line number (used by tree view item commands, as opposed to
 * the CodeActionProvider which is invoked via the lightbulb). Regenerates the
 * JavaDoc block for whichever member starts at `line`.
 */
function registerFixLintIssue(extensionContext: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.fixLintIssue', async (uri?: vscode.Uri, line?: number) => {
    const targetUri = uri ?? vscode.window.activeTextEditor?.document.uri;
    if (!targetUri || typeof line !== 'number') {
      void vscode.window.showWarningMessage('JavaDoc Pro: no target specified for fix.');
      return;
    }

    const document = await vscode.workspace.openTextDocument(targetUri);
    const unit = parseDocument(document);
    const ctx = buildContext(extensionContext, document, true);

    let planned: PlannedEdit | null = null;

    for (const type of allTypesIn(unit)) {
      if (type.range.start.line === line) {
        planned = await planTypeEdit(type, document, ctx);
      }
    }
    for (const method of allMethodsIn(unit)) {
      if (method.signatureRange.start.line === line || method.range.start.line === line) {
        planned = await planMethodEdit(method, document, ctx);
      }
    }
    for (const field of allFieldsIn(unit)) {
      if (field.range.start.line === line) {
        planned = await planFieldEdit(field, document, ctx);
      }
    }

    if (!planned) {
      void vscode.window.showInformationMessage('JavaDoc Pro: nothing to fix at that location.');
      return;
    }

    const workspaceEdit = new vscode.WorkspaceEdit();
    appendEditsToWorkspaceEdit(workspaceEdit, targetUri, [planned]);
    await vscode.workspace.applyEdit(workspaceEdit);
  });
}

/** Registers all validation-related commands. Call once during activation. */
export function registerValidationCommands(
  extensionContext: vscode.ExtensionContext,
  diagnostics: JavaDocDiagnosticsManager
): void {
  extensionContext.subscriptions.push(
    registerValidateFile(diagnostics),
    registerValidateWorkspace(diagnostics),
    registerFixAllInFile(extensionContext, diagnostics),
    registerFixLintIssue(extensionContext)
  );
}
