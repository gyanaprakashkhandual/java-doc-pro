/**
 * Tree data provider backing the "Lint Diagnostics" view: a workspace -> file ->
 * issue drill-down mirroring the Problems panel but scoped specifically to
 * JavaDoc Pro's own rules, with one-click "fix" actions on fixable issues.
 */
import * as vscode from 'vscode';
import * as path from 'path';
import { getCachedWorkspaceReport, onDidRefreshWorkspaceReport } from '../services/workspaceReportCache';
import type { LintIssue, LintSeverity } from '../models/coverage';

export type LintTreeNode =
  | { kind: 'root' }
  | { kind: 'file'; filePath: string; issues: LintIssue[] }
  | { kind: 'issue'; issue: LintIssue };

function severityIcon(severity: LintSeverity): vscode.ThemeIcon {
  switch (severity) {
    case 'error':
      return new vscode.ThemeIcon('error', new vscode.ThemeColor('list.errorForeground'));
    case 'warning':
      return new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground'));
    case 'info':
      return new vscode.ThemeIcon('info', new vscode.ThemeColor('list.activeSelectionForeground'));
    default:
      return new vscode.ThemeIcon('lightbulb');
  }
}

/** Tree provider for the Lint Diagnostics view. */
export class LintTreeProvider implements vscode.TreeDataProvider<LintTreeNode>, vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<LintTreeNode | undefined>();
  readonly onDidChangeTreeData = this.changeEmitter.event;
  private readonly subscription: vscode.Disposable;

  constructor() {
    this.subscription = onDidRefreshWorkspaceReport(() => this.changeEmitter.fire(undefined));
  }

  refresh(): void {
    this.changeEmitter.fire(undefined);
  }

  getTreeItem(element: LintTreeNode): vscode.TreeItem {
    if (element.kind === 'root') {
      const snapshot = getCachedWorkspaceReport();
      const total = snapshot?.allLintIssues.filter((i) => i.severity !== 'off').length ?? 0;
      const item = new vscode.TreeItem('Lint Issues', vscode.TreeItemCollapsibleState.Expanded);
      item.description = snapshot ? `${total} issue${total === 1 ? '' : 's'}` : 'not scanned yet';
      item.iconPath = new vscode.ThemeIcon(total > 0 ? 'warning' : 'pass-filled');
      return item;
    }

    if (element.kind === 'file') {
      const item = new vscode.TreeItem(path.basename(element.filePath), vscode.TreeItemCollapsibleState.Collapsed);
      item.description = `${element.issues.length} issue${element.issues.length === 1 ? '' : 's'}`;
      item.resourceUri = vscode.Uri.file(element.filePath);
      item.tooltip = element.filePath;
      const worstSeverity = element.issues.some((i) => i.severity === 'error') ? 'error' : 'warning';
      item.iconPath = severityIcon(worstSeverity);
      return item;
    }

    const { issue } = element;
    const item = new vscode.TreeItem(issue.message, vscode.TreeItemCollapsibleState.None);
    item.description = issue.ruleId;
    item.iconPath = severityIcon(issue.severity);
    item.tooltip = `${issue.ruleId} (${issue.severity})\n${issue.message}`;
    item.contextValue = issue.quickFix ? 'javadocPro.lintIssueFixable' : 'javadocPro.lintIssue';
    item.command = {
      command: 'vscode.open',
      title: 'Open',
      arguments: [
        vscode.Uri.file(issue.filePath),
        { selection: new vscode.Range(issue.range.start.line, issue.range.start.character, issue.range.end.line, issue.range.end.character) }
      ]
    };
    return item;
  }

  getChildren(element?: LintTreeNode): LintTreeNode[] {
    const snapshot = getCachedWorkspaceReport();
    if (!element) {
      return [{ kind: 'root' }];
    }
    if (element.kind === 'root') {
      if (!snapshot) {
        return [];
      }
      const nodes: { kind: 'file'; filePath: string; issues: LintIssue[] }[] = [];
      for (const [filePath, issues] of snapshot.lintByFile.entries()) {
        const active = issues.filter((i) => i.severity !== 'off');
        if (active.length > 0) {
          nodes.push({ kind: 'file', filePath, issues: active });
        }
      }
      return nodes.sort((a, b) => b.issues.length - a.issues.length);
    }
    if (element.kind === 'file') {
      return element.issues.map((issue): LintTreeNode => ({ kind: 'issue', issue }));
    }
    return [];
  }

  dispose(): void {
    this.subscription.dispose();
    this.changeEmitter.dispose();
  }
}

/** Registers the Lint Diagnostics tree view. */
export function registerLintView(context: vscode.ExtensionContext): LintTreeProvider {
  const provider = new LintTreeProvider();
  const view = vscode.window.createTreeView('javadocPro.lintView', {
    treeDataProvider: provider,
    showCollapseAll: true
  });
  context.subscriptions.push(view, provider);

  // Bridges the view/item/context inline "fix" button (which VS Code invokes
  // with the provider's element, i.e. a LintTreeNode — not a URI/line pair)
  // into the real javadocPro.fixLintIssue command.
  context.subscriptions.push(
    vscode.commands.registerCommand('javadocPro.fixLintIssueFromTree', async (node?: LintTreeNode) => {
      if (!node || node.kind !== 'issue') {
        return;
      }
      await vscode.commands.executeCommand(
        'javadocPro.fixLintIssue',
        vscode.Uri.file(node.issue.filePath),
        node.issue.range.start.line
      );
    })
  );

  return provider;
}
