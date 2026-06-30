/**
 * Inlay hints provider: renders small "missing doc" / "doc outdated" markers
 * at the end of undocumented or stale member declaration lines, gated by
 * `javadocPro.ui.showInlayHints` and toggleable via `javadocPro.toggleInlayHints`.
 *
 * Parses the document directly (rather than reading the workspace report
 * cache) so hints stay accurate for files the user is actively editing and
 * hasn't yet re-scanned at the workspace level.
 */
import * as vscode from 'vscode';
import { parseDocument } from '../services/workspaceScanner';
import { allFieldsIn, allMethodsIn, allTypesIn } from '../utils/astTraversal';
import { readConfig } from '../config/configuration';

let hintsEnabled = true;
const refreshEmitter = new vscode.EventEmitter<void>();

/** Compares a method's documented `@param` names/order against its actual parameter list. */
function isStaleMethod(method: { javadoc: { tags: { tagName: string; name: string | null }[] } | null; parameters: { name: string }[] }): boolean {
  if (!method.javadoc) {
    return false;
  }
  const docNames = method.javadoc.tags.filter((t) => t.tagName === 'param' && t.name !== null).map((t) => t.name as string);
  const actualNames = method.parameters.map((p) => p.name);
  if (docNames.length !== actualNames.length) {
    return docNames.length > 0; // only "stale", not "missing", when some @param tags already exist
  }
  return docNames.some((name, i) => name !== actualNames[i]);
}

/** Provides inlay hints marking undocumented or outdated members in Java files. */
export class JavaDocInlayHintsProvider implements vscode.InlayHintsProvider {
  readonly onDidChangeInlayHints = refreshEmitter.event;

  provideInlayHints(document: vscode.TextDocument, range: vscode.Range): vscode.InlayHint[] {
    if (!hintsEnabled || document.languageId !== 'java') {
      return [];
    }
    const config = readConfig(document.uri);
    if (!config.showInlayHints) {
      return [];
    }

    const unit = parseDocument(document);
    const hints: vscode.InlayHint[] = [];

    const pushHint = (line: number, label: string, tooltip: string) => {
      if (line < range.start.line || line > range.end.line) {
        return;
      }
      const lineText = document.lineAt(line).text;
      const position = new vscode.Position(line, lineText.length);
      const hint = new vscode.InlayHint(position, ` ${label}`, vscode.InlayHintKind.Type);
      hint.tooltip = tooltip;
      hint.paddingLeft = true;
      hints.push(hint);
    };

    for (const type of allTypesIn(unit)) {
      if (!type.javadoc) {
        pushHint(type.range.start.line, '⚠ no JavaDoc', `${type.name} has no class-level JavaDoc comment.`);
      }
    }
    for (const method of allMethodsIn(unit)) {
      if (!method.javadoc) {
        if (config.skipGettersSetters && (method.isGetter || method.isSetter)) {
          continue;
        }
        pushHint(method.range.start.line, '⚠ no JavaDoc', `${method.name}() has no JavaDoc comment.`);
      } else if (isStaleMethod(method)) {
        pushHint(method.range.start.line, '✎ doc outdated', `${method.name}()'s @param tags don't match its current parameter list.`);
      }
    }
    for (const field of allFieldsIn(unit)) {
      if (!field.javadoc && field.visibility === 'public') {
        pushHint(field.range.start.line, '⚠ no JavaDoc', `${field.name} (public) has no JavaDoc comment.`);
      }
    }

    return hints;
  }
}

/** Registers the inlay hints provider plus the `javadocPro.toggleInlayHints` command. */
export function registerInlayHintsProvider(context: vscode.ExtensionContext): void {
  const provider = new JavaDocInlayHintsProvider();
  context.subscriptions.push(vscode.languages.registerInlayHintsProvider({ language: 'java' }, provider));
  context.subscriptions.push(refreshEmitter);

  context.subscriptions.push(
    vscode.commands.registerCommand('javadocPro.toggleInlayHints', () => {
      hintsEnabled = !hintsEnabled;
      refreshEmitter.fire();
      void vscode.window.showInformationMessage(`JavaDoc Pro: inlay hints ${hintsEnabled ? 'enabled' : 'disabled'}.`);
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('javadocPro.ui.showInlayHints')) {
        refreshEmitter.fire();
      }
    })
  );
}
