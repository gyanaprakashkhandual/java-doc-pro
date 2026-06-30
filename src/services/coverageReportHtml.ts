/**
 * Renders a {@link WorkspaceCoverageReport} as a self-contained HTML document
 * for the webview panel and for file export. Uses VS Code's CSS custom
 * properties (`--vscode-*`) so the report matches the user's active theme
 * when viewed in-editor, while still degrading gracefully to readable
 * light-mode defaults when opened in an external browser after export.
 */
import type { WorkspaceCoverageReport, FileCoverageReport, MemberCategory } from '../models/coverage';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function barColor(percentage: number): string {
  if (percentage >= 90) return '#3fb950';
  if (percentage >= 60) return '#d29922';
  return '#f85149';
}

function renderFileRow(file: FileCoverageReport): string {
  const color = barColor(file.summary.percentage);
  return `
    <tr>
      <td class="file-cell" title="${escapeHtml(file.filePath)}">${escapeHtml(file.relativePath)}</td>
      <td class="num-cell">${file.summary.documentedMembers}/${file.summary.totalMembers}</td>
      <td class="num-cell">${file.summary.staleMembers}</td>
      <td class="bar-cell">
        <div class="bar-track">
          <div class="bar-fill" style="width:${file.summary.percentage}%; background:${color};"></div>
        </div>
        <span class="bar-label">${file.summary.percentage.toFixed(1)}%</span>
      </td>
    </tr>`;
}

const CATEGORY_LABELS: Record<MemberCategory, string> = {
  class: 'Classes',
  method: 'Methods',
  field: 'Fields',
  constructor: 'Constructors',
  enumConstant: 'Enum Constants'
};

/** Builds the full HTML document for the coverage report. */
export function buildCoverageReportHtml(report: WorkspaceCoverageReport): string {
  const { overall } = report;
  const generated = new Date(report.generatedAt).toLocaleString();
  const statusLabel = report.passesThreshold ? 'Passing' : 'Below Threshold';
  const statusColor = report.passesThreshold ? '#3fb950' : '#f85149';

  const categoryRows = Object.entries(overall.byCategory)
    .filter(([, value]) => value.total > 0)
    .map(([category, value]) => {
      const pct = value.total > 0 ? (value.documented / value.total) * 100 : 0;
      return `
        <tr>
          <td>${CATEGORY_LABELS[category as MemberCategory] ?? category}</td>
          <td class="num-cell">${value.documented}/${value.total}</td>
          <td class="bar-cell">
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%; background:${barColor(pct)};"></div></div>
            <span class="bar-label">${pct.toFixed(1)}%</span>
          </td>
        </tr>`;
    })
    .join('\n');

  const fileRows = [...report.files]
    .sort((a, b) => a.summary.percentage - b.summary.percentage)
    .map(renderFileRow)
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>JavaDoc Pro Coverage Report</title>
<style>
  :root {
    color-scheme: light dark;
  }
  body {
    font-family: var(--vscode-font-family, -apple-system, sans-serif);
    color: var(--vscode-foreground, #1f2328);
    background: var(--vscode-editor-background, #ffffff);
    padding: 24px 32px 48px;
    max-width: 980px;
    margin: 0 auto;
  }
  h1 { font-size: 1.5rem; margin-bottom: 4px; }
  .subtitle { opacity: 0.7; font-size: 0.85rem; margin-bottom: 28px; }
  .summary-cards {
    display: flex; gap: 16px; margin-bottom: 32px; flex-wrap: wrap;
  }
  .card {
    border: 1px solid var(--vscode-panel-border, #d0d7de);
    border-radius: 8px;
    padding: 16px 20px;
    min-width: 150px;
    flex: 1;
  }
  .card .label { font-size: 0.75rem; opacity: 0.65; text-transform: uppercase; letter-spacing: 0.04em; }
  .card .value { font-size: 1.8rem; font-weight: 600; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 32px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--vscode-panel-border, #e1e4e8); font-size: 0.85rem; }
  th { opacity: 0.65; font-weight: 600; text-transform: uppercase; font-size: 0.7rem; letter-spacing: 0.04em; }
  .num-cell { text-align: right; white-space: nowrap; width: 90px; }
  .file-cell { font-family: var(--vscode-editor-font-family, monospace); }
  .bar-cell { display: flex; align-items: center; gap: 10px; min-width: 200px; }
  .bar-track { flex: 1; height: 8px; border-radius: 4px; background: var(--vscode-panel-border, #e1e4e8); overflow: hidden; }
  .bar-fill { height: 100%; border-radius: 4px; }
  .bar-label { font-size: 0.78rem; opacity: 0.8; width: 48px; text-align: right; }
  h2 { font-size: 1.05rem; margin-top: 36px; margin-bottom: 12px; }
</style>
</head>
<body>
  <h1>JavaDoc Pro Coverage Report</h1>
  <div class="subtitle">Generated ${escapeHtml(generated)} &middot; ${escapeHtml(report.workspaceRoot)}</div>

  <div class="summary-cards">
    <div class="card">
      <div class="label">Overall Coverage</div>
      <div class="value" style="color:${barColor(overall.percentage)}">${overall.percentage.toFixed(1)}%</div>
    </div>
    <div class="card">
      <div class="label">Documented</div>
      <div class="value">${overall.documentedMembers}/${overall.totalMembers}</div>
    </div>
    <div class="card">
      <div class="label">Outdated</div>
      <div class="value">${overall.staleMembers}</div>
    </div>
    <div class="card">
      <div class="label">Status (≥ ${report.thresholdPercentage}%)</div>
      <div class="value" style="color:${statusColor}">${statusLabel}</div>
    </div>
  </div>

  <h2>By Member Category</h2>
  <table>
    <thead><tr><th>Category</th><th>Documented</th><th>Coverage</th></tr></thead>
    <tbody>${categoryRows || '<tr><td colspan="3">No members found.</td></tr>'}</tbody>
  </table>

  <h2>By File</h2>
  <table>
    <thead><tr><th>File</th><th>Documented</th><th>Outdated</th><th>Coverage</th></tr></thead>
    <tbody>${fileRows || '<tr><td colspan="4">No Java files scanned.</td></tr>'}</tbody>
  </table>
</body>
</html>`;
}
