/**
 * Heuristic Java source parser.
 *
 * This is intentionally NOT a full grammar-based parser. Production Java
 * grammars are large, and a single missing edge case (a new language
 * feature, a vendor annotation with exotic syntax, a malformed file mid-edit)
 * would otherwise crash every feature in the extension at once.
 *
 * Instead, this parser uses a tokenizer that understands Java's lexical
 * rules well enough to correctly skip over strings, char literals, comments,
 * text blocks, and balanced braces/parens/generics — then applies structural
 * pattern matching on top of that token stream to recover classes,
 * interfaces, enums, records, methods, fields, annotations and existing
 * JavaDoc comments.
 *
 * It is deliberately tolerant: unparseable fragments are skipped with a
 * warning rather than throwing, so one bad file never breaks workspace-wide
 * generation. `JavaAstParser` (parsers/javaAstParser.ts) wraps the optional
 * `java-ast` ANTLR-based library and falls back to this module whenever that
 * library throws, is unavailable, or times out.
 */

import * as crypto from 'crypto';
import {
  JavaAnnotation,
  JavaCompilationUnit,
  JavaDocComment,
  JavaDocTag,
  JavaEnumConstant,
  JavaField,
  JavaImport,
  JavaMethod,
  JavaParameter,
  JavaType,
  JavaTypeKind,
  SourcePosition,
  SourceRange,
  SpringRole,
  Visibility
} from '../models/javaAst';

interface Token {
  text: string;
  start: number;
  end: number;
  kind: 'identifier' | 'keyword' | 'symbol' | 'string' | 'number' | 'javadoc' | 'comment' | 'annotation-marker';
}

const JAVA_KEYWORDS = new Set([
  'public', 'private', 'protected', 'static', 'final', 'abstract', 'class', 'interface', 'enum',
  'record', 'extends', 'implements', 'void', 'return', 'new', 'import', 'package', 'throws',
  'throw', 'synchronized', 'native', 'transient', 'volatile', 'default', 'sealed', 'non-sealed',
  'permits', 'var', 'this', 'super', 'instanceof', 'if', 'else', 'for', 'while', 'do', 'switch',
  'case', 'break', 'continue', 'try', 'catch', 'finally', 'yield'
]);

const MODIFIER_KEYWORDS = [
  'public', 'protected', 'private', 'static', 'final', 'abstract', 'synchronized', 'native',
  'transient', 'volatile', 'default', 'sealed', 'strictfp'
];

/**
 * Tokenizes raw Java source text into a flat list of tokens, correctly
 * handling nested comments, JavaDoc blocks, string/char/text-block literals,
 * and escape sequences so downstream structural parsing never misreads
 * braces or quotes that live inside a literal.
 */
export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const length = source.length;
  let i = 0;

  while (i < length) {
    const ch = source[i];

    // Whitespace - skip
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    // JavaDoc comment: /** ... */ (must check before generic block comment)
    if (ch === '/' && source[i + 1] === '*' && source[i + 2] === '*' && source[i + 3] !== '/') {
      const start = i;
      i += 3;
      while (i < length && !(source[i] === '*' && source[i + 1] === '/')) {
        i++;
      }
      i += 2;
      tokens.push({ text: source.slice(start, i), start, end: i, kind: 'javadoc' });
      continue;
    }

    // Regular block comment: /* ... */
    if (ch === '/' && source[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < length && !(source[i] === '*' && source[i + 1] === '/')) {
        i++;
      }
      i += 2;
      tokens.push({ text: source.slice(start, i), start, end: i, kind: 'comment' });
      continue;
    }

    // Line comment
    if (ch === '/' && source[i + 1] === '/') {
      const start = i;
      while (i < length && source[i] !== '\n') {
        i++;
      }
      tokens.push({ text: source.slice(start, i), start, end: i, kind: 'comment' });
      continue;
    }

    // Text block (Java 15+) """ ... """
    if (ch === '"' && source[i + 1] === '"' && source[i + 2] === '"') {
      const start = i;
      i += 3;
      while (i < length && !(source[i] === '"' && source[i + 1] === '"' && source[i + 2] === '"')) {
        if (source[i] === '\\') {
          i++;
        }
        i++;
      }
      i += 3;
      tokens.push({ text: source.slice(start, i), start, end: i, kind: 'string' });
      continue;
    }

    // String literal
    if (ch === '"') {
      const start = i;
      i++;
      while (i < length && source[i] !== '"') {
        if (source[i] === '\\') {
          i++;
        }
        i++;
      }
      i++;
      tokens.push({ text: source.slice(start, i), start, end: i, kind: 'string' });
      continue;
    }

    // Char literal
    if (ch === "'") {
      const start = i;
      i++;
      while (i < length && source[i] !== "'") {
        if (source[i] === '\\') {
          i++;
        }
        i++;
      }
      i++;
      tokens.push({ text: source.slice(start, i), start, end: i, kind: 'string' });
      continue;
    }

    // Annotation marker @
    if (ch === '@') {
      tokens.push({ text: '@', start: i, end: i + 1, kind: 'annotation-marker' });
      i++;
      continue;
    }

    // Identifier / keyword
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      while (i < length && /[A-Za-z0-9_$]/.test(source[i])) {
        i++;
      }
      const text = source.slice(start, i);
      tokens.push({ text, start, end: i, kind: JAVA_KEYWORDS.has(text) ? 'keyword' : 'identifier' });
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch)) {
      const start = i;
      while (i < length && /[0-9_xXbBlLfFdD.A-Fa-f]/.test(source[i])) {
        i++;
      }
      tokens.push({ text: source.slice(start, i), start, end: i, kind: 'number' });
      continue;
    }

    // Symbol (single char fallback covers braces, parens, generics, operators, semicolons)
    tokens.push({ text: ch, start: i, end: i + 1, kind: 'symbol' });
    i++;
  }

  return tokens;
}

