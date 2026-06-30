/**
 * Registers `javadocPro.openLivePreview`: a webview showing a rendered,
 * javadoc.io-style HTML preview of the active Java file's documentation,
 * refreshing automatically as the user edits and saves.
 */
import * as vscode from 'vscode';
import { parseDocument } from '../services/workspaceScanner';
import { buildLivePreviewHtml } from '../services/livePreviewHtml';

export function registerLivePreviewCommand(context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.openLivePreview', () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'java') {
      void vscode.window.showWarningMessage('JavaDoc Pro: open a Java file first.');
      return;
    }

    const sourceDocument = editor.document;
    const panel = vscode.window.createWebviewPanel(
      'javadocProLivePreview',
      `JavaDoc Preview: ${sourceDocument.fileName.split(/[\\/]/).pop()}`,
      vscode.ViewColumn.Beside,
      { enableScripts: false, retainContextWhenHidden: true }
    );

    const render = (document: vscode.TextDocument) => {
      try {
        const unit = parseDocument(document);
        panel.webview.html = buildLivePreviewHtml(unit);
      } catch {
        panel.webview.html = '<body>JavaDoc Pro: unable to render preview for this file.</body>';
      }
    };

    render(sourceDocument);

    const changeSubscription = vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.uri.toString() === sourceDocument.uri.toString()) {
        render(event.document);
      }
    });

    panel.onDidDispose(() => {
      changeSubscription.dispose();
    });

    context.subscriptions.push(panel, changeSubscription);
  });
}
