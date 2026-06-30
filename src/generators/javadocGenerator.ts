/**
 * Core generation orchestrator.
 *
 * Given a parsed {@link JavaType}/{@link JavaMethod}/{@link JavaField} and
 * the active {@link JavaDocProConfigSnapshot}, produces the final JavaDoc
 * comment text to insert. Dispatches to heuristic generation, AI
 * generation, or both (hybrid: heuristic first, then AI enhancement when
 * available) based on `generation.mode`.
 *
 * This module owns NO VS Code editor APIs — it is pure text-in/text-out so
 * it can be unit tested without spinning up the extension host, and reused
 * identically by the interactive commands, the on-save hook, and the
 * headless CI quality-gate path.
 */

import * as vscode from 'vscode';
import { JavaField, JavaMethod, JavaType } from '../models/javaAst';
import { JavaDocProConfigSnapshot } from '../config/configuration';
import { buildJavadocText, buildSimpleJavadoc, FormattedTagInput } from './javadocFormatter';
import {
  generateFieldSummary,
  generateMethodSummary,
  generateParamDescription,
  generateReturnDescription,
  generateThrowsDescription,
  generateTypeSummary
} from './heuristicDescriptionGenerator';
import { buildSpringAwareMethodTags, buildSpringAwareTypeParagraphs } from './springAwareGenerator';
import { resolveAuthor } from '../services/authorService';
import { getMavenProjectInfo } from '../services/mavenService';
import { buildSystemPrompt, generateWithAi } from '../services/aiService';
import { logger } from '../utils/logger';

export interface GenerationContext {
  config: JavaDocProConfigSnapshot;
  extensionContext: vscode.ExtensionContext;
  workspaceFolder: vscode.WorkspaceFolder | undefined;
  /** Raw source text of the file, used to extract surrounding context for AI prompts. */
  sourceText: string;
}

/** Generates the full JavaDoc comment text for a class/interface/enum/record declaration. */
export async function generateTypeJavadoc(type: JavaType, indent: string, ctx: GenerationContext): Promise<string> {
  let summary = generateTypeSummary(type);
  const tags: FormattedTagInput[] = [];
  const extraParagraphs: string[] = ctx.config.springAnnotationAwareness ? buildSpringAwareTypeParagraphs(type) : [];

  if (ctx.config.generationMode === 'ai' || ctx.config.generationMode === 'hybrid') {
    const aiResult = await tryAiForType(type, ctx);
    if (aiResult?.summary) {
      summary = aiResult.summary;
    }
  }

  if (ctx.config.includeAuthorTag) {
    const author = await resolveAuthor(ctx.config.authorName, ctx.config.useGitConfigForAuthor, ctx.workspaceFolder);
    if (author) {
      tags.push({ tagName: 'author', name: null, description: author });
    }
  }

  if (ctx.config.includeVersionTag) {
    const mavenInfo = await getMavenProjectInfo();
    tags.push({ tagName: 'version', name: null, description: mavenInfo.version });
  }

  if (ctx.config.includeSinceTag) {
    const mavenInfo = await getMavenProjectInfo();
    tags.push({ tagName: 'since', name: null, description: mavenInfo.version });
  }

  for (const customTag of ctx.config.customTags) {
    if (customTag.appliesTo === 'class' || customTag.appliesTo === 'all') {
      tags.push({ tagName: customTag.tag, name: null, description: customTag.template });
    }
  }

  const dedupedTags = withDeduped(tags);

  if (extraParagraphs.length === 0) {
    return buildSimpleJavadoc(summary, dedupedTags, indent, ctx.config);
  }
  return buildJavadocText({ summary, extraParagraphs, tags: dedupedTags }, indent, ctx.config);
}