/** Converts a flat character offset into a {line, character} position for the given source text. */
function offsetToPosition(source: string, offset: number): SourcePosition {
  let line = 0;
  let lastNewline = -1;
  for (let idx = 0; idx < offset; idx++) {
    if (source[idx] === '\n') {
      line++;
      lastNewline = idx;
    }
  }
  return { line, character: offset - lastNewline - 1 };
}

function makeRange(source: string, start: number, end: number): SourceRange {
  return { start: offsetToPosition(source, start), end: offsetToPosition(source, end) };
}

/** Strips leading `*` and whitespace from each JavaDoc comment line, and removes the comment delimiters. */
function cleanJavadocBody(raw: string): string {
  const withoutDelimiters = raw.replace(/^\/\*\*/, '').replace(/\*\/$/, '');
  return withoutDelimiters
    .split('\n')
    .map((line) => line.replace(/^\s*\*\s?/, '').trimEnd())
    .join('\n')
    .trim();
}

/** Parses the cleaned body of a JavaDoc comment into a summary, description and tag list. */
function parseJavadocTags(cleanedBody: string, commentStart: number, source: string): { summary: string; description: string; tags: JavaDocTag[] } {
  const tagPattern = /^@(\w+)\s*/;
  const lines = cleanedBody.split('\n');

  const descriptionLines: string[] = [];
  const tags: JavaDocTag[] = [];

  let currentTag: { tagName: string; name: string | null; lines: string[]; approxOffset: number } | null = null;
  let runningOffset = commentStart;

  const flushTag = () => {
    if (currentTag) {
      tags.push({
        tagName: currentTag.tagName,
        name: currentTag.name,
        description: currentTag.lines.join(' ').trim(),
        range: makeRange(source, currentTag.approxOffset, currentTag.approxOffset)
      });
      currentTag = null;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const tagMatch = tagPattern.exec(trimmed);
    if (tagMatch) {
      flushTag();
      const tagName = tagMatch[1];
      let rest = trimmed.slice(tagMatch[0].length);
      let name: string | null = null;
      if (['param', 'throws', 'exception'].includes(tagName)) {
        const nameMatch = /^(\S+)\s*(.*)$/.exec(rest);
        if (nameMatch) {
          name = nameMatch[1];
          rest = nameMatch[2];
        }
      }
      currentTag = { tagName, name, lines: rest ? [rest] : [], approxOffset: runningOffset };
    } else if (currentTag) {
      if (trimmed.length > 0) {
        currentTag.lines.push(trimmed);
      }
    } else {
      descriptionLines.push(line);
    }
    runningOffset += line.length + 1;
  }
  flushTag();

  const description = descriptionLines.join('\n').trim();
  const firstSentenceMatch = /^(.*?[.!?])(\s|$)/s.exec(description);
  const summary = firstSentenceMatch ? firstSentenceMatch[1].trim() : description.split('\n')[0]?.trim() ?? '';

  return { summary, description, tags };
}

function buildJavaDocComment(token: Token, source: string): JavaDocComment {
  const cleaned = cleanJavadocBody(token.text);
  const { summary, description, tags } = parseJavadocTags(cleaned, token.start, source);
  const isInheritDocOnly = /^\{@inheritDoc}$/.test(cleaned.trim());
  return {
    raw: token.text,
    summary,
    description,
    tags,
    range: makeRange(source, token.start, token.end),
    isInheritDocOnly
  };
}

/** Finds the matching closing bracket index for an opening bracket at `openIndex`, skipping nested pairs. */
function findMatching(tokens: Token[], openIndex: number, openSym: string, closeSym: string): number {
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i++) {
    if (tokens[i].kind === 'comment' || tokens[i].kind === 'javadoc') continue;
    if (tokens[i].text === openSym) depth++;
    if (tokens[i].text === closeSym) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return tokens.length - 1;
}

function isSignificant(token: Token): boolean {
  return token.kind !== 'comment' && token.kind !== 'javadoc';
}

/** Skips a balanced `<...>` generic type parameter list starting at `index` (which must point at `<`). */
function skipGenerics(tokens: Token[], index: number): number {
  if (tokens[index]?.text !== '<') return index;
  let depth = 0;
  let i = index;
  for (; i < tokens.length; i++) {
    if (tokens[i].text === '<') depth++;
    if (tokens[i].text === '>') {
      depth--;
      if (depth === 0) return i + 1;
    }
    // Handle '>>' / '>>>' tokenized as single symbols in some edge cases - not expected here since our tokenizer splits per-char.
  }
  return i;
}

/** Reads a possibly-generic, possibly-array, possibly-varargs type reference starting at `index`. Returns [typeText, nextIndex]. */
function readType(tokens: Token[], index: number): [string, number] {
  const parts: string[] = [];
  let i = index;
  let expectIdentifier = true; // true at start and immediately after a '.'

  // `void` is tokenized as a keyword (it's reserved), not an identifier, but
  // it's a legitimate (terminal — never qualified, generic, or arrayed in a
  // return-type position that matters here) type name, so handle it as a
  // special one-token case up front.
  if (tokens[i]?.kind === 'keyword' && tokens[i].text === 'void') {
    return ['void', i + 1];
  }

  while (i < tokens.length) {
    const t = tokens[i];
    if (!isSignificant(t)) { i++; continue; }
    if (expectIdentifier && t.kind === 'identifier') {
      parts.push(t.text);
      i++;
      expectIdentifier = false;
      continue;
    }
    if (!expectIdentifier && t.text === '.') {
      parts.push(t.text);
      i++;
      expectIdentifier = true;
      continue;
    }
    if (!expectIdentifier && t.text === '<') {
      const close = skipGenerics(tokens, i);
      parts.push(tokens.slice(i, close).map((x) => x.text).join(''));
      i = close;
      continue;
    }
    if (!expectIdentifier && (t.text === '[' || t.text === ']')) {
      parts.push(t.text);
      i++;
      continue;
    }
    if (!expectIdentifier && t.text === '...') {
      parts.push('...');
      i++;
      continue;
    }
    break;
  }
  return [normalizeTypeSpacing(parts.join('')), i];
}

function normalizeTypeSpacing(raw: string): string {
  return raw.replace(/,/g, ', ').replace(/,\s+/g, ', ').trim();
}

/** Parses an annotation usage like `@RequestMapping("/x")` or `@GetMapping(value = "/x", produces = "json")` starting at the `@` token. */
function parseAnnotation(tokens: Token[], atIndex: number, source: string): [JavaAnnotation, number] {
  let i = atIndex + 1;
  const nameStart = i;
  let expectIdentifier = true;
  while (i < tokens.length) {
    if (expectIdentifier && tokens[i].kind === 'identifier') {
      i++;
      expectIdentifier = false;
      continue;
    }
    if (!expectIdentifier && tokens[i].text === '.') {
      i++;
      expectIdentifier = true;
      continue;
    }
    break;
  }
  const name = tokens.slice(nameStart, i).map((t) => t.text).join('');

  let argumentsText: string | null = null;
  const args: Record<string, string> = {};

  if (tokens[i]?.text === '(') {
    const close = findMatching(tokens, i, '(', ')');
    argumentsText = tokens.slice(i + 1, close).map((t) => t.text).join(' ').trim();
    // Best-effort key=value extraction; falls back to a single 'value' key for bare-argument annotations.
    const kvPattern = /(\w+)\s*=\s*("(?:[^"\\]|\\.)*"|[\w.]+)/g;
    let match: RegExpExecArray | null;
    let foundKv = false;
    while ((match = kvPattern.exec(argumentsText)) !== null) {
      foundKv = true;
      args[match[1]] = match[2].replace(/^"|"$/g, '');
    }
    if (!foundKv && argumentsText.length > 0) {
      args['value'] = argumentsText.replace(/^"|"$/g, '');
    }
    i = close + 1;
  }

  const endOffset = tokens[i - 1]?.end ?? tokens[atIndex].end;
  return [
    {
      name,
      argumentsText,
      arguments: args,
      range: makeRange(source, tokens[atIndex].start, endOffset)
    },
    i
  ];
}

