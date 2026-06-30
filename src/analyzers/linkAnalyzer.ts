/**
 * Detects {@link} / {@linkplain} / @see references inside JavaDoc comments
 * that point at symbols which no longer exist — a common form of rot after
 * renames or deletions that neither javac nor javadoc itself reliably
 * catches at the comment-text level.
 *
 * Resolution is intentionally scoped to what's verifiable from a single
 * file plus its imports and the workspace's already-parsed type index,
 * without invoking a full Java compiler/classpath resolver. This means:
 *  - References to JDK/third-party types we have no source for are
 *    skipped (we can't prove a negative), avoiding false positives.
 *  - References to types/methods/fields declared in the workspace are
 *    fully checked, since we have their real signatures.
 */

import { JavaCompilationUnit, JavaType } from '../models/javaAst';
import { LintIssue } from '../models/coverage';

export interface WorkspaceSymbolIndex {
  /** Map of simple type name -> JavaType, aggregated across every parsed file in the workspace. */
  typesByName: Map<string, JavaType>;
}

const LINK_TAG_PATTERN = /\{@(?:link|linkplain)\s+([^}]+)\}/g;

interface ParsedReference {
  raw: string;
  typeName: string;
  memberName: string | null;
}

/** Parses a {@link Type#member}-style reference body into its type and optional member parts. */
function parseReferenceBody(body: string): ParsedReference | null {
  const trimmed = body.trim();
  const firstToken = trimmed.split(/\s+/)[0];
  if (!firstToken) return null;

  const [typePart, memberPart] = firstToken.split('#');
  const typeName = typePart.split('.').pop() ?? typePart;
  const memberName = memberPart ? memberPart.replace(/\(.*\)$/, '') : null;

  if (typeName.length === 0 && !memberName) return null;
  return { raw: firstToken, typeName, memberName };
}

function isResolvable(ref: ParsedReference, ownerType: JavaType, index: WorkspaceSymbolIndex): boolean {
  if (ref.typeName.length === 0 && ref.memberName) {
    return ownerType.methods.some((m) => m.name === ref.memberName) || ownerType.fields.some((f) => f.name === ref.memberName);
  }

  const targetType = ref.typeName === ownerType.name ? ownerType : index.typesByName.get(ref.typeName);

  if (!targetType) {
    return true;
  }

  if (!ref.memberName) {
    return true;
  }

  return (
    targetType.methods.some((m) => m.name === ref.memberName) ||
    targetType.fields.some((f) => f.name === ref.memberName) ||
    targetType.enumConstants.some((c) => c.name === ref.memberName)
  );
}

/** Scans every JavaDoc comment in a compilation unit for link/see references that resolve to nothing in the known workspace symbol index. */
export function detectBrokenLinks(unit: JavaCompilationUnit, index: WorkspaceSymbolIndex): LintIssue[] {
  const issues: LintIssue[] = [];

  function scanType(type: JavaType): void {
    const allDocs = [type.javadoc, ...type.methods.map((m) => m.javadoc), ...type.fields.map((f) => f.javadoc)].filter(
      (d): d is NonNullable<typeof d> => d !== null
    );

    for (const doc of allDocs) {
      let match: RegExpExecArray | null;
      LINK_TAG_PATTERN.lastIndex = 0;
      while ((match = LINK_TAG_PATTERN.exec(doc.raw)) !== null) {
        const ref = parseReferenceBody(match[1]);
        if (ref && !isResolvable(ref, type, index)) {
          issues.push({
            ruleId: 'broken-link-reference',
            severity: 'error',
            message: `{@link ${ref.raw}} does not resolve to any known member or type in this workspace.`,
            filePath: unit.filePath,
            range: doc.range,
            quickFix: null
          });
        }
      }

      for (const tag of doc.tags) {
        if (tag.tagName !== 'see') continue;
        const body = `${tag.name ?? ''} ${tag.description}`.trim();
        const ref = parseReferenceBody(body);
        if (ref && !isResolvable(ref, type, index)) {
          issues.push({
            ruleId: 'broken-link-reference',
            severity: 'error',
            message: `@see ${ref.raw} does not resolve to any known member or type in this workspace.`,
            filePath: unit.filePath,
            range: tag.range,
            quickFix: null
          });
        }
      }
    }

    for (const nested of type.nestedTypes) {
      scanType(nested);
    }
  }

  for (const type of unit.types) {
    scanType(type);
  }

  return issues;
}

/** Builds a workspace-wide symbol index from a set of already-parsed compilation units, for use by detectBrokenLinks across many files. */
export function buildSymbolIndex(units: JavaCompilationUnit[]): WorkspaceSymbolIndex {
  const typesByName = new Map<string, JavaType>();

  function indexType(type: JavaType): void {
    typesByName.set(type.name, type);
    for (const nested of type.nestedTypes) {
      indexType(nested);
    }
  }

  for (const unit of units) {
    for (const type of unit.types) {
      indexType(type);
    }
  }

  return { typesByName };
}
