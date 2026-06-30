/**
 * Bridges LintIssues to native VS Code Diagnostics, so JavaDoc quality
 * problems show up in the standard Problems panel, as squiggly underlines
 * in the editor, and in the status bar problem count — exactly like
 * compiler errors, with zero custom UI needed.
 *
 * Also drives on-type validation: a debounced listener re-lints the active
 * document after edits and republishes diagnostics for just that file.
 */

import * as vscode from 'vscode';
import { LintIssue, LintSeverity } from '../models/coverage';
import { lintCompilationUnit } from '../analyzers/lintAnalyzer';
import { detectBrokenLinks, buildSymbolIndex, WorkspaceSymbolIndex } from '../analyzers/linkAnalyzer';
import { parseDocument } from '../services/workspaceScanner';
import { readConfig } from '../config/configuration';

const DIAGNOSTIC_SOURCE = 'JavaDoc Pro';

function toVsCodeSeverity(severity: LintSeverity): vscode.DiagnosticSeverity {
  switch (severity) {
    case 'error':
      return vscode.DiagnosticSeverity.Error;
    case 'warning':
      return vscode.DiagnosticSeverity.Warning;
    case 'info':
      return vscode.DiagnosticSeverity.Information;
    case 'hint':
    default:
      return vscode.DiagnosticSeverity.Hint;
  }
}

function toRange(issue: LintIssue): vscode.Range {
  return new vscode.Range(issue.range.start.line, issue.range.start.character, issue.range.end.line, issue.range.end.character);
}

export interface JavaDocProDiagnostic extends vscode.Diagnostic {
  javadocProIssue?: LintIssue;
}

/** Converts lint issues for one file into VS Code Diagnostics, stashing the originating LintIssue for the CodeActionProvider to retrieve. */
export function issuesToDiagnostics(issues: LintIssue[]): vscode.Diagnostic[] {
  return issues
    .filter((issue) => issue.severity !== 'off')
    .map((issue) => {
      const diagnostic: JavaDocProDiagnostic = new vscode.Diagnostic(toRange(issue), issue.message, toVsCodeSeverity(issue.severity));
      diagnostic.source = DIAGNOSTIC_SOURCE;
      diagnostic.code = issue.ruleId;
      diagnostic.javadocProIssue = issue;
      return diagnostic;
    });
}

export class JavaDocDiagnosticsManager implements vscode.Disposable {
  private readonly collection: vscode.DiagnosticCollection;
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private workspaceIndex: WorkspaceSymbolIndex = { typesByName: new Map() };

  constructor() {
    this.collection = vscode.languages.createDiagnosticCollection('javadocPro');
  }

  public getCollection(): vscode.DiagnosticCollection {
    return this.collection;
  }

  public setWorkspaceIndex(index: WorkspaceSymbolIndex): void {
    this.workspaceIndex = index;
  }

  /** Lints a single document immediately and publishes its diagnostics. */
  public lintDocumentNow(document: vscode.TextDocument): LintIssue[] {
    if (document.languageId !== 'java') return [];
    const config = readConfig(document.uri);
    const unit = parseDocument(document);
    const issues = lintCompilationUnit(unit, config);
    const linkIssues = detectBrokenLinks(unit, this.workspaceIndex);
    const all = [...issues, ...linkIssues];
    this.collection.set(document.uri, issuesToDiagnostics(all));
    return all;
  }

  /** Schedules a debounced re-lint, used for on-type validation. */
  public scheduleLint(document: vscode.TextDocument, debounceMs: number): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.lintDocumentNow(document);
    }, debounceMs);
  }

  public clearFor(uri: vscode.Uri): void {
    this.collection.delete(uri);
  }

  public dispose(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.collection.dispose();
  }
}

/** Rebuilds the cross-file symbol index used for broken-link detection. Call after workspace-wide scans. */
export function refreshSymbolIndexFromUnits(manager: JavaDocDiagnosticsManager, units: Parameters<typeof buildSymbolIndex>[0]): void {
  manager.setWorkspaceIndex(buildSymbolIndex(units));
}