/** Consumes a run of annotations and modifier keywords preceding a declaration. Returns parsed pieces and next index. */
function parseModifiersAndAnnotations(
  tokens: Token[],
  start: number,
  source: string
): { annotations: JavaAnnotation[]; modifiers: string[]; nextIndex: number; precedingJavadoc: JavaDocComment | null } {
  let i = start;
  const annotations: JavaAnnotation[] = [];
  const modifiers: string[] = [];
  let precedingJavadoc: JavaDocComment | null = null;

  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind === 'javadoc') {
      precedingJavadoc = buildJavaDocComment(t, source);
      i++;
      continue;
    }
    if (t.kind === 'comment') {
      i++;
      continue;
    }
    if (t.kind === 'annotation-marker') {
      const [ann, next] = parseAnnotation(tokens, i, source);
      annotations.push(ann);
      i = next;
      continue;
    }
    if (t.kind === 'keyword' && MODIFIER_KEYWORDS.includes(t.text)) {
      modifiers.push(t.text);
      i++;
      continue;
    }
    break;
  }

  return { annotations, modifiers, nextIndex: i, precedingJavadoc };
}

function visibilityFromModifiers(modifiers: string[]): Visibility {
  if (modifiers.includes('public')) return 'public';
  if (modifiers.includes('protected')) return 'protected';
  if (modifiers.includes('private')) return 'private';
  return 'package';
}

