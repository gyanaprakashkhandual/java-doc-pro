/**
 * Registers "update outdated JavaDoc" commands. Unlike generateCommands
 * (which skips members that already have non-empty JavaDoc), these
 * commands specifically target members whose existing comment has drifted
 * from the current signature — detected via the same staleness heuristic
 * used by the coverage analyzer — and regenerate just those.
 */

import * as vscode from 'vscode';
import { parseDocument, scanWorkspaceJavaFiles } from '../services/workspaceScanner';
import { readConfig } from '../config/configuration';
import { allMethodsIn } from '../utils/astTraversal';
import { appendEditsToWorkspaceEdit, planMethodEdit, PlannedEdit } from '../services/editPlanner';
import { GenerationContext } from '../generators/javadocGenerator';
import { JavaMethod } from '../models/javaAst';
import { logger } from '../utils/logger';

/** True if a method's documented @param names/order no longer match its actual parameters — the same check coverageAnalyzer uses. */
function isStale(method: JavaMethod): boolean {
  if (!method.javadoc || method.javadoc.isInheritDocOnly) return false;
  const docNames = method.javadoc.tags.filter((t) => t.tagName === 'param').map((t) => t.name);
  const actualNames = method.parameters.map((p) => p.name);
  if (docNames.length !== actualNames.length) return true;
  return actualNames.some((name, idx) => name !== docNames[idx]);
}

function registerUpdateOutdated(context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.updateOutdated', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'java') {
      vscode.window.showWarningMessage('JavaDoc Pro: open a Java file first.');
      return;
    }

    const document = editor.document;
    const unit = parseDocument(document);
    const staleMethods = allMethodsIn(unit).filter(isStale);

    if (staleMethods.length === 0) {
      vscode.window.showInformationMessage('JavaDoc Pro: no outdated JavaDoc found in this file.');
      return;
    }

    const config = readConfig(document.uri);
    // Force overwrite for this operation regardless of the global setting, since the whole point is replacing stale content.
    const ctx: GenerationContext = {
      config: { ...config, overwriteExisting: true },
      extensionContext: context,
      workspaceFolder: vscode.workspace.getWorkspaceFolder(document.uri),
      sourceText: document.getText()
    };

    const edits: PlannedEdit[] = [];
    for (const method of staleMethods) {
      const edit = await planMethodEdit(method, document, ctx);
      if (edit) edits.push(edit);
    }

    const workspaceEdit = new vscode.WorkspaceEdit();
    appendEditsToWorkspaceEdit(workspaceEdit, document.uri, edits);
    await vscode.workspace.applyEdit(workspaceEdit);
    vscode.window.showInformationMessage(`JavaDoc Pro: updated ${edits.length} outdated JavaDoc comment(s).`);
  });
}

function registerUpdateWorkspaceOutdated(context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.updateWorkspaceOutdated', async () => {
    const confirm = await vscode.window.showWarningMessage('JavaDoc Pro will scan the workspace and rewrite every outdated JavaDoc comment. Continue?', { modal: true }, 'Update');
    if (confirm !== 'Update') return;

    const config = readConfig();

    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'JavaDoc Pro: Scanning for outdated JavaDoc…', cancellable: true }, async (progress, token) => {
      const scanned = await scanWorkspaceJavaFiles(config.excludeGlobs, undefined, (current, total, fileName) => {
        progress.report({ message: `Checking ${fileName} (${current}/${total})` });
      });

      const workspaceEdit = new vscode.WorkspaceEdit();
      let totalEdits = 0;
      let filesChanged = 0;

      for (const { uri, unit } of scanned) {
        if (token.isCancellationRequested) break;
        const staleMethods = allMethodsIn(unit).filter(isStale);
        if (staleMethods.length === 0) continue;

        try {
          const document = await vscode.workspace.openTextDocument(uri);
          const ctx: GenerationContext = {
            config: { ...readConfig(uri), overwriteExisting: true },
            extensionContext: context,
            workspaceFolder: vscode.workspace.getWorkspaceFolder(uri),
            sourceText: document.getText()
          };

          const edits: PlannedEdit[] = [];
          for (const method of staleMethods) {
            const edit = await planMethodEdit(method, document, ctx);
            if (edit) edits.push(edit);
          }

          if (edits.length > 0) {
            appendEditsToWorkspaceEdit(workspaceEdit, uri, edits);
            totalEdits += edits.length;
            filesChanged++;
          }
        } catch (err) {
          logger.warn(`Failed to update outdated JavaDoc in ${uri.fsPath}`, err);
        }
      }

      if (totalEdits === 0) {
        vscode.window.showInformationMessage('JavaDoc Pro: no outdated JavaDoc comments found across the workspace.');
        return;
      }

      await vscode.workspace.applyEdit(workspaceEdit);
      vscode.window.showInformationMessage(`JavaDoc Pro: updated ${totalEdits} outdated JavaDoc comment(s) across ${filesChanged} file(s).`);
    });
  });
}

export function registerUpdateCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(registerUpdateOutdated(context), registerUpdateWorkspaceOutdated(context));
}
