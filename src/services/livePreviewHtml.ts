/**
 * Renders a parsed {@link JavaCompilationUnit} as an HTML preview resembling
 * standard generated Javadoc output (class summary, member tables, tag
 * sections) — used by the Live Preview webview so users can see roughly what
 * their JavaDoc will look like once built with `mvn javadoc:javadoc`,
 * without needing Maven installed or a build to complete.
 */
import type { JavaCompilationUnit, JavaField, JavaMethod, JavaType } from '../models/javaAst';

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Converts a small subset of Javadoc inline tags ({@code}, {@link}) into HTML for preview purposes. */
function renderInlineTags(text: string): string {
  return escapeHtml(text)
    .replace(/\{@code\s+([^}]+)\}/g, '<code>$1</code>')
    .replace(/\{@link(?:plain)?\s+([^}]+)\}/g, (_match, body: string) => {
      const label = body.split(/\s+/).slice(1).join(' ') || body.split(/\s+/)[0];
      return `<code>${escapeHtml(label)}</code>`;
    })
    .replace(/\n/g, '<br/>');
}

function renderTagList(method: JavaMethod): string {
  if (!method.javadoc || method.javadoc.tags.length === 0) {
    return '';
  }
  const rows = method.javadoc.tags
    .map((tag) => {
      const label = tag.name ? `<code>${escapeHtml(tag.name)}</code>` : '';
      return `<dt><strong>${escapeHtml(`@${tag.tagName}`)}</strong> ${label}</dt><dd>${renderInlineTags(tag.description)}</dd>`;
    })
    .join('\n');
  return `<dl class="tag-list">${rows}</dl>`;
}

function renderMethodSignature(method: JavaMethod): string {
  const params = method.parameters.map((p) => `${escapeHtml(p.type)} ${escapeHtml(p.name)}`).join(', ');
  const returnType = method.isConstructor ? '' : `${escapeHtml(method.returnType ?? 'void')} `;
  const throwsClause = method.thrownExceptions.length > 0 ? ` throws ${method.thrownExceptions.map(escapeHtml).join(', ')}` : '';
  return `${returnType}<strong>${escapeHtml(method.name)}</strong>(${params})${throwsClause}`;
}

function renderMember(method: JavaMethod): string {
  const summary = method.javadoc ? renderInlineTags(method.javadoc.summary) : '<em>No description.</em>';
  return `
    <div class="member">
      <div class="member-sig">${renderMethodSignature(method)}</div>
      <div class="member-summary">${summary}</div>
      ${renderTagList(method)}
    </div>`;
}

function renderField(field: JavaField): string {
  const summary = field.javadoc ? renderInlineTags(field.javadoc.summary) : '<em>No description.</em>';
  return `
    <div class="member">
      <div class="member-sig">${escapeHtml(field.type)} <strong>${escapeHtml(field.name)}</strong></div>
      <div class="member-summary">${summary}</div>
    </div>`;
}

function renderType(type: JavaType): string {
  const summary = type.javadoc ? renderInlineTags(type.javadoc.summary) : '<em>No description.</em>';
  const description = type.javadoc && type.javadoc.description !== type.javadoc.summary
    ? `<p>${renderInlineTags(type.javadoc.description)}</p>`
    : '';

  const visibleMethods = type.methods.filter((m) => m.visibility === 'public' || m.visibility === 'protected');
  const visibleFields = type.fields.filter((f) => f.visibility === 'public' || f.visibility === 'protected');

  const inheritance: string[] = [];
  if (type.extendsTypes.length > 0) {
    inheritance.push(`extends ${type.extendsTypes.map(escapeHtml).join(', ')}`);
  }
  if (type.implementsTypes.length > 0) {
    inheritance.push(`implements ${type.implementsTypes.map(escapeHtml).join(', ')}`);
  }

  return `
    <section class="type-block">
      <h2>${escapeHtml(type.kind)} ${escapeHtml(type.name)}</h2>
      ${inheritance.length > 0 ? `<div class="inheritance">${inheritance.join(' ')}</div>` : ''}
      <p class="type-summary">${summary}</p>
      ${description}

      ${visibleFields.length > 0 ? `<h3>Fields</h3>${visibleFields.map(renderField).join('\n')}` : ''}
      ${visibleMethods.length > 0 ? `<h3>Methods</h3>${visibleMethods.map(renderMember).join('\n')}` : ''}

      ${type.nestedTypes.map(renderType).join('\n')}
    </section>`;
}

/** Builds the full HTML document for the live preview webview. */
export function buildLivePreviewHtml(unit: JavaCompilationUnit): string {
  const packageLine = unit.packageName ? `<div class="package-line">package ${escapeHtml(unit.packageName)};</div>` : '';
  const body = unit.types.length > 0 ? unit.types.map(renderType).join('\n') : '<p><em>No type declarations found in this file.</em></p>';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: var(--vscode-font-family, sans-serif); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 20px 28px 48px; max-width: 860px; margin: 0 auto; }
  .package-line { font-family: var(--vscode-editor-font-family, monospace); opacity: 0.7; font-size: 0.82rem; margin-bottom: 18px; }
  h2 { font-size: 1.25rem; border-bottom: 2px solid var(--vscode-panel-border); padding-bottom: 6px; }
  h3 { font-size: 0.95rem; margin-top: 24px; opacity: 0.85; text-transform: uppercase; letter-spacing: 0.03em; }
  .inheritance { font-family: var(--vscode-editor-font-family, monospace); font-size: 0.82rem; opacity: 0.75; margin-bottom: 10px; }
  .type-summary { font-size: 0.95rem; }
  .member { border-top: 1px solid var(--vscode-panel-border); padding: 12px 0; }
  .member-sig { font-family: var(--vscode-editor-font-family, monospace); font-size: 0.85rem; margin-bottom: 6px; }
  .member-summary { font-size: 0.85rem; opacity: 0.9; }
  .tag-list { margin-top: 8px; font-size: 0.8rem; }
  .tag-list dt { display: inline-block; min-width: 90px; opacity: 0.8; }
  .tag-list dd { margin: 2px 0 6px 0; }
  code { font-family: var(--vscode-editor-font-family, monospace); background: var(--vscode-textCodeBlock-background, rgba(127,127,127,0.15)); padding: 1px 4px; border-radius: 3px; }
  em { opacity: 0.55; }
</style>
</head>
<body>
  ${packageLine}
  ${body}
</body>
</html>`;
}
