/**
 * Translates generation results into actual VS Code text edits.
 *
 * Centralizing edit construction here (rather than scattering editor.edit()
 * calls through command handlers) guarantees consistent behavior for the
 * "don't clobber existing non-empty JavaDoc unless overwriteExisting is
 * set" rule, and lets workspace-wide commands batch every file's changes
 * into one vscode.WorkspaceEdit for a single atomic, undo-friendly
 * operation.
 */

import * as vscode from 'vscode';
import { JavaDocComment, JavaField, JavaMethod, JavaType } from '../models/javaAst';
import { generateFieldJavadoc, generateMethodJavadoc, generateTypeJavadoc, GenerationContext } from '../generators/javadocGenerator';

export interface PlannedEdit {
  range: vscode.Range;
  newText: string;
  targetName: string;
}

/** Returns the leading whitespace string of the line containing `line`. Lives here (rather than textUtils.ts) since it needs a live vscode.TextDocument and textUtils.ts is kept dependency-free for standalone unit testing. */
function leadingWhitespaceAt(document: vscode.TextDocument, line: number): string {
  const text = document.lineAt(line).text;
  const match = /^[\t ]*/.exec(text);
  return match ? match[0] : '';
}

function rangeFromSource(range: { start: { line: number; character: number }; end: { line: number; character: number } }): vscode.Range {
  return new vscode.Range(range.start.line, range.start.character, range.end.line, range.end.character);
}

/** Determines whether an existing JavaDoc comment should be left untouched, based on the overwrite setting. */
function shouldSkipExisting(existing: JavaDocComment | null, overwriteExisting: boolean): boolean {
  if (!existing) return false;
  if (overwriteExisting) return false;
  return existing.description.trim().length > 0 || existing.tags.length > 0;
}

/** Builds the insertion range and indentation for a declaration that currently has no JavaDoc comment. */
function insertionPointFor(document: vscode.TextDocument, declarationStartLine: number): { range: vscode.Range; indent: string } {
  const indent = leadingWhitespaceAt(document, declarationStartLine);
  const position = new vscode.Position(declarationStartLine, 0);
  return { range: new vscode.Range(position, position), indent };
}

/** Builds the replacement range for an existing JavaDoc comment so we cleanly swap the whole block. */
function replacementRangeFor(existing: JavaDocComment): vscode.Range {
  const range = rangeFromSource(existing.range);
  return new vscode.Range(range.start, range.end);
}

/** Plans (but does not yet apply) the edit needed to document a single type declaration. */
export async function planTypeEdit(type: JavaType, document: vscode.TextDocument, ctx: GenerationContext): Promise<PlannedEdit | null> {
  if (shouldSkipExisting(type.javadoc, ctx.config.overwriteExisting)) {
    return null;
  }

  const declarationLine = type.range.start.line;
  const indent = leadingWhitespaceAt(document, declarationLine);
  const newText = await generateTypeJavadoc(type, indent, ctx);

  if (type.javadoc) {
    return { range: replacementRangeFor(type.javadoc), newText, targetName: type.name };
  }

  const { range } = insertionPointFor(document, declarationLine);
  return { range, newText: `${newText}\n`, targetName: type.name };
}

/** Plans the edit needed to document a single method/constructor declaration. */
export async function planMethodEdit(method: JavaMethod, document: vscode.TextDocument, ctx: GenerationContext): Promise<PlannedEdit | null> {
  if (shouldSkipExisting(method.javadoc, ctx.config.overwriteExisting)) {
    return null;
  }
  if (ctx.config.skipGettersSetters && (method.isGetter || method.isSetter) && method.parameters.length <= 1) {
    return null;
  }
  if (method.isOverride && !ctx.config.documentOverrides && !method.javadoc) {
    return null;
  }

  const declarationLine = method.range.start.line;
  const indent = leadingWhitespaceAt(document, declarationLine);
  const newText = await generateMethodJavadoc(method, indent, ctx);

  if (method.javadoc) {
    return { range: replacementRangeFor(method.javadoc), newText, targetName: method.name };
  }

  const { range } = insertionPointFor(document, declarationLine);
  return { range, newText: `${newText}\n`, targetName: method.name };
}

/** Plans the edit needed to document a single field declaration. */
export async function planFieldEdit(field: JavaField, document: vscode.TextDocument, ctx: GenerationContext): Promise<PlannedEdit | null> {
  if (shouldSkipExisting(field.javadoc, ctx.config.overwriteExisting)) {
    return null;
  }

  const declarationLine = field.range.start.line;
  const indent = leadingWhitespaceAt(document, declarationLine);
  const newText = await generateFieldJavadoc(field, indent, ctx);

  if (field.javadoc) {
    return { range: replacementRangeFor(field.javadoc), newText, targetName: field.name };
  }

  const { range } = insertionPointFor(document, declarationLine);
  return { range, newText: `${newText}\n`, targetName: field.name };
}

/** Appends a batch of planned edits for one document into a shared WorkspaceEdit, applied bottom-to-top so earlier ranges stay valid. */
export function appendEditsToWorkspaceEdit(workspaceEdit: vscode.WorkspaceEdit, uri: vscode.Uri, edits: PlannedEdit[]): void {
  const sorted = [...edits].sort((a, b) => b.range.start.line - a.range.start.line);
  for (const edit of sorted) {
    workspaceEdit.replace(uri, edit.range, edit.newText);
  }
}
