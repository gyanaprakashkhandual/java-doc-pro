/**
 * AI-assisted documentation provider.
 *
 * Used when `generation.mode` is `"ai"` or `"hybrid"`. Supports Anthropic,
 * OpenAI, Azure OpenAI, and any OpenAI-compatible custom endpoint. API
 * keys are NEVER read from `settings.json` — they live exclusively in VS
 * Code's `SecretStorage`, set via the "JavaDoc Pro: Open Settings Panel"
 * webview, so they're never written to a workspace file that could be
 * committed to source control by accident.
 *
 * Every call result is cached (when `ai.cacheResponses` is true) keyed by
 * the method/class signature hash, so re-running generation on an
 * unchanged member never re-spends an API call.
 */

import * as vscode from 'vscode';
import * as https from 'https';
import { logger } from '../utils/logger';
import { AiProvider } from '../config/configuration';

const SECRET_KEY_PREFIX = 'javadocPro.apiKey.';

export interface AiGenerationRequest {
  /** Short stable cache key, typically the member's signatureHash. */
  cacheKey: string;
  /** The system-level instruction describing the documentation task and constraints. */
  systemPrompt: string;
  /** The user-level prompt containing the actual code context. */
  userPrompt: string;
}

export interface AiGenerationResult {
  summary: string;
  paramDescriptions: Record<string, string>;
  returnDescription: string;
  throwsDescriptions: Record<string, string>;
  fromCache: boolean;
}

const responseCache = new Map<string, AiGenerationResult>();

/** Stores an API key securely for the given provider. Called only from the Settings Panel webview message handler. */
export async function storeApiKey(context: vscode.ExtensionContext, provider: AiProvider, key: string): Promise<void> {
  await context.secrets.store(`${SECRET_KEY_PREFIX}${provider}`, key);
}

/** Removes a stored API key. */
export async function clearApiKey(context: vscode.ExtensionContext, provider: AiProvider): Promise<void> {
  await context.secrets.delete(`${SECRET_KEY_PREFIX}${provider}`);
}

/** Returns whether an API key is currently stored for the given provider, without exposing the key value. */
export async function hasApiKey(context: vscode.ExtensionContext, provider: AiProvider): Promise<boolean> {
  const value = await context.secrets.get(`${SECRET_KEY_PREFIX}${provider}`);
  return !!value && value.length > 0;
}

async function getApiKey(context: vscode.ExtensionContext, provider: AiProvider): Promise<string | null> {
  const value = await context.secrets.get(`${SECRET_KEY_PREFIX}${provider}`);
  return value ?? null;
}

interface ProviderEndpoint {
  hostname: string;
  path: string;
  headers: (apiKey: string) => Record<string, string>;
  buildBody: (systemPrompt: string, userPrompt: string, model: string, temperature: number) => unknown;
  parseResponse: (body: unknown) => string;
}

function anthropicEndpoint(): ProviderEndpoint {
  return {
    hostname: 'api.anthropic.com',
    path: '/v1/messages',
    headers: (apiKey) => ({
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    }),
    buildBody: (systemPrompt, userPrompt, model, temperature) => ({
      model,
      max_tokens: 1024,
      temperature,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }]
    }),
    parseResponse: (body) => {
      const typed = body as { content?: Array<{ type: string; text?: string }> };
      return typed.content?.find((b) => b.type === 'text')?.text ?? '';
    }
  };
}

function openAiCompatibleEndpoint(hostname: string, path: string): ProviderEndpoint {
  return {
    hostname,
    path,
    headers: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json'
    }),
    buildBody: (systemPrompt, userPrompt, model, temperature) => ({
      model,
      temperature,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    }),
    parseResponse: (body) => {
      const typed = body as { choices?: Array<{ message?: { content?: string } }> };
      return typed.choices?.[0]?.message?.content ?? '';
    }
  };
}

function resolveEndpoint(provider: AiProvider, customEndpoint: string): ProviderEndpoint | null {
  switch (provider) {
    case 'anthropic':
      return anthropicEndpoint();
    case 'openai':
      return openAiCompatibleEndpoint('api.openai.com', '/v1/chat/completions');
    case 'azureOpenAI':
      return customEndpoint ? openAiCompatibleEndpoint(new URL(customEndpoint).hostname, new URL(customEndpoint).pathname) : null;
    case 'custom':
      return customEndpoint ? openAiCompatibleEndpoint(new URL(customEndpoint).hostname, new URL(customEndpoint).pathname) : null;
    default:
      return null;
  }
}

