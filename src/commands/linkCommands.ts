/**
 * Registers `javadocPro.detectBrokenLinks`: a focused command that scans the
 * workspace purely for `{@link}`/`@see` references that don't resolve to a
 * known workspace symbol, publishing only those as diagnostics (as opposed to
 * `validateWorkspace`, which runs the full lint rule set too).
 */
import * as vscode from 'vscode';
import { JavaDocDiagnosticsManager, issuesToDiagnostics, refreshSymbolIndexFromUnits } from '../providers/diagnosticsManager';
import { scanWorkspaceJavaFiles } from '../services/workspaceScanner';
import { buildSymbolIndex, detectBrokenLinks } from '../analyzers/linkAnalyzer';
import { readConfig } from '../config/configuration';
import { logger } from '../utils/logger';

/** Registers the broken-link detection command. Call once during activation. */
export function registerDetectBrokenLinksCommand(diagnostics: JavaDocDiagnosticsManager): vscode.Disposable {
  const disposable = vscode.commands.registerCommand('javadocPro.detectBrokenLinks', async () => {
    const config = readConfig();

    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'JavaDoc Pro: checking {@link} references…', cancellable: true },
      async (progress, token) => {
        const scanned = await scanWorkspaceJavaFiles(config.excludeGlobs, undefined, (current, total, fileName) => {
          progress.report({ message: `Scanning ${fileName} (${current}/${total})`, increment: 100 / Math.max(total, 1) });
        });
        if (token.isCancellationRequested) {
          return;
        }

        const units = scanned.map((s) => s.unit);
        const index = buildSymbolIndex(units);
        refreshSymbolIndexFromUnits(diagnostics, units);

        let totalBroken = 0;
        let filesWithBroken = 0;

        for (const unit of units) {
          const broken = detectBrokenLinks(unit, index);
          if (broken.length > 0) {
            totalBroken += broken.length;
            filesWithBroken += 1;
            try {
              diagnostics.getCollection().set(vscode.Uri.file(unit.filePath), issuesToDiagnostics(broken));
            } catch (error) {
              logger.warn(`Failed to publish broken-link diagnostics for ${unit.filePath}: ${String(error)}`);
            }
          }
        }

        if (totalBroken === 0) {
          void vscode.window.showInformationMessage(`JavaDoc Pro: no broken {@link}/@see references found across ${units.length} file(s). ✓`);
        } else {
          const action = await vscode.window.showWarningMessage(
            `JavaDoc Pro: found ${totalBroken} broken reference(s) across ${filesWithBroken} file(s).`,
            'Show Problems'
          );
          if (action === 'Show Problems') {
            await vscode.commands.executeCommand('workbench.actions.view.problems');
          }
        }
      }
    );
  });

  return disposable;
}
