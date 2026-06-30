/**
 * Implements VS Code's CodeActionProvider so JavaDoc Pro lint diagnostics
 * get the native lightbulb / Quick Fix menu, exactly like a built-in
 * language server. Each {@link QuickFixDescriptor} attached to a diagnostic
 * by the analyzer becomes one or more concrete `vscode.CodeAction`s here.
 */

import * as vscode from 'vscode';
import { LintIssue } from '../models/coverage';
import { JavaDocProDiagnostic } from './diagnosticsManager';
import { parseDocument } from '../services/workspaceScanner';
import { findMemberAtLine } from '../utils/astTraversal';
import { readConfig } from '../config/configuration';
import { planFieldEdit, planMethodEdit, planTypeEdit } from '../services/editPlanner';
import { GenerationContext } from '../generators/javadocGenerator';

export class JavaDocCodeActionProvider implements vscode.CodeActionProvider {
  public static readonly metadata: vscode.CodeActionProviderMetadata = {
    providedCodeActionKinds: [vscode.CodeActionKind.QuickFix]
  };

  constructor(private readonly extensionContext: vscode.ExtensionContext) {}

  public async provideCodeActions(document: vscode.TextDocument, _range: vscode.Range, contextInfo: vscode.CodeActionContext): Promise<vscode.CodeAction[]> {
    const actions: vscode.CodeAction[] = [];

    for (const diagnostic of contextInfo.diagnostics) {
      const issue = (diagnostic as JavaDocProDiagnostic).javadocProIssue as LintIssue | undefined;
      if (!issue || !issue.quickFix) continue;

      const action = new vscode.CodeAction(issue.quickFix.title, vscode.CodeActionKind.QuickFix);
      action.diagnostics = [diagnostic];
      action.isPreferred = issue.severity === 'error';

      switch (issue.quickFix.kind) {
        case 'regenerateBlock':
          action.command = {
            command: 'javadocPro.generateForMember',
            title: issue.quickFix.title,
            arguments: []
          };
          break;
        case 'insertTag':
        case 'removeTag':
        case 'reorderTags':
        case 'escapeHtml':
        case 'addReason':
          action.edit = await this.buildEditForFix(document, issue);
          break;
      }

      actions.push(action);
    }

    return actions;
  }

  /** For fixes that require regenerating the whole comment block (the simplest robust strategy for tag-level edits), delegates to the standard planners. */
  private async buildEditForFix(document: vscode.TextDocument, issue: LintIssue): Promise<vscode.WorkspaceEdit> {
    const edit = new vscode.WorkspaceEdit();
    const unit = parseDocument(document);
    const member = findMemberAtLine(unit, issue.range.start.line);
    if (!member) return edit;

    const ctx: GenerationContext = {
      config: { ...readConfig(document.uri), overwriteExisting: true },
      extensionContext: this.extensionContext,
      workspaceFolder: vscode.workspace.getWorkspaceFolder(document.uri),
      sourceText: document.getText()
    };

    let planned;
    if (member.kind === 'type') {
      planned = await planTypeEdit(member.type, document, ctx);
    } else if (member.kind === 'method') {
      planned = await planMethodEdit(member.method, document, ctx);
    } else {
      planned = await planFieldEdit(member.field, document, ctx);
    }

    if (planned) {
      edit.replace(document.uri, planned.range, planned.newText);
    }
    return edit;
  }
}

export function registerCodeActionProvider(context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.languages.registerCodeActionsProvider({ language: 'java' }, new JavaDocCodeActionProvider(context), JavaDocCodeActionProvider.metadata);
}
