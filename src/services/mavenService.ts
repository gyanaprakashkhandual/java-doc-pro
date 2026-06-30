/**
 * Lightweight pom.xml reader.
 *
 * Extracts just the handful of fields the rest of the extension actually
 * needs (groupId/artifactId/version, Java target version, Spring Boot
 * parent version, multi-module layout) using `fast-xml-parser` rather than
 * a full Maven model — this extension documents code, it doesn't build it,
 * so a complete POM object graph would be unused complexity.
 */

import { XMLParser } from 'fast-xml-parser';
import * as vscode from 'vscode';
import { MavenProjectInfo } from '../models/javaAst';
import { logger } from '../utils/logger';

const parser = new XMLParser({
  ignoreAttributes: false,
  trimValues: true
});

interface RawPomShape {
  project?: {
    groupId?: string;
    artifactId?: string;
    version?: string;
    parent?: { groupId?: string; artifactId?: string; version?: string; relativePath?: string };
    properties?: Record<string, unknown>;
    modules?: { module?: string | string[] };
  };
}

const DEFAULT_INFO: MavenProjectInfo = {
  groupId: '',
  artifactId: '',
  version: '0.0.1-SNAPSHOT',
  javaVersion: null,
  springBootVersion: null,
  isSpringBootProject: false,
  modules: []
};

/** Parses a pom.xml file's text content into a {@link MavenProjectInfo}. Never throws; returns sane defaults on malformed XML. */
export function parsePomXml(xmlText: string): MavenProjectInfo {
  try {
    const parsed = parser.parse(xmlText) as RawPomShape;
    const project = parsed.project;
    if (!project) {
      return DEFAULT_INFO;
    }

    const groupId = project.groupId ?? project.parent?.groupId ?? '';
    const version = project.version ?? project.parent?.version ?? DEFAULT_INFO.version;
    const artifactId = project.artifactId ?? '';

    const properties = project.properties ?? {};
    const javaVersion =
      (properties['java.version'] as string | undefined) ??
      (properties['maven.compiler.target'] as string | undefined) ??
      (properties['maven.compiler.source'] as string | undefined) ??
      null;

    const isSpringBootProject = project.parent?.artifactId === 'spring-boot-starter-parent' || groupId.includes('springframework');
    const springBootVersion = isSpringBootProject ? project.parent?.version ?? (properties['spring-boot.version'] as string | undefined) ?? null : null;

    let modules: string[] = [];
    const rawModules = project.modules?.module;
    if (Array.isArray(rawModules)) {
      modules = rawModules;
    } else if (typeof rawModules === 'string') {
      modules = [rawModules];
    }

    return {
      groupId,
      artifactId,
      version: String(version),
      javaVersion: javaVersion ? String(javaVersion) : null,
      springBootVersion: springBootVersion ? String(springBootVersion) : null,
      isSpringBootProject,
      modules
    };
  } catch (err) {
    logger.warn('Failed to parse pom.xml, using defaults', err);
    return DEFAULT_INFO;
  }
}

let cachedInfo: MavenProjectInfo | null = null;

/** Locates and parses the workspace's root pom.xml (first match), caching the result for the session. */
export async function getMavenProjectInfo(forceRefresh = false): Promise<MavenProjectInfo> {
  if (cachedInfo && !forceRefresh) {
    return cachedInfo;
  }

  const files = await vscode.workspace.findFiles('**/pom.xml', '**/target/**', 5);
  if (files.length === 0) {
    cachedInfo = DEFAULT_INFO;
    return cachedInfo;
  }

  // Prefer the shortest path (closest to workspace root = parent POM).
  const rootPom = files.sort((a, b) => a.fsPath.length - b.fsPath.length)[0];
  const bytes = await vscode.workspace.fs.readFile(rootPom);
  const text = Buffer.from(bytes).toString('utf8');
  cachedInfo = parsePomXml(text);
  return cachedInfo;
}

export function invalidateMavenProjectInfoCache(): void {
  cachedInfo = null;
}
