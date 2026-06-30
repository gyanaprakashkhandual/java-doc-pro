/**
 * AI suggestion review flow.
 *
 * When `javadocPro.ai.requireReviewBeforeInsert` is enabled, AI-assisted
 * generation (mode `ai` or `hybrid`) should not silently overwrite code —
 * instead the proposed JavaDoc is held in this in-memory store and surfaced
 * via CodeLens ("✓ Accept AI Suggestion" / "✗ Reject") directly above the
 * affected declaration, so the user can review before anything lands in
 * their file. `acceptAiSuggestion` applies the held edit; `rejectAiSuggestion`
 * discards it without touching the document.
 */
import * as vscode from 'vscode';
import type { PlannedEdit } from '../services/editPlanner';

interface PendingSuggestion {
  id: string;
  uri: vscode.Uri;
  edit: PlannedEdit;
}

const pendingSuggestions = new Map<string, PendingSuggestion>();
const changeEmitter = new vscode.EventEmitter<void>();

let nextId = 1;

/** Registers a planned edit as pending review rather than applying it immediately. Returns its suggestion id. */
export function registerPendingSuggestion(uri: vscode.Uri, edit: PlannedEdit): string {
  const id = `suggestion-${nextId++}`;
  pendingSuggestions.set(id, { id, uri, edit });
  changeEmitter.fire();
  return id;
}

/** Returns every pending suggestion for a given document URI, used by the CodeLens provider. */
function pendingForUri(uri: vscode.Uri): PendingSuggestion[] {
  return [...pendingSuggestions.values()].filter((s) => s.uri.toString() === uri.toString());
}

/** CodeLens provider surfacing Accept/Reject actions above any line with a pending AI suggestion. */
export class AiSuggestionCodeLensProvider implements vscode.CodeLensProvider {
  readonly onDidChangeCodeLenses = changeEmitter.event;

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const lenses: vscode.CodeLens[] = [];
    for (const suggestion of pendingForUri(document.uri)) {
      const range = new vscode.Range(suggestion.edit.range.start, suggestion.edit.range.start);
      lenses.push(
        new vscode.CodeLens(range, {
          title: `✓ Accept AI-suggested JavaDoc for ${suggestion.edit.targetName}`,
          command: 'javadocPro.acceptAiSuggestion',
          arguments: [suggestion.id]
        }),
        new vscode.CodeLens(range, {
          title: '✗ Reject',
          command: 'javadocPro.rejectAiSuggestion',
          arguments: [suggestion.id]
        })
      );
    }
    return lenses;
  }
}

/** Registers `javadocPro.acceptAiSuggestion`: applies the held edit and removes it from the pending store. */
function registerAcceptCommand(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.acceptAiSuggestion', async (suggestionId?: string) => {
    const suggestion = suggestionId ? pendingSuggestions.get(suggestionId) : undefined;
    if (!suggestion) {
      void vscode.window.showWarningMessage('JavaDoc Pro: that AI suggestion is no longer available.');
      return;
    }
    const workspaceEdit = new vscode.WorkspaceEdit();
    workspaceEdit.replace(suggestion.uri, suggestion.edit.range, suggestion.edit.newText);
    await vscode.workspace.applyEdit(workspaceEdit);
    pendingSuggestions.delete(suggestion.id);
    changeEmitter.fire();
  });
}

/** Registers `javadocPro.rejectAiSuggestion`: discards the held edit without modifying the document. */
function registerRejectCommand(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.rejectAiSuggestion', (suggestionId?: string) => {
    if (suggestionId) {
      pendingSuggestions.delete(suggestionId);
      changeEmitter.fire();
    }
  });
}

/** Registers the CodeLens provider and both review commands. Call once during activation. */
export function registerAiSuggestionReviewFlow(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider({ language: 'java' }, new AiSuggestionCodeLensProvider()),
    registerAcceptCommand(),
    registerRejectCommand(),
    changeEmitter
  );
}