/** Generates the full JavaDoc comment text for a method or constructor. */
export async function generateMethodJavadoc(method: JavaMethod, indent: string, ctx: GenerationContext): Promise<string> {
  let summary = generateMethodSummary(method);
  let returnDescription = generateReturnDescription(method);
  const paramDescriptions = new Map(method.parameters.map((p) => [p.name, generateParamDescription(p)]));
  const throwsDescriptions = new Map(method.thrownExceptions.map((ex) => [ex, generateThrowsDescription(ex, method)]));

  if (ctx.config.generationMode === 'ai' || ctx.config.generationMode === 'hybrid') {
    const aiResult = await tryAiForMethod(method, ctx);
    if (aiResult) {
      if (aiResult.summary) summary = aiResult.summary;
      if (aiResult.returnDescription) returnDescription = aiResult.returnDescription;
      for (const [name, desc] of Object.entries(aiResult.paramDescriptions)) {
        if (desc) paramDescriptions.set(name, desc);
      }
      for (const [exType, desc] of Object.entries(aiResult.throwsDescriptions)) {
        if (desc) throwsDescriptions.set(exType, desc);
      }
    }
  }

  const tags: FormattedTagInput[] = [];

  for (const param of method.parameters) {
    tags.push({ tagName: 'param', name: param.name, description: paramDescriptions.get(param.name) ?? '' });
  }

  if (returnDescription && !method.isConstructor) {
    tags.push({ tagName: 'return', name: null, description: returnDescription });
  }

  for (const ex of method.thrownExceptions) {
    tags.push({ tagName: 'throws', name: ex, description: throwsDescriptions.get(ex) ?? '' });
  }

  if (ctx.config.springAnnotationAwareness) {
    tags.push(...buildSpringAwareMethodTags(method, ctx.config));
  }

  for (const customTag of ctx.config.customTags) {
    if (customTag.appliesTo === 'method' || customTag.appliesTo === 'all') {
      tags.push({ tagName: customTag.tag, name: null, description: customTag.template });
    }
  }

  return buildSimpleJavadoc(summary, tags, indent, ctx.config);
}

/** Generates the full JavaDoc comment text for a field declaration. */
export async function generateFieldJavadoc(field: JavaField, indent: string, ctx: GenerationContext): Promise<string> {
  const summary = generateFieldSummary(field);
  const tags: FormattedTagInput[] = [];

  for (const customTag of ctx.config.customTags) {
    if (customTag.appliesTo === 'field' || customTag.appliesTo === 'all') {
      tags.push({ tagName: customTag.tag, name: null, description: customTag.template });
    }
  }

  return buildSimpleJavadoc(summary, tags, indent, ctx.config);
}

function withDeduped(tags: FormattedTagInput[]): FormattedTagInput[] {
  const seen = new Set<string>();
  return tags.filter((t) => {
    const key = `${t.tagName}:${t.name ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function tryAiForMethod(method: JavaMethod, ctx: GenerationContext) {
  const signature = `${method.returnType ?? 'void'} ${method.name}(${method.parameters.map((p) => `${p.type} ${p.name}`).join(', ')})`;
  const context = extractSurroundingLines(ctx.sourceText, method.range.start.line, ctx.config.aiMaxContextLines);
  try {
    return await generateWithAi(
      ctx.extensionContext,
      ctx.config.aiProvider,
      ctx.config.aiModel,
      ctx.config.aiCustomEndpoint,
      ctx.config.aiTemperature,
      ctx.config.aiCacheResponses,
      {
        cacheKey: method.signatureHash,
        systemPrompt: buildSystemPrompt(ctx.config.aiMaxContextLines),
        userPrompt: `Method signature:\n${signature}\n\nSurrounding source context:\n${context}`
      }
    );
  } catch (err) {
    logger.warn(`AI generation failed for method ${method.name}, falling back to heuristic output`, err);
    return null;
  }
}

async function tryAiForType(type: JavaType, ctx: GenerationContext) {
  const context = extractSurroundingLines(ctx.sourceText, type.range.start.line, ctx.config.aiMaxContextLines);
  try {
    return await generateWithAi(
      ctx.extensionContext,
      ctx.config.aiProvider,
      ctx.config.aiModel,
      ctx.config.aiCustomEndpoint,
      ctx.config.aiTemperature,
      ctx.config.aiCacheResponses,
      {
        cacheKey: `type:${type.name}:${type.range.start.line}`,
        systemPrompt: buildSystemPrompt(ctx.config.aiMaxContextLines),
        userPrompt: `Type declaration: ${type.kind} ${type.name}\nSpring role: ${type.springRole}\n\nSurrounding source context:\n${context}`
      }
    );
  } catch (err) {
    logger.warn(`AI generation failed for type ${type.name}, falling back to heuristic output`, err);
    return null;
  }
}

function extractSurroundingLines(sourceText: string, centerLine: number, maxLines: number): string {
  const lines = sourceText.split('\n');
  const half = Math.floor(maxLines / 2);
  const start = Math.max(0, centerLine - half);
  const end = Math.min(lines.length, centerLine + half);
  return lines.slice(start, end).join('\n');
}