function detectSpringRole(annotations: JavaAnnotation[]): SpringRole {
  const names = annotations.map((a) => a.name);
  if (names.includes('SpringBootApplication')) return 'springBootApplication';
  if (names.includes('RestController')) return 'restController';
  if (names.includes('Controller')) return 'controller';
  if (names.includes('Service')) return 'service';
  if (names.includes('Repository')) return 'repository';
  if (names.includes('Configuration')) return 'configuration';
  if (names.includes('Entity')) return 'entity';
  if (names.includes('Component')) return 'component';
  return 'none';
}

/** Computes a short stable hash for a method signature, used to detect staleness and key AI response caches. */
function hashSignature(method: Pick<JavaMethod, 'name' | 'returnType' | 'parameters' | 'thrownExceptions'>): string {
  const canonical = `${method.returnType ?? 'void'} ${method.name}(${method.parameters
    .map((p) => `${p.type} ${p.name}`)
    .join(',')}) throws ${method.thrownExceptions.join(',')}`;
  return crypto.createHash('sha1').update(canonical).digest('hex').slice(0, 12);
}

/** Parses a parenthesized parameter list starting at the `(` token index. Returns parameters and index after `)`. */
function parseParameterList(tokens: Token[], openParenIndex: number, source: string): [JavaParameter[], number] {
  const close = findMatching(tokens, openParenIndex, '(', ')');
  const params: JavaParameter[] = [];
  let i = openParenIndex + 1;

  while (i < close) {
    const { annotations, modifiers, nextIndex } = parseModifiersAndAnnotations(tokens, i, source);
    i = nextIndex;
    if (i >= close) break;

    let isVarArgs = false;
    const [type, afterType] = readType(tokens, i);
    i = afterType;
    if (type.endsWith('...')) {
      isVarArgs = true;
    }

    if (tokens[i]?.kind === 'identifier') {
      const name = tokens[i].text;
      i++;
      // Skip trailing [] for C-style array params e.g. `String args[]`
      while (tokens[i]?.text === '[' && tokens[i + 1]?.text === ']') {
        i += 2;
      }
      params.push({
        name,
        type: isVarArgs ? type.replace(/\.\.\.$/, '') + '...' : type,
        annotations,
        isFinal: modifiers.includes('final'),
        isVarArgs
      });
    }

    while (i < close && tokens[i].text !== ',') {
      i++;
    }
    if (tokens[i]?.text === ',') i++;
  }

  return [params, close + 1];
}

