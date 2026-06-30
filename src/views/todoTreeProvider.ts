/**
 * Tree data provider backing the "Missing Documentation" (To-Do) view: a
 * focused, actionable list of every undocumented member across the workspace,
 * grouped by file, intended as a checklist distinct from the broader Coverage
 * Explorer (which shows documented members too) and Lint Diagnostics (which
 * shows rule violations, not just absence).
 */
import * as vscode from 'vscode';
import * as path from 'path';
import { getCachedWorkspaceReport, onDidRefreshWorkspaceReport } from '../services/workspaceReportCache';
import type { CoverageEntry } from '../models/coverage';

type TodoTreeNode =
  | { kind: 'root' }
  | { kind: 'file'; filePath: string; entries: CoverageEntry[] }
  | { kind: 'entry'; entry: CoverageEntry };

function categoryIcon(entry: CoverageEntry): vscode.ThemeIcon {
  switch (entry.category) {
    case 'class':
      return new vscode.ThemeIcon('symbol-class');
    case 'constructor':
      return new vscode.ThemeIcon('symbol-constructor');
    case 'method':
      return new vscode.ThemeIcon('symbol-method');
    case 'field':
      return new vscode.ThemeIcon('symbol-field');
    case 'enumConstant':
      return new vscode.ThemeIcon('symbol-enum-member');
    default:
      return new vscode.ThemeIcon('symbol-misc');
  }
}

/** Tree provider for the Missing Documentation view. */
export class TodoTreeProvider implements vscode.TreeDataProvider<TodoTreeNode>, vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<TodoTreeNode | undefined>();
  readonly onDidChangeTreeData = this.changeEmitter.event;
  private readonly subscription: vscode.Disposable;

  constructor() {
    this.subscription = onDidRefreshWorkspaceReport(() => this.changeEmitter.fire(undefined));
  }

  refresh(): void {
    this.changeEmitter.fire(undefined);
  }

  private undocumentedByFile(): Map<string, CoverageEntry[]> {
    const snapshot = getCachedWorkspaceReport();
    const result = new Map<string, CoverageEntry[]>();
    if (!snapshot) {
      return result;
    }
    for (const file of snapshot.coverage.files) {
      const missing = file.entries.filter((e) => !e.isDocumented);
      if (missing.length > 0) {
        result.set(file.filePath, missing);
      }
    }
    return result;
  }

  getTreeItem(element: TodoTreeNode): vscode.TreeItem {
    if (element.kind === 'root') {
      const total = [...this.undocumentedByFile().values()].reduce((sum, arr) => sum + arr.length, 0);
      const item = new vscode.TreeItem('Missing Documentation', vscode.TreeItemCollapsibleState.Expanded);
      item.description = total > 0 ? `${total} item${total === 1 ? '' : 's'}` : 'all documented ✓';
      item.iconPath = new vscode.ThemeIcon(total > 0 ? 'checklist' : 'pass-filled');
      return item;
    }

    if (element.kind === 'file') {
      const item = new vscode.TreeItem(path.basename(element.filePath), vscode.TreeItemCollapsibleState.Collapsed);
      item.description = `${element.entries.length} missing`;
      item.resourceUri = vscode.Uri.file(element.filePath);
      item.tooltip = element.filePath;
      item.iconPath = new vscode.ThemeIcon('file-code');
      return item;
    }

    const { entry } = element;
    const item = new vscode.TreeItem(entry.name, vscode.TreeItemCollapsibleState.None);
    item.description = `${entry.category} · ${entry.visibility}`;
    item.iconPath = categoryIcon(entry);
    item.contextValue = 'javadocPro.todoEntry';
    item.command = {
      command: 'javadocPro.generateForTodoEntry',
      title: 'Generate JavaDoc',
      arguments: [entry]
    };
    return item;
  }

  getChildren(element?: TodoTreeNode): TodoTreeNode[] {
    if (!element) {
      return [{ kind: 'root' }];
    }
    if (element.kind === 'root') {
      const byFile = this.undocumentedByFile();
      return [...byFile.entries()]
        .sort((a, b) => b[1].length - a[1].length)
        .map(([filePath, entries]): TodoTreeNode => ({ kind: 'file', filePath, entries }));
    }
    if (element.kind === 'file') {
      return element.entries.map((entry): TodoTreeNode => ({ kind: 'entry', entry }));
    }
    return [];
  }

  dispose(): void {
    this.subscription.dispose();
    this.changeEmitter.dispose();
  }
}

/** Registers the Missing Documentation tree view. */
export function registerTodoView(context: vscode.ExtensionContext): TodoTreeProvider {
  const provider = new TodoTreeProvider();
  const view = vscode.window.createTreeView('javadocPro.todoView', {
    treeDataProvider: provider,
    showCollapseAll: true
  });
  context.subscriptions.push(view, provider);
  return provider;
}
