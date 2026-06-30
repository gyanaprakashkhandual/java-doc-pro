/**
 * Central cache for workspace-wide coverage and lint reports.
 *
 * Several UI surfaces (the four tree views, the status bar item, the HTML
 * coverage report, and the quality-gate command) all need the same underlying
 * data: a parsed snapshot of every Java file's coverage and lint state. Rather
 * than each surface re-scanning the workspace independently, this service owns
 * a single in-memory cache and fires `onDidRefreshWorkspaceReport` whenever it
 * changes, so consumers can simply read the latest snapshot and listen for updates.
 */
import * as vscode from 'vscode';
import type { JavaDocProConfigSnapshot } from '../config/configuration';
import type { JavaCompilationUnit } from '../models/javaAst';
import type { CoverageEntry, FileCoverageReport, LintIssue, WorkspaceCoverageReport } from '../models/coverage';
import { scanWorkspaceJavaFiles } from './workspaceScanner';
import { computeFileCoverage, summarizeEntries } from '../analyzers/coverageAnalyzer';
import { lintCompilationUnit } from '../analyzers/lintAnalyzer';
import { buildSymbolIndex, detectBrokenLinks } from '../analyzers/linkAnalyzer';
import { logger } from '../utils/logger';

/** Snapshot held by the cache: parsed units plus derived coverage/lint reports, indexed by file path. */
export interface WorkspaceReportSnapshot {
  generatedAt: string;
  units: JavaCompilationUnit[];
  coverage: WorkspaceCoverageReport;
  /** Lint issues (rule findings + broken links) keyed by absolute file path. */
  lintByFile: Map<string, LintIssue[]>;
  /** All lint issues flattened, for quick aggregate counts. */
  allLintIssues: LintIssue[];
}

let cachedSnapshot: WorkspaceReportSnapshot | null = null;
let isRefreshing = false;

const refreshEmitter = new vscode.EventEmitter<WorkspaceReportSnapshot>();
/** Fires whenever a workspace rescan completes with a fresh snapshot. */
export const onDidRefreshWorkspaceReport = refreshEmitter.event;

/** Returns the most recently computed snapshot, or `null` if no scan has run yet. */
export function getCachedWorkspaceReport(): WorkspaceReportSnapshot | null {
  return cachedSnapshot;
}

/**
 * Rescans the workspace, recomputes coverage and lint data for every file, and
 * updates the cache. Safe to call concurrently — overlapping calls return the
 * existing cached snapshot rather than triggering duplicate scans.
 */
export async function refreshWorkspaceReport(
  config: JavaDocProConfigSnapshot,
  workspaceFolder?: vscode.WorkspaceFolder,
  onProgress?: (current: number, total: number, fileName: string) => void
): Promise<WorkspaceReportSnapshot> {
  if (isRefreshing && cachedSnapshot) {
    return cachedSnapshot;
  }
  isRefreshing = true;
  try {
    const scanned = await scanWorkspaceJavaFiles(config.excludeGlobs, workspaceFolder, onProgress);
    const units = scanned.map((s) => s.unit);
    const workspaceRoot = workspaceFolder?.uri.fsPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';

    const fileReports: FileCoverageReport[] = [];
    const lintByFile = new Map<string, LintIssue[]>();
    const allLintIssues: LintIssue[] = [];
    const allEntries: CoverageEntry[] = [];

    const index = buildSymbolIndex(units);

    for (const unit of units) {
      try {
        const fileReport = computeFileCoverage(unit, workspaceRoot, config);
        fileReports.push(fileReport);
        allEntries.push(...fileReport.entries);

        const lintIssues = lintCompilationUnit(unit, config);
        const linkIssues = detectBrokenLinks(unit, index);
        const combined = [...lintIssues, ...linkIssues];
        lintByFile.set(unit.filePath, combined);
        allLintIssues.push(...combined);
      } catch (error) {
        logger.warn(`Failed computing reports for ${unit.filePath}: ${String(error)}`);
      }
    }

    const overall = summarizeEntries(allEntries);
    const coverage: WorkspaceCoverageReport = {
      generatedAt: new Date().toISOString(),
      workspaceRoot,
      overall,
      files: fileReports,
      thresholdPercentage: config.minimumCoverageThreshold,
      passesThreshold: overall.percentage >= config.minimumCoverageThreshold
    };

    cachedSnapshot = {
      generatedAt: coverage.generatedAt,
      units,
      coverage,
      lintByFile,
      allLintIssues
    };

    refreshEmitter.fire(cachedSnapshot);
    return cachedSnapshot;
  } finally {
    isRefreshing = false;
  }
}

/** Disposes the refresh event emitter. Call during extension deactivation. */
export function disposeWorkspaceReportCache(): void {
  refreshEmitter.dispose();
  cachedSnapshot = null;
}
