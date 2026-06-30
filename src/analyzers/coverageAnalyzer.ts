/**
 * Computes JavaDoc coverage metrics from a parsed compilation unit.
 *
 * Coverage is calculated per-member (class, constructor, method, field,
 * enum constant) and rolled up into file- and workspace-level summaries.
 * Staleness detection (a documented member whose signature has likely
 * drifted since the comment was written) is approximated by comparing the
 * declared @param names against the current parameter list — an exact
 * diff against historical content isn't available without git blame
 * integration, but name/order mismatches catch the overwhelming majority
 * of real-world drift.
 */

import * as path from 'path';
import { JavaCompilationUnit, JavaField, JavaMethod, JavaType } from '../models/javaAst';
import { CoverageEntry, CoverageSummary, FileCoverageReport } from '../models/coverage';
import { JavaDocProConfigSnapshot } from '../config/configuration';

function emptySummary(): CoverageSummary {
  return {
    totalMembers: 0,
    documentedMembers: 0,
    staleMembers: 0,
    percentage: 100,
    byCategory: {
      class: { total: 0, documented: 0 },
      method: { total: 0, documented: 0 },
      field: { total: 0, documented: 0 },
      constructor: { total: 0, documented: 0 },
      enumConstant: { total: 0, documented: 0 }
    }
  };
}

/** True if a method's documented param tag names/order no longer match its actual parameter list. */
function isMethodSignatureStale(method: JavaMethod): boolean {
  if (!method.javadoc || method.javadoc.isInheritDocOnly) return false;
  const paramTags = method.javadoc.tags.filter((t) => t.tagName === 'param');
  const actualNames = method.parameters.map((p) => p.name);
  const docNames = paramTags.map((t) => t.name).filter((n): n is string => n !== null);

  if (actualNames.length !== docNames.length) return true;
  return actualNames.some((name, idx) => name !== docNames[idx]);
}

function shouldCountVisibility(visibility: string, publicApiOnly: boolean): boolean {
  if (!publicApiOnly) return true;
  return visibility === 'public' || visibility === 'protected';
}

function isTrivialAccessor(method: JavaMethod): boolean {
  return (method.isGetter || method.isSetter) && method.parameters.length <= 1;
}

/** Builds the flat list of coverage entries for a single type, recursing into nested types. */
function collectEntriesForType(type: JavaType, filePath: string, qualifiedPrefix: string, config: JavaDocProConfigSnapshot, out: CoverageEntry[]): void {
  const qualifiedName = `${qualifiedPrefix}${type.name}`;

  if (shouldCountVisibility(type.visibility, config.publicApiOnly)) {
    out.push({
      category: 'class',
      name: type.name,
      qualifiedName,
      filePath,
      range: type.range,
      isDocumented: type.javadoc !== null && type.javadoc.description.length > 0,
      isTrivialAccessor: false,
      isStale: false,
      visibility: type.visibility
    });
  }

  for (const method of type.methods) {
    if (!shouldCountVisibility(method.visibility, config.publicApiOnly)) continue;
    if (!config.documentPrivateMembers && method.visibility === 'private') continue;
    if (method.isOverride && !config.documentOverrides) continue;

    const trivial = isTrivialAccessor(method);
    if (config.skipGettersSetters && trivial) continue;

    const hasRealDoc = method.javadoc !== null && (method.javadoc.description.length > 0 || method.javadoc.isInheritDocOnly);

    out.push({
      category: method.isConstructor ? 'constructor' : 'method',
      name: method.name,
      qualifiedName: `${qualifiedName}#${method.name}(${method.parameters.map((p) => p.type).join(',')})`,
      filePath,
      range: method.range,
      isDocumented: hasRealDoc,
      isTrivialAccessor: trivial,
      isStale: isMethodSignatureStale(method),
      visibility: method.visibility
    });
  }

  for (const field of type.fields) {
    if (!shouldCountVisibility(field.visibility, config.publicApiOnly)) continue;
    if (!config.documentPrivateMembers && field.visibility === 'private' && !field.isConstant) continue;

    out.push({
      category: 'field',
      name: field.name,
      qualifiedName: `${qualifiedName}#${field.name}`,
      filePath,
      range: field.range,
      isDocumented: field.javadoc !== null && field.javadoc.description.length > 0,
      isTrivialAccessor: false,
      isStale: false,
      visibility: field.visibility
    });
  }

  for (const constant of type.enumConstants) {
    out.push({
      category: 'enumConstant',
      name: constant.name,
      qualifiedName: `${qualifiedName}#${constant.name}`,
      filePath,
      range: constant.range,
      isDocumented: constant.javadoc !== null && constant.javadoc.description.length > 0,
      isTrivialAccessor: false,
      isStale: false,
      visibility: 'public'
    });
  }

  for (const nested of type.nestedTypes) {
    collectEntriesForType(nested, filePath, `${qualifiedName}.`, config, out);
  }
}

/** Aggregates a flat entry list into a CoverageSummary. */
export function summarizeEntries(entries: CoverageEntry[]): CoverageSummary {
  const summary = emptySummary();

  for (const entry of entries) {
    summary.totalMembers++;
    summary.byCategory[entry.category].total++;
    if (entry.isDocumented) {
      summary.documentedMembers++;
      summary.byCategory[entry.category].documented++;
    }
    if (entry.isStale) {
      summary.staleMembers++;
    }
  }

  summary.percentage = summary.totalMembers === 0 ? 100 : Math.round((summary.documentedMembers / summary.totalMembers) * 1000) / 10;
  return summary;
}

/** Computes the full coverage report for a single parsed file. */
export function computeFileCoverage(unit: JavaCompilationUnit, workspaceRoot: string, config: JavaDocProConfigSnapshot): FileCoverageReport {
  const entries: CoverageEntry[] = [];
  for (const type of unit.types) {
    collectEntriesForType(type, unit.filePath, unit.packageName ? `${unit.packageName}.` : '', config, entries);
  }

  return {
    filePath: unit.filePath,
    relativePath: path.relative(workspaceRoot, unit.filePath),
    packageName: unit.packageName,
    summary: summarizeEntries(entries),
    entries
  };
}

/** True if a field is a public-final or static-final constant — exempted from some strict lint rules. */
export function isConstantField(field: JavaField): boolean {
  return field.modifiers.includes('final') && (field.modifiers.includes('static') || field.visibility === 'public');
}
