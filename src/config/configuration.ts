/**
 * Strongly-typed accessor over the `javadocPro.*` configuration namespace.
 *
 * Centralizing reads here means every other module gets compile-time safety
 * and a single place to update if a setting key or default ever changes,
 * instead of scattering `vscode.workspace.getConfiguration('javadocPro')`
 * string lookups across the codebase.
 */

import * as vscode from 'vscode';

export type GenerationMode = 'template' | 'heuristic' | 'ai' | 'hybrid';
export type OnSaveAction = 'off' | 'newMembersOnly' | 'fillMissing' | 'fillAndUpdate';
export type AiProvider = 'none' | 'anthropic' | 'openai' | 'azureOpenAI' | 'custom';

export interface CustomTagDefinition {
  tag: string;
  appliesTo: 'class' | 'method' | 'field' | 'all';
  template: string;
}

/** Read-only snapshot of all settings relevant to a single operation. Avoids repeated lookups mid-task. */
export interface JavaDocProConfigSnapshot {
  authorName: string;
  useGitConfigForAuthor: boolean;
  includeAuthorTag: boolean;
  includeSinceTag: boolean;
  includeVersionTag: boolean;
  wrapLength: number;
  alignTags: boolean;
  useMarkdownStyleLists: boolean;
  blankLineBeforeTags: boolean;
  generationMode: GenerationMode;
  overwriteExisting: boolean;
  skipGettersSetters: boolean;
  documentPrivateMembers: boolean;
  documentOverrides: boolean;
  onSave: OnSaveAction;
  springAnnotationAwareness: boolean;
  springDocumentHttpStatusCodes: boolean;
  springGenerateApiNoteTags: boolean;
  springLinkOpenApiAnnotations: boolean;
  validationEnableOnType: boolean;
  validationDebounceMs: number;
  validationRules: Record<string, string>;
  minimumCoverageThreshold: number;
  publicApiOnly: boolean;
  aiProvider: AiProvider;
  aiModel: string;
  aiCustomEndpoint: string;
  aiTemperature: number;
  aiMaxContextLines: number;
  aiCacheResponses: boolean;
  aiRequireReviewBeforeInsert: boolean;
  showStatusBarCoverage: boolean;
  showInlayHints: boolean;
  decorateOutdated: boolean;
  gutterIcons: boolean;
  mavenJavadocGoal: string;
  mavenFailOnWarning: boolean;
  confluenceSpaceKey: string;
  respectEditorconfig: boolean;
  customTags: CustomTagDefinition[];
  excludeGlobs: string[];
}

const NAMESPACE = 'javadocPro';

/**
 * Reads the entire `javadocPro` configuration section for a given resource
 * (so multi-root workspaces correctly resolve per-folder overrides) into a
 * plain, fully-typed snapshot object.
 */
export function readConfig(resource?: vscode.Uri): JavaDocProConfigSnapshot {
  const cfg = vscode.workspace.getConfiguration(NAMESPACE, resource);

  return {
    authorName: cfg.get<string>('author.name', ''),
    useGitConfigForAuthor: cfg.get<boolean>('author.useGitConfig', true),
    includeAuthorTag: cfg.get<boolean>('tags.includeAuthor', true),
    includeSinceTag: cfg.get<boolean>('tags.includeSince', true),
    includeVersionTag: cfg.get<boolean>('tags.includeVersion', false),
    wrapLength: cfg.get<number>('style.wrapLength', 100),
    alignTags: cfg.get<boolean>('style.alignTags', true),
    useMarkdownStyleLists: cfg.get<boolean>('style.useMarkdownStyleLists', false),
    blankLineBeforeTags: cfg.get<boolean>('style.blankLineBeforeTags', true),
    generationMode: cfg.get<GenerationMode>('generation.mode', 'hybrid'),
    overwriteExisting: cfg.get<boolean>('generation.overwriteExisting', false),
    skipGettersSetters: cfg.get<boolean>('generation.skipGettersSetters', false),
    documentPrivateMembers: cfg.get<boolean>('generation.documentPrivateMembers', false),
    documentOverrides: cfg.get<boolean>('generation.documentOverrides', false),
    onSave: cfg.get<OnSaveAction>('generation.onSave', 'off'),
    springAnnotationAwareness: cfg.get<boolean>('spring.enableAnnotationAwareness', true),
    springDocumentHttpStatusCodes: cfg.get<boolean>('spring.documentHttpStatusCodes', true),
    springGenerateApiNoteTags: cfg.get<boolean>('spring.generateApiNoteTags', true),
    springLinkOpenApiAnnotations: cfg.get<boolean>('spring.linkOpenApiAnnotations', true),
    validationEnableOnType: cfg.get<boolean>('validation.enableOnType', true),
    validationDebounceMs: cfg.get<number>('validation.debounceMs', 600),
    validationRules: cfg.get<Record<string, string>>('validation.rules', {}),
    minimumCoverageThreshold: cfg.get<number>('validation.minimumCoverageThreshold', 80),
    publicApiOnly: cfg.get<boolean>('validation.publicApiOnly', false),
    aiProvider: cfg.get<AiProvider>('ai.provider', 'none'),
    aiModel: cfg.get<string>('ai.model', 'claude-sonnet-4-6'),
    aiCustomEndpoint: cfg.get<string>('ai.customEndpoint', ''),
    aiTemperature: cfg.get<number>('ai.temperature', 0.2),
    aiMaxContextLines: cfg.get<number>('ai.maxContextLines', 400),
    aiCacheResponses: cfg.get<boolean>('ai.cacheResponses', true),
    aiRequireReviewBeforeInsert: cfg.get<boolean>('ai.requireReviewBeforeInsert', true),
    showStatusBarCoverage: cfg.get<boolean>('ui.showStatusBarCoverage', true),
    showInlayHints: cfg.get<boolean>('ui.showInlayHints', true),
    decorateOutdated: cfg.get<boolean>('ui.decorateOutdated', true),
    gutterIcons: cfg.get<boolean>('ui.gutterIcons', true),
    mavenJavadocGoal: cfg.get<string>('maven.javadocPluginGoal', 'javadoc:javadoc'),
    mavenFailOnWarning: cfg.get<boolean>('maven.failOnWarning', false),
    confluenceSpaceKey: cfg.get<string>('export.confluenceSpaceKey', ''),
    respectEditorconfig: cfg.get<boolean>('advanced.respectEditorconfig', true),
    customTags: cfg.get<CustomTagDefinition[]>('advanced.customTags', []),
    excludeGlobs: cfg.get<string[]>('advanced.excludeGlobs', [
      '**/target/**',
      '**/build/**',
      '**/generated/**'
    ])
  };
}

/** Registers a callback invoked whenever any `javadocPro.*` setting changes. Returns the disposable. */
export function onConfigChanged(callback: () => void): vscode.Disposable {
  return vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration(NAMESPACE)) {
      callback();
    }
  });
}
