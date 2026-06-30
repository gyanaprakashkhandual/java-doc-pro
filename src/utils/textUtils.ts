/**
 * Small text helpers shared by generators and providers.
 * Kept dependency-free and pure so they're trivially unit-testable
 * without the VS Code extension host (no `vscode` import anywhere
 * in this file, by design).
 */

/** Wraps a single paragraph of plain text to `maxWidth` columns, preserving existing inline HTML tags as atomic units where possible. */
export function wrapText(text: string, maxWidth: number, prefixLength: number): string[] {
  const effectiveWidth = Math.max(20, maxWidth - prefixLength);
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (current.length === 0) {
      current = word;
    } else if (current.length + 1 + word.length <= effectiveWidth) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current.length > 0) {
    lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

/** Escapes the subset of HTML special characters that must not appear literally inside JavaDoc prose (per the `html-not-escaped` lint rule). */
export function escapeJavadocHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** True if `text` already contains literal `<` or `>` characters outside of recognized inline tags like <code>, <b>, <p>, <ul>, <li>, <a>. */
export function hasUnescapedHtml(text: string): boolean {
  const withoutKnownTags = text.replace(/<\/?(code|b|i|p|ul|ol|li|a|pre|em|strong)(\s[^>]*)?>/gi, '');
  return /[<>]/.test(withoutKnownTags);
}

/** Capitalizes the first letter of a string, leaving the rest untouched. */
export function capitalizeFirst(text: string): string {
  if (text.length === 0) return text;
  return text[0].toUpperCase() + text.slice(1);
}

/** Ensures a sentence ends with terminal punctuation, appending a period if none of `.`, `!`, `?` is present. */
export function ensureTerminalPunctuation(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) return trimmed;
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * Splits a camelCase or PascalCase identifier into lowercase words,
 * e.g. `findUserByEmailAddress` -> ["find", "user", "by", "email", "address"].
 * Used heavily by the heuristic description generator.
 */
export function splitIdentifierWords(identifier: string): string[] {
  return identifier
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_$]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}