function parseThrowsClause(tokens: Token[], index: number): [string[], number] {
  let i = index;
  const exceptions: string[] = [];
  if (tokens[i]?.kind === 'keyword' && tokens[i].text === 'throws') {
    i++;
    while (i < tokens.length && tokens[i].text !== '{' && tokens[i].text !== ';') {
      const [type, next] = readType(tokens, i);
      if (type) exceptions.push(type);
      i = next;
      if (tokens[i]?.text === ',') i++;
      else break;
    }
  }
  return [exceptions, i];
}

/**
 * Parses the body of a type declaration (between `{` and matching `}`)
 * recovering nested methods, fields, enum constants, and nested types.
 */
function parseTypeBody(
  tokens: Token[],
  bodyOpenIndex: number,
  bodyCloseIndex: number,
  source: string,
  ownerKind: JavaTypeKind
): { methods: JavaMethod[]; fields: JavaField[]; enumConstants: JavaEnumConstant[]; nestedTypes: JavaType[] } {
  const methods: JavaMethod[] = [];
  const fields: JavaField[] = [];
  const enumConstants: JavaEnumConstant[] = [];
  const nestedTypes: JavaType[] = [];

  let i = bodyOpenIndex + 1;

  // For enums, the leading comma-separated constant list comes first, terminated by ';' or the closing brace.
  if (ownerKind === 'enum') {
    while (i < bodyCloseIndex) {
      const { precedingJavadoc, nextIndex } = parseModifiersAndAnnotations(tokens, i, source);
      i = nextIndex;
      if (tokens[i]?.kind !== 'identifier') break;
      const nameToken = tokens[i];
      let after = i + 1;
      if (tokens[after]?.text === '(') {
        after = findMatching(tokens, after, '(', ')') + 1;
      }
      if (tokens[after]?.text === '{') {
        after = findMatching(tokens, after, '{', '}') + 1;
      }
      enumConstants.push({
        name: nameToken.text,
        javadoc: precedingJavadoc,
        range: makeRange(source, nameToken.start, tokens[after - 1]?.end ?? nameToken.end)
      });
      i = after;
      if (tokens[i]?.text === ',') {
        i++;
        continue;
      }
      if (tokens[i]?.text === ';') {
        i++;
      }
      break;
    }
  }

  while (i < bodyCloseIndex) {
    const t = tokens[i];
    if (isSignificant(t) && t.text === ';') { i++; continue; }

    const { annotations, modifiers, nextIndex, precedingJavadoc } = parseModifiersAndAnnotations(tokens, i, source);
    i = nextIndex;
    if (i >= bodyCloseIndex) break;

    const declStart = tokens[i]?.start ?? t.start;

    // Nested type declaration
    if (tokens[i]?.kind === 'keyword' && ['class', 'interface', 'enum', 'record'].includes(tokens[i].text)) {
      const nested = parseTypeDeclaration(tokens, i, source, annotations, modifiers, precedingJavadoc);
      if (nested) {
        nestedTypes.push(nested.type);
        i = nested.nextIndex;
        continue;
      }
    }

    // Constructor: identifier immediately followed by '(' and no preceding type
    // Detect by lookahead: if generic type params (<T>) skip them first
    let lookahead = i;
    if (tokens[lookahead]?.text === '<') {
      lookahead = skipGenerics(tokens, lookahead);
    }
    const possibleNameForCtor = tokens[lookahead];
    if (possibleNameForCtor?.kind === 'identifier' && tokens[lookahead + 1]?.text === '(') {
      // Heuristic: constructors share the enclosing type's simple name, but we don't always have it here;
      // still treat identifier-immediately-followed-by-paren-with-no-separate-return-type as a constructor
      // only when the token before it was a modifier/annotation boundary (i.e., this IS the start of decl).
      const [params, afterParams] = parseParameterList(tokens, lookahead + 1, source);
      let afterThrows = afterParams;
      const [thrown, afterThrowsIdx] = parseThrowsClause(tokens, afterParams);
      afterThrows = afterThrowsIdx;

      if (tokens[afterThrows]?.text === '{') {
        const bodyClose = findMatching(tokens, afterThrows, '{', '}');
        const sigHash = hashSignature({ name: possibleNameForCtor.text, returnType: null, parameters: params, thrownExceptions: thrown });
        methods.push({
          name: possibleNameForCtor.text,
          returnType: null,
          isConstructor: true,
          visibility: visibilityFromModifiers(modifiers),
          modifiers,
          parameters: params,
          thrownExceptions: thrown,
          typeParameters: [],
          annotations,
          javadoc: precedingJavadoc,
          range: makeRange(source, declStart, tokens[bodyClose].end),
          signatureRange: makeRange(source, declStart, tokens[afterParams - 1]?.end ?? declStart),
          bodyRange: makeRange(source, tokens[afterThrows].start, tokens[bodyClose].end),
          isOverride: annotations.some((a) => a.name === 'Override'),
          isGetter: false,
          isSetter: false,
          signatureHash: sigHash
        });
        i = bodyClose + 1;
        continue;
      }
    }

    // Method or field: optional type params, then type, then identifier
    let cursor = i;
    let typeParameters: string[] = [];
    if (tokens[cursor]?.text === '<') {
      const close = skipGenerics(tokens, cursor);
      typeParameters = tokens.slice(cursor + 1, close - 1).map((x) => x.text);
      cursor = close;
    }

    const [type, afterType] = readType(tokens, cursor);
    cursor = afterType;

    if (tokens[cursor]?.kind === 'identifier') {
      const nameToken = tokens[cursor];
      const afterName = cursor + 1;

      if (tokens[afterName]?.text === '(') {
        // Method
        const [params, afterParams] = parseParameterList(tokens, afterName, source);
        const [thrown, afterThrows] = parseThrowsClause(tokens, afterParams);

        let bodyEnd = afterThrows;
        let bodyRange: SourceRange | null = null;
        if (tokens[afterThrows]?.text === '{') {
          const bodyClose = findMatching(tokens, afterThrows, '{', '}');
          bodyRange = makeRange(source, tokens[afterThrows].start, tokens[bodyClose].end);
          bodyEnd = bodyClose + 1;
        } else if (tokens[afterThrows]?.text === ';') {
          bodyEnd = afterThrows + 1;
        }

        const isGetter = /^get[A-Z]/.test(nameToken.text) && params.length === 0;
        const isSetter = /^set[A-Z]/.test(nameToken.text) && params.length === 1;
        const sigHash = hashSignature({ name: nameToken.text, returnType: type, parameters: params, thrownExceptions: thrown });

        methods.push({
          name: nameToken.text,
          returnType: type,
          isConstructor: false,
          visibility: visibilityFromModifiers(modifiers),
          modifiers,
          parameters: params,
          thrownExceptions: thrown,
          typeParameters,
          annotations,
          javadoc: precedingJavadoc,
          range: makeRange(source, declStart, tokens[bodyEnd - 1]?.end ?? tokens[afterParams - 1].end),
          signatureRange: makeRange(source, declStart, tokens[afterParams - 1]?.end ?? declStart),
          bodyRange,
          isOverride: annotations.some((a) => a.name === 'Override'),
          isGetter,
          isSetter,
          signatureHash: sigHash
        });
        i = bodyEnd;
        continue;
      } else {
        // Field (possibly multiple comma-separated declarators)
        let fieldCursor = afterName;
        const declaredNames: string[] = [nameToken.text];
        while (tokens[fieldCursor]?.text === ',') {
          fieldCursor++;
          if (tokens[fieldCursor]?.kind === 'identifier') {
            declaredNames.push(tokens[fieldCursor].text);
            fieldCursor++;
          }
          // skip array brackets / initializer for that declarator
          while (fieldCursor < bodyCloseIndex && tokens[fieldCursor]?.text !== ',' && tokens[fieldCursor]?.text !== ';') {
            fieldCursor++;
          }
        }
        while (fieldCursor < bodyCloseIndex && tokens[fieldCursor]?.text !== ';') {
          fieldCursor++;
        }
        const endOffset = tokens[fieldCursor]?.end ?? tokens[fieldCursor - 1]?.end ?? nameToken.end;
        for (const declaredName of declaredNames) {
          fields.push({
            name: declaredName,
            type,
            visibility: visibilityFromModifiers(modifiers),
            modifiers,
            annotations,
            javadoc: precedingJavadoc,
            range: makeRange(source, declStart, endOffset),
            isConstant: modifiers.includes('static') && modifiers.includes('final')
          });
        }
        i = fieldCursor + 1;
        continue;
      }
    }

    // Could not classify this declaration; skip forward to avoid infinite loop.
    i++;
  }

  return { methods, fields, enumConstants, nestedTypes };
}

