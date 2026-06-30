/**
 * Registers `javadocPro.generateUmlFromJavadoc`: derives a lightweight class
 * relationship diagram (extends/implements edges) from the parsed workspace
 * and renders it as a self-contained SVG in a webview — no external diagram
 * library dependency, consistent with the rest of the extension's
 * zero-network, zero-extra-dependency design.
 */
import * as vscode from 'vscode';
import { readConfig } from '../config/configuration';
import { refreshWorkspaceReport, getCachedWorkspaceReport } from '../services/workspaceReportCache';
import { flattenTypes } from '../utils/astTraversal';
import type { JavaType } from '../models/javaAst';

interface DiagramNode {
  name: string;
  kind: string;
  x: number;
  y: number;
}

interface DiagramEdge {
  from: string;
  to: string;
  label: 'extends' | 'implements';
}

const NODE_WIDTH = 160;
const NODE_HEIGHT = 44;
const H_GAP = 60;
const V_GAP = 80;

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Builds nodes/edges from every type across the workspace whose extends/implements target is also in the workspace. */
function buildGraph(types: JavaType[]): { nodes: DiagramNode[]; edges: DiagramEdge[] } {
  const names = new Set(types.map((t) => t.name));
  const edges: DiagramEdge[] = [];

  for (const type of types) {
    for (const ext of type.extendsTypes) {
      if (names.has(ext)) {
        edges.push({ from: type.name, to: ext, label: 'extends' });
      }
    }
    for (const impl of type.implementsTypes) {
      if (names.has(impl)) {
        edges.push({ from: type.name, to: impl, label: 'implements' });
      }
    }
  }

  // Only include types that participate in at least one relationship —
  // a diagram of every unrelated class in a large codebase isn't useful.
  const connected = new Set<string>();
  for (const edge of edges) {
    connected.add(edge.from);
    connected.add(edge.to);
  }

  const relevantTypes = types.filter((t) => connected.has(t.name));
  const columns = Math.max(1, Math.ceil(Math.sqrt(relevantTypes.length)));
  const nodes: DiagramNode[] = relevantTypes.map((type, index) => ({
    name: type.name,
    kind: type.kind,
    x: 40 + (index % columns) * (NODE_WIDTH + H_GAP),
    y: 40 + Math.floor(index / columns) * (NODE_HEIGHT + V_GAP)
  }));

  return { nodes, edges };
}

function buildSvg(nodes: DiagramNode[], edges: DiagramEdge[]): string {
  const width = Math.max(400, ...nodes.map((n) => n.x + NODE_WIDTH + 40));
  const height = Math.max(300, ...nodes.map((n) => n.y + NODE_HEIGHT + 40));
  const byName = new Map(nodes.map((n) => [n.name, n]));

  const edgeMarkup = edges
    .map((edge) => {
      const from = byName.get(edge.from);
      const to = byName.get(edge.to);
      if (!from || !to) return '';
      const x1 = from.x + NODE_WIDTH / 2;
      const y1 = from.y + NODE_HEIGHT;
      const x2 = to.x + NODE_WIDTH / 2;
      const y2 = to.y;
      const dashed = edge.label === 'implements' ? 'stroke-dasharray="6,4"' : '';
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--vscode-charts-blue, #4daafc)" stroke-width="1.5" ${dashed} marker-end="url(#arrow)" />`;
    })
    .join('\n');

  const nodeMarkup = nodes
    .map(
      (node) => `
      <g>
        <rect x="${node.x}" y="${node.y}" width="${NODE_WIDTH}" height="${NODE_HEIGHT}" rx="6"
          fill="var(--vscode-editorWidget-background, #2d2d30)" stroke="var(--vscode-panel-border, #555)" stroke-width="1.2" />
        <text x="${node.x + NODE_WIDTH / 2}" y="${node.y + 18}" text-anchor="middle" font-size="11" fill="var(--vscode-descriptionForeground, #999)">${escapeXml(node.kind)}</text>
        <text x="${node.x + NODE_WIDTH / 2}" y="${node.y + 33}" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vscode-foreground, #ddd)">${escapeXml(node.name)}</text>
      </g>`
    )
    .join('\n');

  return `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">
    <defs>
      <marker id="arrow" markerWidth="8" markerHeight="8" refX="4" refY="4" orient="auto">
        <path d="M0,0 L8,4 L0,8 Z" fill="var(--vscode-charts-blue, #4daafc)" />
      </marker>
    </defs>
    ${edgeMarkup}
    ${nodeMarkup}
  </svg>`;
}

function buildHtml(svg: string, nodeCount: number): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: var(--vscode-font-family, sans-serif); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 16px; }
  .subtitle { opacity: 0.65; font-size: 0.82rem; margin-bottom: 16px; }
  .diagram-wrap { overflow: auto; border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 12px; }
</style>
</head>
<body>
  <div class="subtitle">${nodeCount} related type(s) found across the workspace. Solid lines = extends, dashed lines = implements.</div>
  <div class="diagram-wrap">${svg}</div>
</body>
</html>`;
}

/** Registers the UML/class-relationship diagram command. */
export function registerUmlCommand(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.generateUmlFromJavadoc', async () => {
    const config = readConfig();
    let snapshot = getCachedWorkspaceReport();
    if (!snapshot) {
      snapshot = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'JavaDoc Pro: scanning workspace for UML…' },
        () => refreshWorkspaceReport(config)
      );
    }

    const allTypes = snapshot.units.flatMap((unit) => flattenTypes(unit.types));
    const { nodes, edges } = buildGraph(allTypes);

    if (nodes.length === 0) {
      void vscode.window.showInformationMessage('JavaDoc Pro: no extends/implements relationships found between workspace types.');
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'javadocProUml',
      'JavaDoc Pro: Class Relationships',
      vscode.ViewColumn.Active,
      { enableScripts: false }
    );
    panel.webview.html = buildHtml(buildSvg(nodes, edges), nodes.length);
  });
}
