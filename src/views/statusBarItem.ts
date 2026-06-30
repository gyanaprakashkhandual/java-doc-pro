/**
 * Status bar item showing live workspace JavaDoc coverage percentage
 * (e.g. "JavaDoc: 78%"), gated by `javadocPro.ui.showStatusBarCoverage`.
 * Clicking it opens the Coverage Explorer view. Updates automatically
 * whenever the shared workspace report cache refreshes.
 */
import * as vscode from 'vscode';
import { getCachedWorkspaceReport, onDidRefreshWorkspaceReport } from '../services/workspaceReportCache';
import { readConfig } from '../config/configuration';

let statusBarItem: vscode.StatusBarItem | undefined;
let refreshSubscription: vscode.Disposable | undefined;

function render(): void {
  if (!statusBarItem) {
    return;
  }
  const config = readConfig();
  if (!config.showStatusBarCoverage) {
    statusBarItem.hide();
    return;
  }

  const snapshot = getCachedWorkspaceReport();
  if (!snapshot) {
    statusBarItem.text = '$(book) JavaDoc: —';
    statusBarItem.tooltip = 'JavaDoc Pro: run "Validate Workspace" or generate documentation to compute coverage.';
  } else {
    const { overall, passesThreshold, thresholdPercentage } = snapshot.coverage;
    const icon = passesThreshold ? '$(book)' : '$(warning)';
    statusBarItem.text = `${icon} JavaDoc: ${overall.percentage.toFixed(0)}%`;
    statusBarItem.tooltip = passesThreshold
      ? `JavaDoc Pro: ${overall.documentedMembers}/${overall.totalMembers} members documented (threshold ${thresholdPercentage}%)`
      : `JavaDoc Pro: coverage ${overall.percentage.toFixed(1)}% is below the ${thresholdPercentage}% threshold`;
  }
  statusBarItem.show();
}

/** Creates and registers the status bar coverage item. Call once during activation. */
export function registerStatusBarItem(context: vscode.ExtensionContext): vscode.StatusBarItem {
  statusBarItem = vscode.window.createStatusBarItem('javadocPro.coverage', vscode.StatusBarAlignment.Right, 100);
  statusBarItem.name = 'JavaDoc Pro Coverage';
  statusBarItem.command = 'javadocPro.showCoverageReport';
  context.subscriptions.push(statusBarItem);

  refreshSubscription = onDidRefreshWorkspaceReport(() => render());
  context.subscriptions.push(refreshSubscription);
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('javadocPro.ui.showStatusBarCoverage')) {
      render();
    }
  }));

  render();
  return statusBarItem;
}