/** Parses a single class/interface/enum/record/annotation declaration starting at the keyword token. */
function parseTypeDeclaration(
  tokens: Token[],
  keywordIndex: number,
  source: string,
  annotations: JavaAnnotation[],
  modifiers: string[],
  javadoc: JavaDocComment | null
): { type: JavaType; nextIndex: number } | null {
  const keyword = tokens[keywordIndex].text;
  const kindMap: Record<string, JavaTypeKind> = {
    class: 'class',
    interface: 'interface',
    enum: 'enum',
    record: 'record'
  };
  const kind = kindMap[keyword];
  if (!kind) return null;

  let i = keywordIndex + 1;
  if (tokens[i]?.kind !== 'identifier') return null;
  const name = tokens[i].text;
  i++;

  if (tokens[i]?.text === '<') {
    i = skipGenerics(tokens, i);
  }

  const recordComponents: JavaParameter[] = [];
  if (kind === 'record' && tokens[i]?.text === '(') {
    const [params, afterParams] = parseParameterList(tokens, i, source);
    recordComponents.push(...params);
    i = afterParams;
  }

  const extendsTypes: string[] = [];
  const implementsTypes: string[] = [];

  if (tokens[i]?.kind === 'keyword' && tokens[i].text === 'extends') {
    i++;
    while (i < tokens.length && tokens[i].text !== 'implements' && tokens[i].text !== '{' && tokens[i].text !== 'permits') {
      const [type, next] = readType(tokens, i);
      if (type) extendsTypes.push(type);
      i = next;
      if (tokens[i]?.text === ',') i++;
      else break;
    }
  }

  if (tokens[i]?.kind === 'keyword' && tokens[i].text === 'implements') {
    i++;
    while (i < tokens.length && tokens[i].text !== '{' && tokens[i].text !== 'permits') {
      const [type, next] = readType(tokens, i);
      if (type) implementsTypes.push(type);
      i = next;
      if (tokens[i]?.text === ',') i++;
      else break;
    }
  }

  // Skip `permits` clause for sealed types
  if (tokens[i]?.kind === 'keyword' && tokens[i].text === 'permits') {
    i++;
    while (i < tokens.length && tokens[i].text !== '{') i++;
  }

  if (tokens[i]?.text !== '{') {
    return null;
  }
  const bodyClose = findMatching(tokens, i, '{', '}');
  const { methods, fields, enumConstants, nestedTypes } = parseTypeBody(tokens, i, bodyClose, source, kind);

  const declStart = annotations[0]?.range.start ?? tokens[keywordIndex].start;

  return {
    type: {
      kind,
      name,
      visibility: visibilityFromModifiers(modifiers),
      modifiers,
      extendsTypes,
      implementsTypes,
      typeParameters: [],
      annotations,
      javadoc,
      methods,
      fields,
      enumConstants,
      nestedTypes,
      range: makeRange(source, typeof declStart === 'number' ? declStart : tokens[keywordIndex].start, tokens[bodyClose].end),
      springRole: detectSpringRole(annotations),
      recordComponents
    },
    nextIndex: bodyClose + 1
  };
}

