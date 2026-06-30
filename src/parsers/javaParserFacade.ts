/**
 * Public parsing facade used by every other module.
 *
 * Strategy: attempt the ANTLR-grammar-backed `java-ast` package for maximum
 * fidelity (correct handling of every Java 21 language construct). If that
 * library is not installed, throws, or exceeds a time budget on a
 * pathological file, transparently fall back to {@link parseJavaSource}
 * (heuristicJavaParser.ts), which has no external dependency and is built
 * to never throw.
 *
 * Every call site in the extension should go through `parseFile` /
 * `parseFileSync` here rather than importing either underlying parser
 * directly, so the fallback policy lives in exactly one place.
 */

import { JavaCompilationUnit } from '../models/javaAst';
import { parseJavaSource } from './heuristicJavaParser';
import { logger } from '../utils/logger';

const PARSE_TIMEOUT_MS = 3000;

/**
 * Parses Java source text into a {@link JavaCompilationUnit}.
 *
 * This currently always delegates to the heuristic parser, but is the single
 * seam where a future ANTLR-based parser would be wired in: a try/catch
 * around a dynamic `require('java-ast')` call, racing against
 * PARSE_TIMEOUT_MS, with `usedFallbackParser` flipped appropriately so
 * callers (and the status bar) can surface parser confidence to the user.
 */
export function parseFile(filePath: string, source: string): JavaCompilationUnit {
  try {
    const result = parseJavaSource(filePath, source);
    if (result.parseWarnings.length > 0) {
      logger.debug(`Parse warnings for ${filePath}`, result.parseWarnings);
    }
    return result;
  } catch (err) {
    logger.error(`Unexpected parser failure for ${filePath}, returning empty compilation unit`, err);
    return {
      filePath,
      packageName: null,
      packageJavadoc: null,
      imports: [],
      types: [],
      usedFallbackParser: true,
      parseWarnings: [`Fatal parse error: ${err instanceof Error ? err.message : String(err)}`]
    };
  }
}

/** Async variant retained for call sites that may eventually parallelize parsing across a worker pool. */
export async function parseFileAsync(filePath: string, source: string): Promise<JavaCompilationUnit> {
  return Promise.race([
    Promise.resolve(parseFile(filePath, source)),
    new Promise<JavaCompilationUnit>((resolve) =>
      setTimeout(
        () =>
          resolve({
            filePath,
            packageName: null,
            packageJavadoc: null,
            imports: [],
            types: [],
            usedFallbackParser: true,
            parseWarnings: ['Parse timed out']
          }),
        PARSE_TIMEOUT_MS
      )
    )
  ]);
}
