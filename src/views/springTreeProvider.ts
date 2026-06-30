/**
 * Tree data provider backing the "Spring Boot Components" view: groups every
 * type across the workspace with a detected Spring stereotype (controller,
 * service, repository, entity, configuration, component, application) so
 * users get an at-a-glance architectural map, distinct from the generic
 * file-by-file views.
 */
import * as vscode from 'vscode';
import { getCachedWorkspaceReport, onDidRefreshWorkspaceReport } from '../services/workspaceReportCache';
import { flattenTypes } from '../utils/astTraversal';
import type { JavaType, SpringRole } from '../models/javaAst';

interface SpringComponentEntry {
  type: JavaType;
  filePath: string;
}

type SpringTreeNode =
  | { kind: 'root' }
  | { kind: 'role'; role: SpringRole; entries: SpringComponentEntry[] }
  | { kind: 'component'; entry: SpringComponentEntry };

const ROLE_ORDER: SpringRole[] = [
  'springBootApplication',
  'restController',
  'controller',
  'service',
  'repository',
  'entity',
  'configuration',
  'component'
];

const ROLE_LABELS: Record<SpringRole, string> = {
  springBootApplication: 'Application',
  restController: 'REST Controllers',
  controller: 'Controllers',
  service: 'Services',
  repository: 'Repositories',
  entity: 'Entities',
  configuration: 'Configuration',
  component: 'Components',
  none: 'Other'
};

const ROLE_ICONS: Record<SpringRole, string> = {
  springBootApplication: 'rocket',
  restController: 'globe',
  controller: 'globe',
  service: 'gear',
  repository: 'database',
  entity: 'symbol-structure',
  configuration: 'settings-gear',
  component: 'symbol-misc',
  none: 'circle-outline'
};

/** Tree provider for the Spring Boot Components view. */
export class SpringTreeProvider implements vscode.TreeDataProvider<SpringTreeNode>, vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<SpringTreeNode | undefined>();
  readonly onDidChangeTreeData = this.changeEmitter.event;
  private readonly subscription: vscode.Disposable;

  constructor() {
    this.subscription = onDidRefreshWorkspaceReport(() => this.changeEmitter.fire(undefined));
  }

  refresh(): void {
    this.changeEmitter.fire(undefined);
  }

  private groupedByRole(): Map<SpringRole, SpringComponentEntry[]> {
    const snapshot = getCachedWorkspaceReport();
    const groups = new Map<SpringRole, SpringComponentEntry[]>();
    if (!snapshot) {
      return groups;
    }
    for (const unit of snapshot.units) {
      for (const type of flattenTypes(unit.types)) {
        if (type.springRole === 'none') {
          continue;
        }
        const list = groups.get(type.springRole) ?? [];
        list.push({ type, filePath: unit.filePath });
        groups.set(type.springRole, list);
      }
    }
    return groups;
  }

  getTreeItem(element: SpringTreeNode): vscode.TreeItem {
    if (element.kind === 'root') {
      const total = [...this.groupedByRole().values()].reduce((sum, arr) => sum + arr.length, 0);
      const item = new vscode.TreeItem('Spring Boot Components', vscode.TreeItemCollapsibleState.Expanded);
      item.description = total > 0 ? `${total} component${total === 1 ? '' : 's'}` : 'not scanned yet';
      item.iconPath = new vscode.ThemeIcon('layers');
      return item;
    }

    if (element.kind === 'role') {
      const item = new vscode.TreeItem(ROLE_LABELS[element.role], vscode.TreeItemCollapsibleState.Collapsed);
      item.description = `${element.entries.length}`;
      item.iconPath = new vscode.ThemeIcon(ROLE_ICONS[element.role]);
      return item;
    }

    const { type } = element.entry;
    const item = new vscode.TreeItem(type.name, vscode.TreeItemCollapsibleState.None);
    item.description = type.javadoc ? undefined : 'undocumented';
    item.iconPath = new vscode.ThemeIcon(type.javadoc ? 'symbol-class' : 'warning');
    item.tooltip = element.entry.filePath;
    item.contextValue = 'javadocPro.springComponent';
    item.command = {
      command: 'vscode.open',
      title: 'Open',
      arguments: [
        vscode.Uri.file(element.entry.filePath),
        { selection: new vscode.Range(type.range.start.line, type.range.start.character, type.range.start.line, type.range.start.character) }
      ]
    };
    return item;
  }

  getChildren(element?: SpringTreeNode): SpringTreeNode[] {
    if (!element) {
      return [{ kind: 'root' }];
    }
    if (element.kind === 'root') {
      const grouped = this.groupedByRole();
      return ROLE_ORDER.filter((role) => grouped.has(role)).map((role): SpringTreeNode => ({
        kind: 'role',
        role,
        entries: grouped.get(role) ?? []
      }));
    }
    if (element.kind === 'role') {
      return element.entries.map((entry): SpringTreeNode => ({ kind: 'component', entry }));
    }
    return [];
  }

  dispose(): void {
    this.subscription.dispose();
    this.changeEmitter.dispose();
  }
}

/** Registers the Spring Boot Components tree view. */
export function registerSpringView(context: vscode.ExtensionContext): SpringTreeProvider {
  const provider = new SpringTreeProvider();
  const view = vscode.window.createTreeView('javadocPro.springView', {
    treeDataProvider: provider,
    showCollapseAll: true
  });
  context.subscriptions.push(view, provider);
  return provider;
}