/** Parses `package` and `import` statements at the top of the file, plus a package-level JavaDoc if present. */
function parseHeader(tokens: Token[], source: string): { packageName: string | null; imports: JavaImport[]; packageJavadoc: JavaDocComment | null; nextIndex: number } {
  let i = 0;
  let packageJavadoc: JavaDocComment | null = null;
  let packageName: string | null = null;
  const imports: JavaImport[] = [];
  let pendingJavadoc: JavaDocComment | null = null;

  while (i < tokens.length) {
    const t = tokens[i];
    if (!isSignificant(t)) {
      if (t.kind === 'javadoc') {
        // Hold the most recent javadoc comment seen so far without consuming
        // it permanently: if a `package` statement follows, it's the
        // package's own doc comment; otherwise (e.g. it directly precedes
        // the first type declaration) it must NOT be swallowed here, since
        // the main parser loop and parseModifiersAndAnnotations are
        // responsible for attaching it to that declaration instead.
        pendingJavadoc = buildJavaDocComment(t, source);
      }
      i++;
      continue;
    }
    if (t.kind === 'keyword' && t.text === 'package') {
      if (packageName === null) {
        packageJavadoc = pendingJavadoc;
      }
      pendingJavadoc = null;
      i++;
      const [pkg, next] = readType(tokens, i);
      packageName = pkg;
      i = next;
      while (tokens[i]?.text !== ';' && i < tokens.length) i++;
      i++;
      continue;
    }
    if (t.kind === 'keyword' && t.text === 'import') {
      pendingJavadoc = null;
      i++;
      let isStatic = false;
      if (tokens[i]?.text === 'static') {
        isStatic = true;
        i++;
      }
      const parts: string[] = [];
      let isWildcard = false;
      while (i < tokens.length && tokens[i].text !== ';') {
        if (tokens[i].text === '*') {
          isWildcard = true;
        } else if (tokens[i].kind === 'identifier' || tokens[i].text === '.') {
          parts.push(tokens[i].text);
        }
        i++;
      }
      i++;
      imports.push({ qualifiedName: parts.join(''), isStatic, isWildcard });
      continue;
    }
    break;
  }

  // Whatever javadoc we were holding when the loop broke (i.e. it precedes
  // the first real declaration rather than `package`/`import`) was never
  // consumed from the token stream — `i` still points at the javadoc token
  // itself in that case, so rewind isn't needed; we simply don't advance
  // past it here, leaving it for the main parsing loop to pick up via
  // parseModifiersAndAnnotations.
  let nextIndex = i;
  if (pendingJavadoc !== null) {
    // Find the javadoc token immediately preceding nextIndex and back up to it
    // so it's re-scanned (and properly attached) by the caller.
    let back = nextIndex - 1;
    while (back >= 0 && !isSignificant(tokens[back])) {
      if (tokens[back].kind === 'javadoc') {
        nextIndex = back;
        break;
      }
      back--;
    }
  }

  return { packageName, imports, packageJavadoc, nextIndex };
}

