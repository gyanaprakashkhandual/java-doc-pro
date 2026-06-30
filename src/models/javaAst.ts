/**
 * Core domain models representing parsed Java source constructs.
 *
 * These types are intentionally decoupled from any specific parser
 * implementation (`java-ast`, regex-based fallback, etc.) so that the
 * rest of the extension — generators, analyzers, linters, views — can
 * depend on a single stable shape regardless of which parsing strategy
 * produced it.
 */

/** Zero-based, inclusive-exclusive line/column position within a document. */
export interface SourcePosition {
  line: number;
  character: number;
}

/** A contiguous span of source text. */
export interface SourceRange {
  start: SourcePosition;
  end: SourcePosition;
}

/** Visibility/access modifier of a Java member or type. */
export type Visibility = 'public' | 'protected' | 'private' | 'package';

/** Kind discriminator for top-level and nested Java types. */
export type JavaTypeKind = 'class' | 'interface' | 'enum' | 'record' | 'annotation';

/** A single parsed annotation usage, e.g. `@RequestMapping("/api/users")`. */
export interface JavaAnnotation {
  name: string;
  /** Raw text of arguments as written, e.g. `"/api/users"` or `value = "x", method = RequestMethod.GET`. */
  argumentsText: string | null;
  /** Parsed key/value pairs when arguments are simple literals or identifiers. */
  arguments: Record<string, string>;
  range: SourceRange;
}

/** A method or constructor parameter. */
export interface JavaParameter {
  name: string;
  type: string;
  annotations: JavaAnnotation[];
  isFinal: boolean;
  isVarArgs: boolean;
}

/** An existing JavaDoc comment block already attached to a node, if any. */
export interface JavaDocComment {
  /** Full raw text including the comment delimiters. */
  raw: string;
  /** First-sentence / summary line. */
  summary: string;
  /** Full description body (summary + remaining paragraphs), HTML/tags stripped of leading asterisks. */
  description: string;
  tags: JavaDocTag[];
  range: SourceRange;
  /** True if the comment is the special `{@inheritDoc}` marker only. */
  isInheritDocOnly: boolean;
}

/** A single block tag inside a JavaDoc comment, e.g. `@param name description`. */
export interface JavaDocTag {
  tagName: string;
  /** For @param/@throws: the parameter or exception name. Null for tags without a name token (@return, @deprecated). */
  name: string | null;
  description: string;
  range: SourceRange;
}

/** Method or constructor declaration. */
export interface JavaMethod {
  name: string;
  returnType: string | null;
  isConstructor: boolean;
  visibility: Visibility;
  modifiers: string[];
  parameters: JavaParameter[];
  thrownExceptions: string[];
  typeParameters: string[];
  annotations: JavaAnnotation[];
  javadoc: JavaDocComment | null;
  range: SourceRange;
  signatureRange: SourceRange;
  bodyRange: SourceRange | null;
  isOverride: boolean;
  isGetter: boolean;
  isSetter: boolean;
  /** Signature hash used for staleness detection and AI response caching. */
  signatureHash: string;
}

/** Field declaration. */
export interface JavaField {
  name: string;
  type: string;
  visibility: Visibility;
  modifiers: string[];
  annotations: JavaAnnotation[];
  javadoc: JavaDocComment | null;
  range: SourceRange;
  isConstant: boolean;
}

/** Enum constant declaration. */
export interface JavaEnumConstant {
  name: string;
  javadoc: JavaDocComment | null;
  range: SourceRange;
}

/**
 * A detected Spring stereotype/role inferred from class-level annotations.
 * Drives template selection in {@link SpringAwareGenerator}.
 */
export type SpringRole =
  | 'controller'
  | 'restController'
  | 'service'
  | 'repository'
  | 'component'
  | 'configuration'
  | 'entity'
  | 'springBootApplication'
  | 'none';

/** Top-level or nested Java type declaration (class/interface/enum/record/annotation). */
export interface JavaType {
  kind: JavaTypeKind;
  name: string;
  visibility: Visibility;
  modifiers: string[];
  extendsTypes: string[];
  implementsTypes: string[];
  typeParameters: string[];
  annotations: JavaAnnotation[];
  javadoc: JavaDocComment | null;
  methods: JavaMethod[];
  fields: JavaField[];
  enumConstants: JavaEnumConstant[];
  nestedTypes: JavaType[];
  range: SourceRange;
  springRole: SpringRole;
  /** Record components (Java 16+ records), parsed as a parameter list. */
  recordComponents: JavaParameter[];
}

/** Parsed import statement. */
export interface JavaImport {
  qualifiedName: string;
  isStatic: boolean;
  isWildcard: boolean;
}

/** Full parse result for a single .java source file. */
export interface JavaCompilationUnit {
  filePath: string;
  packageName: string | null;
  packageJavadoc: JavaDocComment | null;
  imports: JavaImport[];
  types: JavaType[];
  /** True if parsing fell back to the heuristic regex parser due to an AST parser failure. */
  usedFallbackParser: boolean;
  /** Non-fatal parse warnings, surfaced in the Problems panel under a separate diagnostic source. */
  parseWarnings: string[];
}

/** Maven project coordinates and detected facts relevant to documentation generation. */
export interface MavenProjectInfo {
  groupId: string;
  artifactId: string;
  version: string;
  javaVersion: string | null;
  springBootVersion: string | null;
  isSpringBootProject: boolean;
  modules: string[];
}
