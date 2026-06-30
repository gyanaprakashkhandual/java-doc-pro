/**
 * Renders a structured JavaDoc payload (summary + description + ordered
 * tags) into final comment text ready for insertion, honoring all
 * style-related settings: wrap length, tag alignment, blank-line
 * separation, and HTML-list vs dash-list rendering.
 *
 * This is the single place comment *text* is assembled, so visual
 * consistency across every generator (class docs, Spring-aware docs,
 * package-info, AI-assisted docs) is guaranteed by construction rather
 * than by convention.
 */

import { wrapText } from '../utils/textUtils';
import { JavaDocProConfigSnapshot } from '../config/configuration';

export interface FormattedTagInput {
  tagName: string;
  /** Name token rendered right after the tag for @param/@throws, e.g. "userId". Null for @return/@deprecated/etc. */
  name: string | null;
  description: string;
}

export interface JavaDocBuildInput {
  summary: string;
  /** Additional paragraphs after the summary sentence, rendered as separate <p> blocks. */
  extraParagraphs: string[];
  tags: FormattedTagInput[];
}

/**
 * Builds the full JavaDoc comment text (including opening and closing
 * delimiters and the per-line ` * ` prefix) at the given indentation, ready
 * to be inserted as-is above a declaration.
 */
export function buildJavadocText(input: JavaDocBuildInput, indent: string, config: JavaDocProConfigSnapshot): string {
  const lines: string[] = [];
  const prefixLength = indent.length + 3; // " * "

  // Summary + extra paragraphs
  const summaryLines = wrapText(input.summary, config.wrapLength, prefixLength);
  lines.push(...summaryLines);

  for (const paragraph of input.extraParagraphs) {
    lines.push('<p>');
    lines.push(...wrapText(paragraph, config.wrapLength, prefixLength));
  }

  // Tag block
  if (input.tags.length > 0) {
    if (config.blankLineBeforeTags) {
      lines.push('');
    }

    const nameColumnWidth = config.alignTags
      ? Math.max(
          0,
          ...input.tags
            .filter((t) => t.name !== null)
            .map((t) => `@${t.tagName} ${t.name}`.length)
        )
      : 0;

    for (const tag of input.tags) {
      const tagPrefix = tag.name !== null ? `@${tag.tagName} ${tag.name}` : `@${tag.tagName}`;
      const padded = config.alignTags && tag.name !== null ? tagPrefix.padEnd(nameColumnWidth + 1, ' ') : `${tagPrefix} `;

      if (tag.description.length === 0) {
        lines.push(tagPrefix);
        continue;
      }

      const wrapped = wrapText(tag.description, config.wrapLength, prefixLength + padded.length);
      lines.push(`${padded}${wrapped[0]}`);
      const continuationIndent = ' '.repeat(padded.length);
      for (const cont of wrapped.slice(1)) {
        lines.push(`${continuationIndent}${cont}`);
      }
    }
  }

  const body = lines.map((line) => (line.length > 0 ? `${indent} * ${line}` : `${indent} *`)).join('\n');
  return `${indent}/**\n${body}\n${indent} */`;
}

/** Convenience builder for the common case of zero extra paragraphs. */
export function buildSimpleJavadoc(summary: string, tags: FormattedTagInput[], indent: string, config: JavaDocProConfigSnapshot): string {
  return buildJavadocText({ summary, extraParagraphs: [], tags }, indent, config);
}

/** Renders a bullet list as either HTML <ul>/<li> markup or plain dash lines, per `style.useMarkdownStyleLists`. */
export function renderList(items: string[], config: JavaDocProConfigSnapshot): string[] {
  if (items.length === 0) return [];
  if (config.useMarkdownStyleLists) {
    return items.map((item) => `- ${item}`);
  }
  return ['<ul>', ...items.map((item) => `  <li>${item}</li>`), '</ul>'];
}
