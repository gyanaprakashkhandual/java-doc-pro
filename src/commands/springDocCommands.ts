/**
 * "Insert Spring Doc" commands: one per Spring stereotype (Controller, Service,
 * Repository, Entity, Configuration), surfaced in the editor context submenu so
 * users working in a specific kind of Spring component get a one-click,
 * fully-populated class-level JavaDoc block.
 *
 * Rather than duplicating template text here, each command finds the type
 * under the cursor and regenerates its class-level JavaDoc through the same
 * `generateTypeJavadoc` pipeline used everywhere else — which already emits
 * stereotype-specific paragraphs via `buildSpringAwareTypeParagraphs` whenever
 * `javadocPro.spring.enableAnnotationAwareness` is on. This guarantees the
 * inserted doc always reflects the type's *actual* annotations rather than a
 * generic boilerplate guess, and keeps a single source of truth for the
 * Spring-aware logic.
 */
import * as vscode from 'vscode';
import { readConfig } from '../config/configuration';
import { parseDocument } from '../services/workspaceScanner';
import { flattenTypes } from '../utils/astTraversal';
import { planTypeEdit } from '../services/editPlanner';
import type { GenerationContext } from '../generators/javadocGenerator';
import type { JavaType, SpringRole } from '../models/javaAst';

interface SpringDocCommandSpec {
  command: string;
  expectedRoles: SpringRole[];
  label: string;
}

const SPECS: SpringDocCommandSpec[] = [
  { command: 'javadocPro.insertSpringControllerDoc', expectedRoles: ['controller', 'restController'], label: 'controller' },
  { command: 'javadocPro.insertSpringServiceDoc', expectedRoles: ['service'], label: 'service' },
  { command: 'javadocPro.insertSpringRepositoryDoc', expectedRoles: ['repository'], label: 'repository' },
  { command: 'javadocPro.insertSpringEntityDoc', expectedRoles: ['entity'], label: 'entity' },
  { command: 'javadocPro.insertSpringConfigDoc', expectedRoles: ['configuration'], label: 'configuration' }
];

/** Finds the innermost type declaration whose range contains the given line. */
function findEnclosingType(types: JavaType[], line: number): JavaType | null {
  let best: JavaType | null = null;
  for (const type of types) {
    if (line >= type.range.start.line && line <= type.range.end.line) {
      best = findEnclosingType(type.nestedTypes, line) ?? type;
    }
  }
  return best;
}

function registerSpringDocCommand(spec: SpringDocCommandSpec, extensionContext: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand(spec.command, async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'java') {
      void vscode.window.showWarningMessage('JavaDoc Pro: open a Java file first.');
      return;
    }

    const document = editor.document;
    const config = readConfig(document.uri);
    if (!config.springAnnotationAwareness) {
      void vscode.window.showWarningMessage(
        'JavaDoc Pro: Spring annotation awareness is disabled (javadocPro.spring.enableAnnotationAwareness). Enable it to use this command.'
      );
      return;
    }

    const unit = parseDocument(document);
    const allTypes = flattenTypes(unit.types);
    const type = findEnclosingType(unit.types, editor.selection.active.line);

    if (!type) {
      void vscode.window.showWarningMessage(`JavaDoc Pro: place the cursor inside a ${spec.label} class declaration.`);
      return;
    }

    if (!spec.expectedRoles.includes(type.springRole)) {
      const proceed = await vscode.window.showWarningMessage(
        `JavaDoc Pro: "${type.name}" doesn't look like a Spring ${spec.label} (no matching annotation detected). Insert ${spec.label} documentation anyway?`,
        'Insert Anyway',
        'Cancel'
      );
      if (proceed !== 'Insert Anyway') {
        return;
      }
    }

    const ctx: GenerationContext = {
      config: { ...config, overwriteExisting: true },
      extensionContext,
      workspaceFolder: vscode.workspace.getWorkspaceFolder(document.uri),
      sourceText: document.getText()
    };

    const edit = await planTypeEdit(type, document, ctx);
    if (!edit) {
      void vscode.window.showInformationMessage('JavaDoc Pro: nothing to insert.');
      return;
    }

    const workspaceEdit = new vscode.WorkspaceEdit();
    workspaceEdit.replace(document.uri, edit.range, edit.newText);
    await vscode.workspace.applyEdit(workspaceEdit);

    void allTypes; // kept for potential future "insert for all matching types in file" extension
  });
}

/** Registers all five Spring stereotype insertion commands. Call once during activation. */
export function registerSpringDocCommands(extensionContext: vscode.ExtensionContext): void {
  extensionContext.subscriptions.push(...SPECS.map((spec) => registerSpringDocCommand(spec, extensionContext)));
}
