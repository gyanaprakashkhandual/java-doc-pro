/**
 * Discovers and parses .java files across the workspace, respecting
 * javadocPro.advanced.excludeGlobs and a sensible built-in ignore set
 * (target/, build/, generated sources). Used by every "...for Workspace"
 * command and by the Coverage Explorer's background refresh.
 */

import * as vscode from 'vscode';
import { minimatch } from 'minimatch';
import { JavaCompilationUnit } from '../models/javaAst';
import { parseFile } from '../parsers/javaParserFacade';
import { logger } from '../utils/logger';

export interface ScannedFile {
  uri: vscode.Uri;
  unit: JavaCompilationUnit;
}

/** True if relativePath matches any of the configured exclude globs. */
function isExcluded(relativePath: string, excludeGlobs: string[]): boolean {
  return excludeGlobs.some((glob) => minimatch(relativePath, glob, { dot: true }));
}

/**
 * Finds and parses all .java files under the given workspace folder (or
 * every workspace folder when none is specified), reporting progress via
 * the optional onProgress callback so callers can drive a VS Code
 * progress notification.
 */
export async function scanWorkspaceJavaFiles(
  excludeGlobs: string[],
  folder?: vscode.WorkspaceFolder,
  onProgress?: (current: number, total: number, fileName: string) => void
): Promise<ScannedFile[]> {
  const folders = folder ? [folder] : vscode.workspace.workspaceFolders ?? [];
  const results: ScannedFile[] = [];

  for (const wsFolder of folders) {
    const pattern = new vscode.RelativePattern(wsFolder, '**/*.java');
    const files = await vscode.workspace.findFiles(pattern, '**/node_modules/**');

    const filtered = files.filter((uri) => {
      const rel = vscode.workspace.asRelativePath(uri, false);
      return !isExcluded(rel, excludeGlobs);
    });

    for (let i = 0; i < filtered.length; i++) {
      const uri = filtered[i];
      onProgress?.(i + 1, filtered.length, vscode.workspace.asRelativePath(uri));
      try {
        const bytes = await vscode.workspace.fs.readFile(uri);
        const text = Buffer.from(bytes).toString('utf8');
        const unit = parseFile(uri.fsPath, text);
        results.push({ uri, unit });
      } catch (err) {
        logger.warn(`Failed to read/parse ${uri.fsPath}, skipping`, err);
      }
    }
  }

  return results;
}

/** Parses a single already-open document into a compilation unit, without touching the filesystem. */
export function parseDocument(document: vscode.TextDocument): JavaCompilationUnit {
  return parseFile(document.uri.fsPath, document.getText());
}
