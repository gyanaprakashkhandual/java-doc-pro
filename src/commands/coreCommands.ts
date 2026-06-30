/**
 * Core workspace-report commands: refreshing the tree views and showing/exporting
 * the HTML coverage report. These all drive (or read from) the shared
 * {@link refreshWorkspaceReport} cache so the four tree views and the status
 * bar item all observe a single consistent snapshot.
 */
import * as vscode from 'vscode';
import * as path from 'path';
import { readConfig } from '../config/configuration';
import { refreshWorkspaceReport, getCachedWorkspaceReport } from '../services/workspaceReportCache';
import { buildCoverageReportHtml } from '../services/coverageReportHtml';

/** Registers `javadocPro.refreshTreeView`: rescans the workspace and updates the shared report cache. */
function registerRefreshTreeView(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.refreshTreeView', async () => {
    const config = readConfig();
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'JavaDoc Pro: refreshing…', cancellable: false },
      async () => {
        await refreshWorkspaceReport(config, undefined, (current, total, fileName) => {
          // Progress is reported via the notification title only; per-file detail
          // would be noisy for a background refresh triggered by a toolbar click.
          void current;
          void total;
          void fileName;
        });
      }
    );
  });
}

/** Registers `javadocPro.showCoverageReport`: opens an HTML webview rendering the latest coverage snapshot. */
function registerShowCoverageReport(context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.showCoverageReport', async () => {
    let snapshot = getCachedWorkspaceReport();
    if (!snapshot) {
      const config = readConfig();
      snapshot = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'JavaDoc Pro: computing coverage…' },
        () => refreshWorkspaceReport(config)
      );
    }

    const panel = vscode.window.createWebviewPanel(
      'javadocProCoverageReport',
      'JavaDoc Pro: Coverage Report',
      vscode.ViewColumn.Active,
      { enableScripts: false }
    );
    panel.webview.html = buildCoverageReportHtml(snapshot.coverage);
    context.subscriptions.push(panel);
  });
}

/** Registers `javadocPro.exportCoverageReport`: writes the HTML coverage report to a file the user picks. */
function registerExportCoverageReport(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.exportCoverageReport', async () => {
    let snapshot = getCachedWorkspaceReport();
    if (!snapshot) {
      const config = readConfig();
      snapshot = await refreshWorkspaceReport(config);
    }

    const defaultUri = vscode.workspace.workspaceFolders?.[0]
      ? vscode.Uri.file(path.join(vscode.workspace.workspaceFolders[0].uri.fsPath, 'javadoc-coverage-report.html'))
      : undefined;

    const target = await vscode.window.showSaveDialog({
      defaultUri,
      filters: { 'HTML Report': ['html'] }
    });
    if (!target) {
      return;
    }

    const html = buildCoverageReportHtml(snapshot.coverage);
    await vscode.workspace.fs.writeFile(target, Buffer.from(html, 'utf8'));

    const action = await vscode.window.showInformationMessage(
      `JavaDoc Pro: coverage report exported to ${path.basename(target.fsPath)}.`,
      'Open'
    );
    if (action === 'Open') {
      await vscode.env.openExternal(target);
    }
  });
}

/** Registers all core report-cache commands. Call once during activation. */
export function registerCoreCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    registerRefreshTreeView(),
    registerShowCoverageReport(context),
    registerExportCoverageReport()
  );
}
