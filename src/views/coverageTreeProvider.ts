/**
 * Tree data provider backing the "Coverage Explorer" view in the JavaDoc Pro
 * activity bar container. Shows a workspace -> file -> member drill-down with
 * documented/total counts and percentage badges, sourced from the shared
 * {@link WorkspaceReportSnapshot} cache so it never re-scans independently.
 */
import * as vscode from 'vscode';
import * as path from 'path';
import { getCachedWorkspaceReport, onDidRefreshWorkspaceReport, WorkspaceReportSnapshot } from '../services/workspaceReportCache';
import type { CoverageEntry, FileCoverageReport } from '../models/coverage';

/** Discriminated tree node: either the synthetic root summary, a file group, or a single member entry. */
type CoverageTreeNode =
  | { kind: 'root' }
  | { kind: 'file'; report: FileCoverageReport }
  | { kind: 'entry'; entry: CoverageEntry };

function percentColorIcon(percentage: number): vscode.ThemeIcon {
  if (percentage >= 90) {
    return new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'));
  }
  if (percentage >= 60) {
    return new vscode.ThemeIcon('warning', new vscode.ThemeColor('testing.iconQueued'));
  }
  return new vscode.ThemeIcon('error', new vscode.ThemeColor('testing.iconFailed'));
}

function categoryIcon(entry: CoverageEntry): vscode.ThemeIcon {
  switch (entry.category) {
    case 'class':
      return new vscode.ThemeIcon('symbol-class');
    case 'constructor':
      return new vscode.ThemeIcon('symbol-constructor');
    case 'method':
      return new vscode.ThemeIcon('symbol-method');
    case 'field':
      return new vscode.ThemeIcon('symbol-field');
    case 'enumConstant':
      return new vscode.ThemeIcon('symbol-enum-member');
    default:
      return new vscode.ThemeIcon('symbol-misc');
  }
}

/** Tree provider for the Coverage Explorer view. */
export class CoverageTreeProvider implements vscode.TreeDataProvider<CoverageTreeNode>, vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<CoverageTreeNode | undefined>();
  readonly onDidChangeTreeData = this.changeEmitter.event;
  private readonly subscription: vscode.Disposable;

  constructor() {
    this.subscription = onDidRefreshWorkspaceReport(() => this.changeEmitter.fire(undefined));
  }

  refresh(): void {
    this.changeEmitter.fire(undefined);
  }

  getTreeItem(element: CoverageTreeNode): vscode.TreeItem {
    if (element.kind === 'root') {
      const snapshot = getCachedWorkspaceReport();
      const item = new vscode.TreeItem('Workspace Coverage', vscode.TreeItemCollapsibleState.Expanded);
      if (snapshot) {
        const { overall } = snapshot.coverage;
        item.description = `${overall.percentage.toFixed(1)}% (${overall.documentedMembers}/${overall.totalMembers})`;
        item.iconPath = percentColorIcon(overall.percentage);
      } else {
        item.description = 'not scanned yet';
        item.iconPath = new vscode.ThemeIcon('circle-large-outline');
      }
      return item;
    }

    if (element.kind === 'file') {
      const { report } = element;
      const item = new vscode.TreeItem(
        path.basename(report.relativePath),
        vscode.TreeItemCollapsibleState.Collapsed
      );
      item.description = `${report.summary.percentage.toFixed(0)}% (${report.summary.documentedMembers}/${report.summary.totalMembers})`;
      item.iconPath = percentColorIcon(report.summary.percentage);
      item.resourceUri = vscode.Uri.file(report.filePath);
      item.tooltip = report.relativePath;
      item.contextValue = 'javadocPro.coverageFile';
      return item;
    }

    const { entry } = element;
    const item = new vscode.TreeItem(entry.name, vscode.TreeItemCollapsibleState.None);
    item.description = entry.isDocumented ? (entry.isStale ? 'outdated' : 'documented') : 'missing';
    item.iconPath = categoryIcon(entry);
    item.contextValue = entry.isDocumented ? 'javadocPro.coverageEntryDocumented' : 'javadocPro.coverageEntryMissing';
    item.command = {
      command: 'vscode.open',
      title: 'Open',
      arguments: [
        vscode.Uri.file(entry.filePath),
        { selection: new vscode.Range(entry.range.start.line, entry.range.start.character, entry.range.start.line, entry.range.start.character) }
      ]
    };
    return item;
  }

  getChildren(element?: CoverageTreeNode): CoverageTreeNode[] {
    const snapshot = getCachedWorkspaceReport();
    if (!element) {
      return [{ kind: 'root' }];
    }
    if (element.kind === 'root') {
      if (!snapshot) {
        return [];
      }
      return [...snapshot.coverage.files]
        .sort((a, b) => a.summary.percentage - b.summary.percentage)
        .map((report): CoverageTreeNode => ({ kind: 'file', report }));
    }
    if (element.kind === 'file') {
      return element.report.entries.map((entry): CoverageTreeNode => ({ kind: 'entry', entry }));
    }
    return [];
  }

  dispose(): void {
    this.subscription.dispose();
    this.changeEmitter.dispose();
  }
}

/** Registers the Coverage Explorer tree view. Returns the provider so other modules (status bar) can read from the same cache. */
export function registerCoverageView(context: vscode.ExtensionContext): CoverageTreeProvider {
  const provider = new CoverageTreeProvider();
  const view = vscode.window.createTreeView('javadocPro.coverageView', {
    treeDataProvider: provider,
    showCollapseAll: true
  });
  context.subscriptions.push(view, provider);
  return provider;
}

/** Re-exported for files that only need the snapshot type for typing purposes. */
export type { WorkspaceReportSnapshot };
