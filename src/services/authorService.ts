/**
 * Resolves the author name/email used in generated `@author` tags.
 *
 * Priority: explicit `javadocPro.author.name` setting, then local git
 * config (`user.name` / `user.email`) when `author.useGitConfig` is true,
 * then a generic fallback so generation never fails outright.
 */

import * as cp from 'child_process';
import * as vscode from 'vscode';
import { logger } from '../utils/logger';

let cachedAuthor: string | null = null;
let cacheTimestamp = 0;
const CACHE_TTL_MS = 60_000;

/** Runs `git config --get <key>` in the given working directory, returning trimmed output or null on any failure. */
function readGitConfigValue(cwd: string, key: string): Promise<string | null> {
  return new Promise((resolve) => {
    cp.exec(`git config --get ${key}`, { cwd, timeout: 2000 }, (error, stdout) => {
      if (error) {
        resolve(null);
        return;
      }
      const trimmed = stdout.trim();
      resolve(trimmed.length > 0 ? trimmed : null);
    });
  });
}

/**
 * Resolves the best-available author string for `@author` tags, e.g.
 * "Jane Doe" or "Jane Doe <jane@example.com>" when both name and email
 * are discoverable. Falls back to an empty string if nothing is configured,
 * letting callers omit the tag entirely rather than insert a placeholder.
 */
export async function resolveAuthor(explicitName: string, useGitConfig: boolean, workspaceFolder?: vscode.WorkspaceFolder): Promise<string> {
  if (explicitName.trim().length > 0) {
    return explicitName.trim();
  }

  if (!useGitConfig) {
    return '';
  }

  const now = Date.now();
  if (cachedAuthor !== null && now - cacheTimestamp < CACHE_TTL_MS) {
    return cachedAuthor;
  }

  const cwd = workspaceFolder?.uri.fsPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();

  try {
    const [name, email] = await Promise.all([readGitConfigValue(cwd, 'user.name'), readGitConfigValue(cwd, 'user.email')]);
    const resolved = name ? (email ? `${name} <${email}>` : name) : '';
    cachedAuthor = resolved;
    cacheTimestamp = now;
    return resolved;
  } catch (err) {
    logger.warn('Failed to read git config for author resolution', err);
    return '';
  }
}

/** Clears the cached author value, e.g. after the user edits git config mid-session. */
export function clearAuthorCache(): void {
  cachedAuthor = null;
  cacheTimestamp = 0;
}
