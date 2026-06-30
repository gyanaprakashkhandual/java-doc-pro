/**
 * Extension activation entry point.
 *
 * Wires together every command registrar, provider, and tree view built
 * across the rest of the codebase. Kept deliberately thin: this file's only
 * job is orchestration — registration order, shared instances (the
 * diagnostics manager, the four tree providers), and the cross-cutting event
 * listeners (on-save hooks, on-type validation, config-change reactions).
 */
import * as vscode from 'vscode';
import { logger } from '../utils/logger';
import { readConfig } from '../config/configuration';

import { registerGenerationCommands } from '../commands/generateCommands';
import { registerUpdateCommands } from '../commands/updateCommands';
import { registerValidationCommands } from '../commands/validateCommands';
import { registerCoreCommands } from '../commands/coreCommands';
import { registerSpringDocCommands } from '../commands/springDocCommands';
import { registerModuleInfoCommands } from '../commands/moduleInfoCommands';
import { registerGitAndMavenCommands } from '../commands/gitAndMavenCommands';
import { registerDetectBrokenLinksCommand } from '../commands/linkCommands';
import { registerQualityGateCommand } from '../commands/qualityGateCommand';
import { registerOpenWalkthroughCommand } from '../commands/walkthroughCommand';
import { registerLivePreviewCommand } from '../commands/livePreviewCommand';
import { registerUmlCommand } from '../commands/umlCommand';
import { registerExportConfluenceCommand } from '../commands/confluenceExportCommand';

import { JavaDocDiagnosticsManager } from '../providers/diagnosticsManager';
import { registerCodeActionProvider } from '../providers/codeActionProvider';
import { registerInlayHintsProvider } from '../providers/inlayHintsProvider';
import { registerSettingsPanelCommand } from '../providers/settingsPanel';
import { registerAiSuggestionReviewFlow } from '../providers/aiSuggestionReview';

import { registerCoverageView } from '../views/coverageTreeProvider';
import { registerLintView } from '../views/lintTreeProvider';
import { registerTodoView } from '../views/todoTreeProvider';
import { registerSpringView } from '../views/springTreeProvider';
import { registerStatusBarItem } from '../views/statusBarItem';

import { refreshWorkspaceReport } from '../services/workspaceReportCache';
import { invalidateMavenProjectInfoCache } from '../services/mavenService';
import { clearAuthorCache } from '../services/authorService';
import { clearAiResponseCache } from '../services/aiService';

let outputChannel: vscode.OutputChannel | undefined;

/**
 * Kicks off a debounced background workspace scan so the tree views and
 * status bar have data without the user needing to manually run "Refresh".
 * Intentionally fire-and-forget: a slow scan on a huge monorepo shouldn't
 * block extension activation.
 */
function scheduleInitialWorkspaceScan(): void {
  if (!vscode.workspace.workspaceFolders || vscode.workspace.workspaceFolders.length === 0) {
    return;
  }
  setTimeout(() => {
    const config = readConfig();
    refreshWorkspaceReport(config).catch((error) => {
      logger.warn(`Initial workspace scan failed: ${String(error)}`);
    });
  }, 1500);
}

/** Wires the on-save hook (`javadocPro.generation.onSave`) to the active document save event. */
function registerOnSaveHook(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.workspace.onWillSaveTextDocument((event) => {
      if (event.document.languageId !== 'java') {
        return;
      }
      const config = readConfig(event.document.uri);
      if (config.onSave === 'off') {
        return;
      }
      // Generation on save is intentionally deferred to a follow-up edit
      // (rather than performed synchronously inside willSave, which must
      // complete fast) by invoking the same command path users trigger
      // manually, scoped to "new members only" vs "fill+update" via the
      // overwriteExisting flag baked into each mode.
      event.waitUntil(
        (async () => {
          try {
            if (config.onSave === 'newMembersOnly' || config.onSave === 'fillMissing') {
              await vscode.commands.executeCommand('javadocPro.generateForFile');
            } else if (config.onSave === 'fillAndUpdate') {
              await vscode.commands.executeCommand('javadocPro.generateForFile');
              await vscode.commands.executeCommand('javadocPro.updateOutdated');
            }
          } catch (error) {
            logger.warn(`On-save JavaDoc generation failed: ${String(error)}`);
          }
          return [];
        })()
      );
    })
  );
}

/** Wires debounced on-type validation (`javadocPro.validation.enableOnType`). */
function registerOnTypeValidation(context: vscode.ExtensionContext, diagnostics: JavaDocDiagnosticsManager): void {
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.languageId !== 'java') {
        return;
      }
      const config = readConfig(event.document.uri);
      if (!config.validationEnableOnType) {
        return;
      }
      diagnostics.scheduleLint(event.document, config.validationDebounceMs);
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((document) => {
      if (document.languageId !== 'java') {
        return;
      }
      const config = readConfig(document.uri);
      if (config.validationEnableOnType) {
        diagnostics.lintDocumentNow(document);
      }
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidCloseTextDocument((document) => {
      diagnostics.clearFor(document.uri);
    })
  );
}

/** Invalidates per-session caches (Maven project info, git author, AI response cache) when settings change. */
function registerCacheInvalidation(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('javadocPro.ai')) {
        clearAiResponseCache();
      }
      if (event.affectsConfiguration('javadocPro.author')) {
        clearAuthorCache();
      }
    })
  );
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (document.fileName.endsWith('pom.xml')) {
        invalidateMavenProjectInfoCache();
      }
    })
  );
}

/** Extension activation entry point, invoked by VS Code per the activationEvents in package.json. */
export function activate(context: vscode.ExtensionContext): void {
  outputChannel = vscode.window.createOutputChannel('JavaDoc Pro');
  logger.initialize(outputChannel);
  context.subscriptions.push(outputChannel);
  logger.info('JavaDoc Pro activating…');

  const diagnostics = new JavaDocDiagnosticsManager();
  context.subscriptions.push(diagnostics);

  // --- Generation, update, and validation commands ---
  registerGenerationCommands(context);
  registerUpdateCommands(context);
  registerValidationCommands(context, diagnostics);
  registerCoreCommands(context);
  registerSpringDocCommands(context);
  registerModuleInfoCommands(context);
  registerGitAndMavenCommands(context);
  context.subscriptions.push(registerDetectBrokenLinksCommand(diagnostics));
  context.subscriptions.push(registerQualityGateCommand());
  context.subscriptions.push(registerOpenWalkthroughCommand());
  context.subscriptions.push(registerSettingsPanelCommand(context));
  context.subscriptions.push(registerLivePreviewCommand(context));
  context.subscriptions.push(registerUmlCommand());
  context.subscriptions.push(registerExportConfluenceCommand());

  // --- Editor integrations ---
  context.subscriptions.push(registerCodeActionProvider(context));
  registerInlayHintsProvider(context);
  registerAiSuggestionReviewFlow(context);

  // --- Tree views + status bar (all read from the shared workspace report cache) ---
  registerCoverageView(context);
  registerLintView(context);
  registerTodoView(context);
  registerSpringView(context);
  registerStatusBarItem(context);

  // --- Cross-cutting listeners ---
  registerOnSaveHook(context);
  registerOnTypeValidation(context, diagnostics);
  registerCacheInvalidation(context);

  scheduleInitialWorkspaceScan();

  logger.info('JavaDoc Pro activated.');
}

/** Extension deactivation hook. Most cleanup is handled automatically via context.subscriptions. */
export function deactivate(): void {
  logger.info('JavaDoc Pro deactivating.');
}