function performHttpsRequest(endpoint: ProviderEndpoint, apiKey: string, body: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = https.request(
      {
        hostname: endpoint.hostname,
        path: endpoint.path,
        method: 'POST',
        headers: {
          ...endpoint.headers(apiKey),
          'content-length': Buffer.byteLength(payload)
        },
        timeout: 30_000
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 400) {
            reject(new Error(`AI provider returned HTTP ${res.statusCode}: ${data.slice(0, 500)}`));
            return;
          }
          try {
            resolve(JSON.parse(data));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('AI request timed out')));
    req.write(payload);
    req.end();
  });
}

/** Parses the model's raw text response (expected to be JSON) into the structured result shape, tolerating minor formatting drift. */
function parseModelOutput(rawText: string): Omit<AiGenerationResult, 'fromCache'> {
  const jsonMatch = /\{[\s\S]*\}/.exec(rawText);
  const jsonText = jsonMatch ? jsonMatch[0] : rawText;
  try {
    const parsed = JSON.parse(jsonText) as {
      summary?: string;
      params?: Record<string, string>;
      returns?: string;
      throws?: Record<string, string>;
    };
    return {
      summary: parsed.summary ?? '',
      paramDescriptions: parsed.params ?? {},
      returnDescription: parsed.returns ?? '',
      throwsDescriptions: parsed.throws ?? {}
    };
  } catch (err) {
    logger.warn('Failed to parse AI model output as JSON, treating entire response as summary text', err);
    return { summary: rawText.trim(), paramDescriptions: {}, returnDescription: '', throwsDescriptions: {} };
  }
}

/**
 * Requests AI-generated documentation content for one member. Returns null
 * (never throws to the caller) if no provider is configured, no API key is
 * stored, or the request fails — callers should treat null as "fall back
 * to heuristic generation".
 */
export async function generateWithAi(
  context: vscode.ExtensionContext,
  provider: AiProvider,
  model: string,
  customEndpoint: string,
  temperature: number,
  cacheResponses: boolean,
  request: AiGenerationRequest
): Promise<AiGenerationResult | null> {
  if (provider === 'none') {
    return null;
  }

  if (cacheResponses && responseCache.has(request.cacheKey)) {
    const cached = responseCache.get(request.cacheKey)!;
    return { ...cached, fromCache: true };
  }

  const endpoint = resolveEndpoint(provider, customEndpoint);
  if (!endpoint) {
    logger.warn(`No endpoint resolved for AI provider "${provider}"`);
    return null;
  }

  const apiKey = await getApiKey(context, provider);
  if (!apiKey) {
    logger.warn(`No API key stored for AI provider "${provider}"; run "JavaDoc Pro: Open Settings Panel" to configure one.`);
    return null;
  }

  try {
    const body = endpoint.buildBody(request.systemPrompt, request.userPrompt, model, temperature);
    const response = await performHttpsRequest(endpoint, apiKey, body);
    const rawText = endpoint.parseResponse(response);
    const result: AiGenerationResult = { ...parseModelOutput(rawText), fromCache: false };

    if (cacheResponses) {
      responseCache.set(request.cacheKey, result);
    }
    return result;
  } catch (err) {
    logger.error('AI generation request failed', err);
    return null;
  }
}

/** Clears the in-memory AI response cache, e.g. via a future "clear cache" command or on extension deactivation. */
export function clearAiResponseCache(): void {
  responseCache.clear();
}

/** Builds the standard system prompt instructing the model to return strict JSON matching our schema. */
export function buildSystemPrompt(maxContextLines: number): string {
  return [
    'You are a senior Java engineer writing precise, idiomatic JavaDoc comments for a Spring Boot codebase.',
    'You will be given a single method or class signature plus surrounding source context.',
    `Use at most ${maxContextLines} lines of context; ignore anything beyond that.`,
    'Respond with ONLY a single JSON object, no markdown fences, no commentary, matching exactly this shape:',
    '{"summary": string, "params": {"<paramName>": string}, "returns": string, "throws": {"<exceptionType>": string}}',
    'Rules: summary is one concise sentence, third-person, no "This method" filler. ' +
      'Param/return/throws descriptions are sentence fragments lowercase-started, no trailing period needed. ' +
      'Never invent behavior not evidenced by the code. Use {@code} and {@link} JavaDoc inline tags where natural. ' +
      'Keep everything factual and specific to the actual identifiers and types shown.'
  ].join('\n');
}
