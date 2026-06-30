/**
 * Registers `javadocPro.exportConfluence`: converts the active file's parsed
 * JavaDoc into Confluence Storage Format (XHTML-based, the format Confluence
 * pages use internally and accept via the REST API's `body.storage` field),
 * writing it to a file the user can paste into a Confluence page or feed to
 * an API call. No live Confluence connection is assumed here — this produces
 * the content; publishing is left to the user's own Confluence access.
 */
import * as vscode from 'vscode';
import * as path from 'path';
import { parseDocument } from '../services/workspaceScanner';
import { readConfig } from '../config/configuration';
import { flattenTypes } from '../utils/astTraversal';
import type { JavaField, JavaMethod, JavaType } from '../models/javaAst';

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderMethodStorage(method: JavaMethod): string {
  const summary = method.javadoc ? escapeXml(method.javadoc.summary) : '<em>No description.</em>';
  const params = method.parameters.map((p) => `${escapeXml(p.type)} ${escapeXml(p.name)}`).join(', ');
  const tagRows = (method.javadoc?.tags ?? [])
    .map((tag) => `<tr><td><code>@${escapeXml(tag.tagName)}</code> ${tag.name ? `<code>${escapeXml(tag.name)}</code>` : ''}</td><td>${escapeXml(tag.description)}</td></tr>`)
    .join('\n');

  return `
    <h4><code>${escapeXml(method.name)}(${params})</code></h4>
    <p>${summary}</p>
    ${tagRows ? `<table><tbody><tr><th>Tag</th><th>Description</th></tr>${tagRows}</tbody></table>` : ''}`;
}

function renderFieldStorage(field: JavaField): string {
  const summary = field.javadoc ? escapeXml(field.javadoc.summary) : '<em>No description.</em>';
  return `<p><code>${escapeXml(field.type)} ${escapeXml(field.name)}</code> &mdash; ${summary}</p>`;
}

function renderTypeStorage(type: JavaType): string {
  const summary = type.javadoc ? escapeXml(type.javadoc.summary) : '<em>No description.</em>';
  const publicMethods = type.methods.filter((m) => m.visibility === 'public');
  const publicFields = type.fields.filter((f) => f.visibility === 'public');

  return `
    <h2>${escapeXml(type.kind)} ${escapeXml(type.name)}</h2>
    <p>${summary}</p>
    ${publicFields.length > 0 ? `<h3>Fields</h3>${publicFields.map(renderFieldStorage).join('\n')}` : ''}
    ${publicMethods.length > 0 ? `<h3>Methods</h3>${publicMethods.map(renderMethodStorage).join('\n')}` : ''}`;
}

/** Registers the Confluence export command. */
export function registerExportConfluenceCommand(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.exportConfluence', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'java') {
      void vscode.window.showWarningMessage('JavaDoc Pro: open a Java file first.');
      return;
    }

    const document = editor.document;
    const config = readConfig(document.uri);
    const unit = parseDocument(document);
    const allTypes = flattenTypes(unit.types);

    if (allTypes.length === 0) {
      void vscode.window.showInformationMessage('JavaDoc Pro: no type declarations found to export.');
      return;
    }

    const storageBody = allTypes.map(renderTypeStorage).join('\n<hr/>\n');
    const spaceKeyNote = config.confluenceSpaceKey
      ? `<!-- Target space: ${escapeXml(config.confluenceSpaceKey)} -->\n`
      : '<!-- Set javadocPro.export.confluenceSpaceKey to record a target space here. -->\n';

    const content = `${spaceKeyNote}${storageBody}\n`;

    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    const baseName = path.basename(document.fileName, '.java');
    const defaultUri = folder
      ? vscode.Uri.file(path.join(folder.uri.fsPath, `${baseName}.confluence.xhtml`))
      : vscode.Uri.file(path.join(path.dirname(document.fileName), `${baseName}.confluence.xhtml`));

    const target = await vscode.window.showSaveDialog({ defaultUri, filters: { 'Confluence Storage Format': ['xhtml', 'html'] } });
    if (!target) {
      return;
    }

    await vscode.workspace.fs.writeFile(target, Buffer.from(content, 'utf8'));
    const action = await vscode.window.showInformationMessage(
      `JavaDoc Pro: exported Confluence content to ${path.basename(target.fsPath)}. Paste its contents into a Confluence page's storage-format editor, or use it as the body.storage.value in a Confluence REST API call.`,
      'Open File'
    );
    if (action === 'Open File') {
      await vscode.window.showTextDocument(target);
    }
  });
}
