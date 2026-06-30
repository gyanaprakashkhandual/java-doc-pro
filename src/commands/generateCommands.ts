/**
 * Registers all "generate JavaDoc" commands:
 *  - generateForFile: every undocumented (or all, if overwrite is on) member in the active file
 *  - generateForSelection: only members whose declaration intersects the current selection
 *  - generateForMember: only the single member under the cursor
 *  - generateForWorkspace: every Java file in the workspace, batched into one WorkspaceEdit
 *
 * Each command shares the same plan -> batch -> apply pipeline so behavior
 * (overwrite rules, Spring awareness, AI fallback) is identical regardless
 * of scope.
 */

import * as vscode from 'vscode';
import { parseDocument, scanWorkspaceJavaFiles } from '../services/workspaceScanner';
import { readConfig } from '../config/configuration';
import { allFieldsIn, allMethodsIn, allTypesIn, findMemberAtLine } from '../utils/astTraversal';
import { appendEditsToWorkspaceEdit, planFieldEdit, planMethodEdit, planTypeEdit, PlannedEdit } from '../services/editPlanner';
import { GenerationContext } from '../generators/javadocGenerator';
import { logger } from '../utils/logger';
import { JavaCompilationUnit } from '../models/javaAst';
import type { CoverageEntry } from '../models/coverage';

function buildContext(extensionContext: vscode.ExtensionContext, document: vscode.TextDocument): GenerationContext {
  return {
    config: readConfig(document.uri),
    extensionContext,
    workspaceFolder: vscode.workspace.getWorkspaceFolder(document.uri),
    sourceText: document.getText()
  };
}

/** Computes every planned edit for an entire parsed file (used by both single-file and workspace-wide generation). */
async function planAllEditsForUnit(unit: JavaCompilationUnit, document: vscode.TextDocument, ctx: GenerationContext): Promise<PlannedEdit[]> {
  const edits: PlannedEdit[] = [];

  for (const type of allTypesIn(unit)) {
    const typeEdit = await planTypeEdit(type, document, ctx);
    if (typeEdit) edits.push(typeEdit);
  }
  for (const method of allMethodsIn(unit)) {
    const methodEdit = await planMethodEdit(method, document, ctx);
    if (methodEdit) edits.push(methodEdit);
  }
  for (const field of allFieldsIn(unit)) {
    const fieldEdit = await planFieldEdit(field, document, ctx);
    if (fieldEdit) edits.push(fieldEdit);
  }

  return edits;
}

function registerGenerateForFile(context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.generateForFile', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'java') {
      vscode.window.showWarningMessage('JavaDoc Pro: open a Java file first.');
      return;
    }

    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'JavaDoc Pro: Generating JavaDoc…', cancellable: false }, async () => {
      const document = editor.document;
      const unit = parseDocument(document);
      const ctx = buildContext(context, document);
      const edits = await planAllEditsForUnit(unit, document, ctx);

      if (edits.length === 0) {
        vscode.window.showInformationMessage('JavaDoc Pro: nothing to generate — every member already has JavaDoc, or is skipped by current settings.');
        return;
      }

      const workspaceEdit = new vscode.WorkspaceEdit();
      appendEditsToWorkspaceEdit(workspaceEdit, document.uri, edits);
      await vscode.workspace.applyEdit(workspaceEdit);
      vscode.window.showInformationMessage(`JavaDoc Pro: generated JavaDoc for ${edits.length} member(s) in ${vscode.workspace.asRelativePath(document.uri)}.`);
    });
  });
}

function registerGenerateForSelection(context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.generateForSelection', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'java') {
      vscode.window.showWarningMessage('JavaDoc Pro: open a Java file first.');
      return;
    }
    if (editor.selection.isEmpty) {
      vscode.window.showWarningMessage('JavaDoc Pro: select one or more declarations first.');
      return;
    }

    const document = editor.document;
    const unit = parseDocument(document);
    const ctx = buildContext(context, document);
    const selStart = editor.selection.start.line;
    const selEnd = editor.selection.end.line;

    const edits: PlannedEdit[] = [];
    for (const type of allTypesIn(unit)) {
      if (type.range.start.line >= selStart && type.range.start.line <= selEnd) {
        const e = await planTypeEdit(type, document, ctx);
        if (e) edits.push(e);
      }
    }
    for (const method of allMethodsIn(unit)) {
      if (method.range.start.line >= selStart && method.range.start.line <= selEnd) {
        const e = await planMethodEdit(method, document, ctx);
        if (e) edits.push(e);
      }
    }
    for (const field of allFieldsIn(unit)) {
      if (field.range.start.line >= selStart && field.range.start.line <= selEnd) {
        const e = await planFieldEdit(field, document, ctx);
        if (e) edits.push(e);
      }
    }

    if (edits.length === 0) {
      vscode.window.showInformationMessage('JavaDoc Pro: no documentable declarations found in the current selection.');
      return;
    }

    const workspaceEdit = new vscode.WorkspaceEdit();
    appendEditsToWorkspaceEdit(workspaceEdit, document.uri, edits);
    await vscode.workspace.applyEdit(workspaceEdit);
    vscode.window.showInformationMessage(`JavaDoc Pro: generated JavaDoc for ${edits.length} member(s) in the selection.`);
  });
}

