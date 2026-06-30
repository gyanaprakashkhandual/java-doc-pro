/**
 * Two commands that shell out to external tools the user already has
 * installed: `git diff` to infer `@since`/`@deprecated` candidates from
 * recently changed public API surface, and `mvn javadoc:javadoc` to build
 * the standard HTML Javadoc site for the project.
 */
import * as vscode from 'vscode';
import { exec } from 'child_process';
import * as path from 'path';
import { readConfig } from '../config/configuration';
import { getMavenProjectInfo } from '../services/mavenService';
import { logger } from '../utils/logger';

function runCommand(command: string, cwd: string): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    exec(command, { cwd, maxBuffer: 1024 * 1024 * 20 }, (error, stdout, stderr) => {
      resolve({ stdout, stderr, code: error && typeof error.code === 'number' ? error.code : error ? 1 : 0 });
    });
  });
}

/** Matches added public method/class signatures in a unified diff hunk (`+    public ...`). */
const ADDED_PUBLIC_API_PATTERN = /^\+\s*(?:@\w+(?:\([^)]*\))?\s*)*public\s+(?:static\s+|final\s+|abstract\s+)*[\w<>[\],\s]+\s+(\w+)\s*\(/;
/** Matches removed/changed public signatures (`-    public ...`) to flag potential @deprecated candidates. */
const REMOVED_PUBLIC_API_PATTERN = /^-\s*(?:@\w+(?:\([^)]*\))?\s*)*public\s+(?:static\s+|final\s+|abstract\s+)*[\w<>[\],\s]+\s+(\w+)\s*\(/;

interface DiffFinding {
  filePath: string;
  kind: 'added' | 'changed';
  memberName: string;
}

function parseDiffForApiChanges(diffText: string): DiffFinding[] {
  const findings: DiffFinding[] = [];
  let currentFile = '';
  const removedNames = new Set<string>();
  const addedNames = new Set<string>();

  for (const line of diffText.split('\n')) {
    const fileMatch = line.match(/^\+\+\+ b\/(.+\.java)$/);
    if (fileMatch) {
      currentFile = fileMatch[1];
      removedNames.clear();
      addedNames.clear();
      continue;
    }
    const added = line.match(ADDED_PUBLIC_API_PATTERN);
    if (added && currentFile) {
      addedNames.add(added[1]);
    }
    const removed = line.match(REMOVED_PUBLIC_API_PATTERN);
    if (removed && currentFile) {
      removedNames.add(removed[1]);
    }
  }

  for (const name of addedNames) {
    if (!removedNames.has(name)) {
      findings.push({ filePath: currentFile, kind: 'added', memberName: name });
    } else {
      findings.push({ filePath: currentFile, kind: 'changed', memberName: name });
    }
  }

  return findings;
}

/** Registers `javadocPro.generateChangelogFromDiff`. */
function registerGenerateChangelogFromDiff(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.generateChangelogFromDiff', async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      void vscode.window.showWarningMessage('JavaDoc Pro: open a workspace folder first.');
      return;
    }

    const range = await vscode.window.showInputBox({
      prompt: 'Git diff range to analyze for API changes',
      value: 'HEAD~1..HEAD',
      placeHolder: 'e.g. HEAD~1..HEAD, main..feature/my-branch'
    });
    if (!range) {
      return;
    }

    const projectInfo = await getMavenProjectInfo();
    const { stdout, stderr, code } = await runCommand(`git diff ${range} -- "*.java"`, folder.uri.fsPath);

    if (code !== 0) {
      void vscode.window.showErrorMessage(`JavaDoc Pro: git diff failed. ${stderr.split('\n')[0] ?? ''}`.trim());
      logger.warn(`git diff failed for range ${range}: ${stderr}`);
      return;
    }
    if (!stdout.trim()) {
      void vscode.window.showInformationMessage(`JavaDoc Pro: no Java changes found in range ${range}.`);
      return;
    }

    const findings = parseDiffForApiChanges(stdout);
    const version = projectInfo.version || 'Unreleased';
    const date = new Date().toISOString().split('T')[0];

    const added = findings.filter((f) => f.kind === 'added');
    const changed = findings.filter((f) => f.kind === 'changed');

    const sections: string[] = [`## [${version}] - ${date}`, ''];
    if (added.length > 0) {
      sections.push('### Added', ...added.map((f) => `- \`${f.memberName}()\` in \`${f.filePath}\` — consider adding \`@since ${version}\`.`), '');
    }
    if (changed.length > 0) {
      sections.push('### Changed', ...changed.map((f) => `- \`${f.memberName}()\` in \`${f.filePath}\` signature changed — review for \`@deprecated\` or updated \`@param\`/\`@return\`.`), '');
    }
    if (added.length === 0 && changed.length === 0) {
      sections.push('_No new or changed public API members detected in this range._', '');
    }

    const changelogPath = path.join(folder.uri.fsPath, 'CHANGELOG.md');
    const changelogUri = vscode.Uri.file(changelogPath);
    let existingContent = '';
    try {
      const bytes = await vscode.workspace.fs.readFile(changelogUri);
      existingContent = Buffer.from(bytes).toString('utf8');
    } catch {
      existingContent = '# Changelog\n\n';
    }

    const insertionPoint = existingContent.indexOf('\n## ');
    const newContent =
      insertionPoint === -1
        ? `${existingContent.trimEnd()}\n\n${sections.join('\n')}\n`
        : `${existingContent.slice(0, insertionPoint + 1)}\n${sections.join('\n')}\n${existingContent.slice(insertionPoint + 1)}`;

    await vscode.workspace.fs.writeFile(changelogUri, Buffer.from(newContent, 'utf8'));
    await vscode.window.showTextDocument(changelogUri);
    void vscode.window.showInformationMessage(`JavaDoc Pro: added changelog entry for ${added.length} new and ${changed.length} changed API member(s).`);
  });
}

/** Registers `javadocPro.generateMavenSite`. */
function registerGenerateMavenSite(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.generateMavenSite', async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      void vscode.window.showWarningMessage('JavaDoc Pro: open a workspace folder first.');
      return;
    }
    const config = readConfig(folder.uri);
    const goal = config.mavenJavadocGoal || 'javadoc:javadoc';

    const terminal = vscode.window.createTerminal({ name: 'JavaDoc Pro: Maven Site', cwd: folder.uri.fsPath });
    terminal.show();
    terminal.sendText(`mvn ${goal}`);

    void vscode.window.showInformationMessage(
      `JavaDoc Pro: running "mvn ${goal}" in a terminal. The generated site will appear under target/site/apidocs (or target/reports/apidocs) once it completes.`
    );
  });
}

/** Registers both changelog and Maven site commands. Call once during activation. */
export function registerGitAndMavenCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(registerGenerateChangelogFromDiff(), registerGenerateMavenSite());
}
