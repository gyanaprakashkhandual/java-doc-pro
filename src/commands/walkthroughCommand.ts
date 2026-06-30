/**
 * Registers `javadocPro.openWalkthrough`: opens the declarative walkthrough
 * defined in package.json's `contributes.walkthroughs` (id `javadocPro.gettingStarted`)
 * using VS Code's built-in walkthrough UI, rather than building a custom one.
 */
import * as vscode from 'vscode';

export function registerOpenWalkthroughCommand(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.openWalkthrough', async () => {
    await vscode.commands.executeCommand(
      'workbench.action.openWalkthrough',
      { category: 'javadoc-pro.javadoc-pro#javadocPro.gettingStarted' },
      false
    );
  });
}
