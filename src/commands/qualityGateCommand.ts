/**
 * Registers `javadocPro.runQualityGate`: a headless-friendly check intended for
 * CI pipelines (invoked via `code --remote` task runners, or manually before a
 * merge) that scans the workspace, computes coverage against
 * `javadocPro.validation.minimumCoverageThreshold`, counts lint errors, and
 * reports a single pass/fail verdict plus a written JSON summary so build
 * scripts can parse the result without depending on VS Code's UI.
 */
import * as vscode from 'vscode';
import * as path from 'path';
import { readConfig } from '../config/configuration';
import { refreshWorkspaceReport } from '../services/workspaceReportCache';
import { logger } from '../utils/logger';

interface QualityGateResult {
  generatedAt: string;
  coveragePercentage: number;
  coverageThreshold: number;
  coveragePassed: boolean;
  lintErrorCount: number;
  lintWarningCount: number;
  failOnWarning: boolean;
  overallPassed: boolean;
}

/** Registers the quality gate command. Call once during activation. */
export function registerQualityGateCommand(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.runQualityGate', async () => {
    const config = readConfig();

    const snapshot = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'JavaDoc Pro: running quality gate…', cancellable: false },
      () => refreshWorkspaceReport(config)
    );

    const lintErrorCount = snapshot.allLintIssues.filter((i) => i.severity === 'error').length;
    const lintWarningCount = snapshot.allLintIssues.filter((i) => i.severity === 'warning').length;
    const coveragePassed = snapshot.coverage.passesThreshold;
    const lintPassed = lintErrorCount === 0 && (!config.mavenFailOnWarning || lintWarningCount === 0);

    const result: QualityGateResult = {
      generatedAt: snapshot.coverage.generatedAt,
      coveragePercentage: snapshot.coverage.overall.percentage,
      coverageThreshold: snapshot.coverage.thresholdPercentage,
      coveragePassed,
      lintErrorCount,
      lintWarningCount,
      failOnWarning: config.mavenFailOnWarning,
      overallPassed: coveragePassed && lintPassed
    };

    const folder = vscode.workspace.workspaceFolders?.[0];
    if (folder) {
      const reportUri = vscode.Uri.file(path.join(folder.uri.fsPath, '.javadocpro-quality-gate.json'));
      try {
        await vscode.workspace.fs.writeFile(reportUri, Buffer.from(JSON.stringify(result, null, 2), 'utf8'));
      } catch (error) {
        logger.warn(`Failed to write quality gate report: ${String(error)}`);
      }
    }

    if (result.overallPassed) {
      void vscode.window.showInformationMessage(
        `JavaDoc Pro Quality Gate: PASSED — coverage ${result.coveragePercentage.toFixed(1)}% (≥ ${result.coverageThreshold}%), ${lintErrorCount} error(s).`
      );
    } else {
      const reasons: string[] = [];
      if (!coveragePassed) {
        reasons.push(`coverage ${result.coveragePercentage.toFixed(1)}% < threshold ${result.coverageThreshold}%`);
      }
      if (lintErrorCount > 0) {
        reasons.push(`${lintErrorCount} lint error(s)`);
      }
      if (config.mavenFailOnWarning && lintWarningCount > 0) {
        reasons.push(`${lintWarningCount} lint warning(s) (failOnWarning enabled)`);
      }
      void vscode.window.showErrorMessage(`JavaDoc Pro Quality Gate: FAILED — ${reasons.join('; ')}.`);
    }
  });
}