/**
 * Parses a complete .java source file into a {@link JavaCompilationUnit}.
 * Never throws: structural anomalies are recorded in `parseWarnings` and
 * parsing continues on a best-effort basis so the rest of the file is
 * still usable.
 */
export function parseJavaSource(filePath: string, source: string): JavaCompilationUnit {
  const warnings: string[] = [];
  let tokens: Token[];
  try {
    tokens = tokenize(source);
  } catch (err) {
    return {
      filePath,
      packageName: null,
      packageJavadoc: null,
      imports: [],
      types: [],
      usedFallbackParser: true,
      parseWarnings: [`Tokenization failed: ${err instanceof Error ? err.message : String(err)}`]
    };
  }

  const { packageName, imports, packageJavadoc, nextIndex } = parseHeader(tokens, source);
  const types: JavaType[] = [];

  let i = nextIndex;
  let guard = 0;
  while (i < tokens.length && guard < 100000) {
    guard++;
    const t = tokens[i];
    if (isSignificant(t) && t.text === ';') { i++; continue; }

    const startIndex = i;
    const { annotations, modifiers, nextIndex: afterMods, precedingJavadoc } = parseModifiersAndAnnotations(tokens, i, source);
    i = afterMods;

    if (tokens[i]?.kind === 'keyword' && ['class', 'interface', 'enum', 'record'].includes(tokens[i].text)) {
      const result = parseTypeDeclaration(tokens, i, source, annotations, modifiers, precedingJavadoc);
      if (result) {
        types.push(result.type);
        i = result.nextIndex;
        continue;
      } else {
        warnings.push(`Could not parse type declaration near offset ${tokens[i].start}`);
      }
    }

    if (i === startIndex) {
      // No progress made; advance one token to guarantee termination.
      i++;
    }
  }

  if (guard >= 100000) {
    warnings.push('Parser safety guard triggered (file too large or pathological structure); result may be incomplete.');
  }

  return {
    filePath,
    packageName,
    packageJavadoc,
    imports,
    types,
    usedFallbackParser: true,
    parseWarnings: warnings
  };
}
