/**
 * Settings Panel webview: the one place users enter AI provider API keys.
 * Keys are sent here via postMessage and stored exclusively through
 * `aiService.storeApiKey`, which writes to VS Code SecretStorage — never to
 * settings.json — satisfying the "API keys never touch plaintext config"
 * design constraint noted throughout the AI service module.
 */
import * as vscode from 'vscode';
import { readConfig, AiProvider } from '../config/configuration';
import { storeApiKey, clearApiKey, hasApiKey } from '../services/aiService';

const PROVIDERS: { id: AiProvider; label: string }[] = [
  { id: 'none', label: 'None (disable AI features)' },
  { id: 'anthropic', label: 'Anthropic (Claude)' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'azureOpenAI', label: 'Azure OpenAI' },
  { id: 'custom', label: 'Custom OpenAI-compatible endpoint' }
];

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function buildHtml(context: vscode.ExtensionContext): Promise<string> {
  const config = readConfig();
  const keyStatuses = await Promise.all(
    PROVIDERS.filter((p) => p.id !== 'none').map(async (p) => ({ id: p.id, hasKey: await hasApiKey(context, p.id) }))
  );
  const statusMap = new Map(keyStatuses.map((s) => [s.id, s.hasKey]));

  const providerOptions = PROVIDERS.map(
    (p) => `<option value="${p.id}" ${p.id === config.aiProvider ? 'selected' : ''}>${escapeHtml(p.label)}</option>`
  ).join('');

  const keyRows = PROVIDERS.filter((p) => p.id !== 'none')
    .map((p) => {
      const has = statusMap.get(p.id) ?? false;
      return `
        <div class="key-row">
          <div class="key-label">
            <strong>${escapeHtml(p.label)}</strong>
            <span class="status ${has ? 'status-set' : 'status-unset'}">${has ? '● key stored' : '○ no key'}</span>
          </div>
          <div class="key-input-group">
            <input type="password" id="key-${p.id}" placeholder="Paste API key…" autocomplete="off" />
            <button data-action="save" data-provider="${p.id}">Save</button>
            <button data-action="clear" data-provider="${p.id}" class="secondary">Clear</button>
          </div>
        </div>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 20px 28px 40px; }
  h1 { font-size: 1.3rem; margin-bottom: 4px; }
  h2 { font-size: 1rem; margin-top: 28px; margin-bottom: 10px; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 6px; }
  .subtitle { opacity: 0.7; font-size: 0.85rem; margin-bottom: 24px; }
  select, input[type="password"] {
    background: var(--vscode-input-background); color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border, transparent); border-radius: 4px; padding: 6px 8px; font-size: 0.85rem;
  }
  select { min-width: 280px; }
  button {
    background: var(--vscode-button-background); color: var(--vscode-button-foreground);
    border: none; border-radius: 4px; padding: 6px 14px; font-size: 0.82rem; cursor: pointer;
  }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  .key-row { margin-bottom: 18px; }
  .key-label { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
  .status { font-size: 0.75rem; opacity: 0.8; }
  .status-set { color: #3fb950; }
  .status-unset { opacity: 0.5; }
  .key-input-group { display: flex; gap: 8px; align-items: center; }
  .key-input-group input { flex: 1; }
  .note { font-size: 0.78rem; opacity: 0.65; margin-top: 4px; }
  .field-row { margin-bottom: 14px; }
  label { display: block; font-size: 0.8rem; margin-bottom: 4px; opacity: 0.85; }
</style>
</head>
<body>
  <h1>JavaDoc Pro Settings</h1>
  <div class="subtitle">API keys are stored in VS Code's encrypted Secret Storage — never written to settings.json.</div>

  <h2>AI Provider</h2>
  <div class="field-row">
    <label for="provider-select">Active provider (also configurable via javadocPro.ai.provider)</label>
    <select id="provider-select">${providerOptions}</select>
  </div>

  <h2>API Keys</h2>
  ${keyRows}
  <div class="note">Keys are sent once via this panel and stored immediately; they are not redisplayed afterward for security.</div>

  <script>
    const vscode = acquireVsCodeApi();
    document.getElementById('provider-select').addEventListener('change', (e) => {
      vscode.postMessage({ type: 'setProvider', provider: e.target.value });
    });
    document.querySelectorAll('button[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const provider = btn.getAttribute('data-provider');
        const action = btn.getAttribute('data-action');
        if (action === 'save') {
          const input = document.getElementById('key-' + provider);
          const value = input.value.trim();
          if (!value) { return; }
          vscode.postMessage({ type: 'saveKey', provider, key: value });
          input.value = '';
        } else if (action === 'clear') {
          vscode.postMessage({ type: 'clearKey', provider });
        }
      });
    });
  </script>
</body>
</html>`;
}

/** Registers `javadocPro.openSettingsPanel`. */
export function registerSettingsPanelCommand(context: vscode.ExtensionContext): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.openSettingsPanel', async () => {
    const panel = vscode.window.createWebviewPanel('javadocProSettings', 'JavaDoc Pro Settings', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true
    });

    panel.webview.html = await buildHtml(context);

    panel.webview.onDidReceiveMessage(async (message: { type: string; provider?: AiProvider; key?: string }) => {
      try {
        if (message.type === 'setProvider' && message.provider) {
          await vscode.workspace.getConfiguration('javadocPro').update('ai.provider', message.provider, vscode.ConfigurationTarget.Global);
        } else if (message.type === 'saveKey' && message.provider && message.key) {
          await storeApiKey(context, message.provider, message.key);
          void vscode.window.showInformationMessage(`JavaDoc Pro: API key saved for ${message.provider}.`);
          panel.webview.html = await buildHtml(context);
        } else if (message.type === 'clearKey' && message.provider) {
          await clearApiKey(context, message.provider);
          void vscode.window.showInformationMessage(`JavaDoc Pro: API key cleared for ${message.provider}.`);
          panel.webview.html = await buildHtml(context);
        }
      } catch (error) {
        void vscode.window.showErrorMessage(`JavaDoc Pro: settings update failed — ${String(error)}`);
      }
    });

    context.subscriptions.push(panel);
  });
}