function registerGenerateForMember(context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.generateForMember', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'java') {
      vscode.window.showWarningMessage('JavaDoc Pro: open a Java file first.');
      return;
    }

    const document = editor.document;
    const unit = parseDocument(document);
    const member = findMemberAtLine(unit, editor.selection.active.line);
    if (!member) {
      vscode.window.showWarningMessage('JavaDoc Pro: place the cursor inside a class, method, or field declaration.');
      return;
    }

    const ctx = buildContext(context, document);
    let edit: PlannedEdit | null = null;

    if (member.kind === 'type') {
      edit = await planTypeEdit(member.type, document, ctx);
    } else if (member.kind === 'method') {
      edit = await planMethodEdit(member.method, document, ctx);
    } else {
      edit = await planFieldEdit(member.field, document, ctx);
    }

    if (!edit) {
      vscode.window.showInformationMessage('JavaDoc Pro: this member already has JavaDoc, or is excluded by current settings. Enable "Overwrite Existing" to regenerate it anyway.');
      return;
    }

    const workspaceEdit = new vscode.WorkspaceEdit();
    workspaceEdit.replace(document.uri, edit.range, edit.newText);
    await vscode.workspace.applyEdit(workspaceEdit);
  });
}

function registerGenerateForWorkspace(context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.generateForWorkspace', async (folderUri?: vscode.Uri) => {
    const folder = folderUri ? vscode.workspace.getWorkspaceFolder(folderUri) : undefined;
    const config = readConfig(folderUri);

    const confirm = await vscode.window.showWarningMessage(
      'JavaDoc Pro will scan and modify Java files across the workspace. This creates a single undoable change set. Continue?',
      { modal: true },
      'Generate'
    );
    if (confirm !== 'Generate') return;

    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'JavaDoc Pro: Scanning workspace…', cancellable: true }, async (progress, token) => {
      const scanned = await scanWorkspaceJavaFiles(config.excludeGlobs, folder, (current, total, fileName) => {
        progress.report({ message: `Parsing ${fileName} (${current}/${total})`, increment: 100 / Math.max(total, 1) });
      });

      if (token.isCancellationRequested) return;

      const workspaceEdit = new vscode.WorkspaceEdit();
      let totalEdits = 0;
      let filesChanged = 0;

      for (let i = 0; i < scanned.length; i++) {
        if (token.isCancellationRequested) break;
        const { uri, unit } = scanned[i];
        progress.report({ message: `Generating documentation (${i + 1}/${scanned.length})` });

        try {
          const document = await vscode.workspace.openTextDocument(uri);
          const ctx: GenerationContext = {
            config: readConfig(uri),
            extensionContext: context,
            workspaceFolder: vscode.workspace.getWorkspaceFolder(uri),
            sourceText: document.getText()
          };
          const edits = await planAllEditsForUnit(unit, document, ctx);
          if (edits.length > 0) {
            appendEditsToWorkspaceEdit(workspaceEdit, uri, edits);
            totalEdits += edits.length;
            filesChanged++;
          }
        } catch (err) {
          logger.warn(`Failed to plan edits for ${uri.fsPath}`, err);
        }
      }

      if (totalEdits === 0) {
        vscode.window.showInformationMessage('JavaDoc Pro: workspace scan complete — nothing needed generation.');
        return;
      }

      await vscode.workspace.applyEdit(workspaceEdit);
      vscode.window.showInformationMessage(`JavaDoc Pro: generated ${totalEdits} JavaDoc comment(s) across ${filesChanged} file(s).`);
    });
  });
}

/**
 * Bridges tree-view item clicks (which carry a {@link CoverageEntry}, not an
 * active editor selection) into the cursor-based `generateForMember` flow:
 * opens the target file, places the cursor on the member's declaration line,
 * then delegates.
 */
function registerGenerateForTodoEntry(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.generateForTodoEntry', async (entry: CoverageEntry) => {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(entry.filePath));
    const editor = await vscode.window.showTextDocument(document);
    const position = new vscode.Position(entry.range.start.line, entry.range.start.character);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position));
    await vscode.commands.executeCommand('javadocPro.generateForMember');
  });
}

export function registerGenerationCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    registerGenerateForFile(context),
    registerGenerateForSelection(context),
    registerGenerateForMember(context),
    registerGenerateForWorkspace(context),
    registerGenerateForTodoEntry()
  );
}
