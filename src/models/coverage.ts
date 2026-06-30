/**
 * Models for coverage metrics, lint diagnostics, and report payloads.
 * Shared between the analyzer layer, tree views, webview reports, and
 * the headless CI quality-gate command.
 */

import type { SourceRange } from './javaAst';

/** Category of a documentable member, used for grouping in coverage breakdowns. */
export type MemberCategory = 'class' | 'method' | 'field' | 'constructor' | 'enumConstant';

/** Per-member coverage record. */
export interface CoverageEntry {
  category: MemberCategory;
  name: string;
  qualifiedName: string;
  filePath: string;
  range: SourceRange;
  isDocumented: boolean;
  isTrivialAccessor: boolean;
  isStale: boolean;
  visibility: 'public' | 'protected' | 'private' | 'package';
}

/** Aggregated coverage numbers for a single file, package, or the whole workspace. */
export interface CoverageSummary {
  totalMembers: number;
  documentedMembers: number;
  staleMembers: number;
  percentage: number;
  byCategory: Record<MemberCategory, { total: number; documented: number }>;
}

/** Coverage data scoped to one file, including its member-level entries. */
export interface FileCoverageReport {
  filePath: string;
  relativePath: string;
  packageName: string | null;
  summary: CoverageSummary;
  entries: CoverageEntry[];
}

/** Full workspace coverage snapshot, the payload backing the Coverage Explorer tree and HTML report. */
export interface WorkspaceCoverageReport {
  generatedAt: string;
  workspaceRoot: string;
  overall: CoverageSummary;
  files: FileCoverageReport[];
  /** Coverage threshold from settings at the time of generation, for quality-gate comparisons. */
  thresholdPercentage: number;
  passesThreshold: boolean;
}

/** Lint rule severities, mirroring VS Code's DiagnosticSeverity but provider-agnostic. */
export type LintSeverity = 'error' | 'warning' | 'info' | 'hint' | 'off';

/** Identifier for every built-in lint rule. Kept as a union for compile-time exhaustiveness checks. */
export type LintRuleId =
  | 'missing-class-doc'
  | 'missing-method-doc'
  | 'missing-param-tag'
  | 'missing-return-tag'
  | 'missing-throws-tag'
  | 'param-name-mismatch'
  | 'param-order-mismatch'
  | 'empty-description'
  | 'outdated-signature'
  | 'broken-link-reference'
  | 'duplicate-tag'
  | 'first-sentence-too-long'
  | 'html-not-escaped'
  | 'deprecated-without-reason'
  | 'since-tag-missing-on-public-api'
  | 'inheritdoc-misuse';

/** A single lint finding for one JavaDoc comment or missing comment location. */
export interface LintIssue {
  ruleId: LintRuleId;
  severity: LintSeverity;
  message: string;
  filePath: string;
  range: SourceRange;
  /** Suggested automatic fix, if the rule supports one. Consumed by the CodeActionProvider. */
  quickFix: QuickFixDescriptor | null;
}

/** Describes an automated fix a lint issue can offer via VS Code's Quick Fix (lightbulb) UI. */
export interface QuickFixDescriptor {
  title: string;
  kind: 'insertTag' | 'removeTag' | 'reorderTags' | 'regenerateBlock' | 'escapeHtml' | 'addReason';
  /** Opaque payload interpreted by the fix executor; shape depends on `kind`. */
  payload: Record<string, unknown>;
}

/** Result of scanning one file for lint issues. */
export interface FileLintReport {
  filePath: string;
  issues: LintIssue[];
}

/** Severity counts used for status bar / summary badges. */
export interface LintSeverityCounts {
  error: number;
  warning: number;
  info: number;
  hint: number;
}
