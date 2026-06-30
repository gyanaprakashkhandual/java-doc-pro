/**
 * Heuristic natural-language generator.
 *
 * Produces human-readable English descriptions purely from structural
 * signals already available in the parsed AST — identifier names, types,
 * modifiers, Spring annotations, thrown exceptions — with zero network
 * calls. This is the engine behind `generation.mode = "heuristic"` and the
 * baseline that `"hybrid"` mode falls back to whenever the AI provider is
 * unavailable, rate-limited, or disabled.
 *
 * The quality bar here matters: this is what most users will see by
 * default, so the phrasing intentionally avoids generic filler like
 * "This method does X" in favor of specific, varied, grammatically
 * correct sentences derived from verb/noun decomposition of identifiers.
 */

import { JavaField, JavaMethod, JavaParameter, JavaType } from '../models/javaAst';
import { capitalizeFirst, ensureTerminalPunctuation, splitIdentifierWords } from '../utils/textUtils';

const COMMON_VERB_PREFIXES: Record<string, string> = {
  get: 'Returns',
  fetch: 'Fetches',
  retrieve: 'Retrieves',
  find: 'Finds',
  search: 'Searches for',
  load: 'Loads',
  read: 'Reads',
  set: 'Sets',
  update: 'Updates',
  save: 'Saves',
  persist: 'Persists',
  create: 'Creates',
  build: 'Builds',
  make: 'Creates',
  delete: 'Deletes',
  remove: 'Removes',
  clear: 'Clears',
  add: 'Adds',
  insert: 'Inserts',
  append: 'Appends',
  validate: 'Validates',
  verify: 'Verifies',
  check: 'Checks',
  ensure: 'Ensures',
  is: 'Checks whether',
  has: 'Checks whether',
  can: 'Determines whether',
  should: 'Determines whether',
  calculate: 'Calculates',
  compute: 'Computes',
  process: 'Processes',
  handle: 'Handles',
  convert: 'Converts',
  transform: 'Transforms',
  map: 'Maps',
  parse: 'Parses',
  format: 'Formats',
  serialize: 'Serializes',
  deserialize: 'Deserializes',
  send: 'Sends',
  publish: 'Publishes',
  notify: 'Notifies',
  register: 'Registers',
  unregister: 'Unregisters',
  initialize: 'Initializes',
  init: 'Initializes',
  configure: 'Configures',
  reset: 'Resets',
  start: 'Starts',
  stop: 'Stops',
  close: 'Closes',
  open: 'Opens',
  enable: 'Enables',
  disable: 'Disables',
  generate: 'Generates',
  apply: 'Applies',
  merge: 'Merges',
  sync: 'Synchronizes',
  refresh: 'Refreshes',
  cancel: 'Cancels',
  execute: 'Executes',
  run: 'Runs',
  schedule: 'Schedules',
  export: 'Exports',
  import: 'Imports',
  upload: 'Uploads',
  download: 'Downloads',
  copy: 'Copies',
  move: 'Moves',
  rename: 'Renames',
  filter: 'Filters',
  sort: 'Sorts',
  count: 'Counts',
  sum: 'Sums'
};

/** Joins identifier words into a readable noun phrase, e.g. ["user", "email", "address"] -> "user email address". */
function wordsToPhrase(words: string[]): string {
  return words.join(' ');
}

/** Maps a Java type name to a short human-friendly description fragment used in @return / @param prose. */
function describeType(type: string): string {
  const cleaned = type.replace(/<.*>/, '').trim();
  const generic = /<(.+)>/.exec(type)?.[1];

  const collectionMap: Record<string, string> = {
    List: 'list',
    ArrayList: 'list',
    LinkedList: 'list',
    Set: 'set',
    HashSet: 'set',
    TreeSet: 'set',
    Map: 'map',
    HashMap: 'map',
    TreeMap: 'map',
    Collection: 'collection',
    Optional: 'optional value',
    Stream: 'stream'
  };

  if (cleaned in collectionMap) {
    const base = collectionMap[cleaned];
    if (generic && cleaned !== 'Optional') {
      const innerTypes = generic.split(',').map((g) => simpleTypeName(g.trim()));
      if (cleaned === 'Map') {
        return `${base} of ${innerTypes[0]} to ${innerTypes[1] ?? 'value'}`;
      }
      return `${base} of ${pluralize(innerTypes[0])}`;
    }
    if (cleaned === 'Optional' && generic) {
      return `optional ${simpleTypeName(generic)}`;
    }
    return base;
  }

  switch (cleaned) {
    case 'void':
      return 'nothing';
    case 'boolean':
    case 'Boolean':
      return 'boolean result';
    case 'String':
      return 'string';
    case 'int':
    case 'Integer':
    case 'long':
    case 'Long':
    case 'short':
    case 'Short':
      return 'numeric value';
    case 'double':
    case 'float':
    case 'Double':
    case 'Float':
    case 'BigDecimal':
      return 'numeric value';
    case 'ResponseEntity':
      return generic ? `HTTP response containing the ${simpleTypeName(generic)}` : 'HTTP response';
    default:
      return `${simpleTypeName(cleaned)} instance`;
  }
}

function simpleTypeName(type: string): string {
  const noGenerics = type.replace(/<.*>/, '');
  const noArray = noGenerics.replace(/\[\]/g, '');
  const words = splitIdentifierWords(noArray);
  return words.length > 0 ? wordsToPhrase(words) : noArray.toLowerCase();
}

function pluralize(noun: string): string {
  if (/[sxz]$|[cs]h$/.test(noun)) return `${noun}es`;
  if (/[^aeiou]y$/.test(noun)) return `${noun.slice(0, -1)}ies`;
  return `${noun}s`;
}

/**
 * Builds the one-sentence summary for a method by matching its name against
 * a known verb-prefix table, falling back to a generic-but-still-specific
 * "Performs the X operation" pattern when no prefix matches.
 */
export function generateMethodSummary(method: JavaMethod): string {
  if (method.isConstructor) {
    return generateConstructorSummary(method);
  }

  const words = splitIdentifierWords(method.name);
  if (words.length === 0) {
    return 'Performs an operation.';
  }

  const [firstWord, ...rest] = words;
  const restPhrase = wordsToPhrase(rest);

  if (firstWord in COMMON_VERB_PREFIXES) {
    const verbPhrase = COMMON_VERB_PREFIXES[firstWord];
    if (firstWord === 'is' || firstWord === 'has' || firstWord === 'can' || firstWord === 'should') {
      return ensureTerminalPunctuation(`${verbPhrase} ${restPhrase || 'the condition holds'}`);
    }
    if (rest.length === 0) {
      return ensureTerminalPunctuation(`${verbPhrase} the ${method.returnType ? describeType(method.returnType) : 'result'}`);
    }
    return ensureTerminalPunctuation(`${verbPhrase} the ${restPhrase}`);
  }

  return ensureTerminalPunctuation(`Performs the ${wordsToPhrase(words)} operation`);
}

function generateConstructorSummary(method: JavaMethod): string {
  if (method.parameters.length === 0) {
    return `Constructs a new, default-initialized instance of {@code ${method.name}}.`;
  }
  const paramPhrase = method.parameters.map((p) => simpleTypeName(p.type)).join(' and ');
  return `Constructs a new {@code ${method.name}} using the supplied ${paramPhrase}.`;
}

/** Builds a description for a single @param tag based on parameter name/type and any Spring binding annotations. */
export function generateParamDescription(param: JavaParameter): string {
  const annotationNames = param.annotations.map((a) => a.name);

  if (annotationNames.includes('PathVariable')) {
    return ensureTerminalPunctuation(`the ${wordsToPhrase(splitIdentifierWords(param.name))} path variable`);
  }
  if (annotationNames.includes('RequestParam')) {
    return ensureTerminalPunctuation(`the {@code ${param.name}} query parameter`);
  }
  if (annotationNames.includes('RequestBody')) {
    return ensureTerminalPunctuation(`the request body, deserialized into a {@link ${simpleTypeNameRaw(param.type)}}`);
  }
  if (annotationNames.includes('RequestHeader')) {
    return ensureTerminalPunctuation(`the {@code ${param.name}} HTTP header value`);
  }

  const words = splitIdentifierWords(param.name);
  const phrase = wordsToPhrase(words);
  const typeDesc = describeType(param.type);

  if (param.isVarArgs) {
    return ensureTerminalPunctuation(`one or more ${pluralize(phrase || typeDesc)} to process`);
  }

  return ensureTerminalPunctuation(`the ${phrase || typeDesc}`);
}

function simpleTypeNameRaw(type: string): string {
  return type.replace(/<.*>/, '').replace(/\[\]/g, '');
}

/** Builds the @return tag description from the method's return type and name. */
export function generateReturnDescription(method: JavaMethod): string {
  if (!method.returnType || method.returnType === 'void') {
    return '';
  }

  const annotationNames = method.annotations.map((a) => a.name);
  if (annotationNames.includes('ResponseBody') || method.returnType.startsWith('ResponseEntity')) {
    return ensureTerminalPunctuation(describeType(method.returnType));
  }

  if (method.isGetter) {
    const words = splitIdentifierWords(method.name.replace(/^get/, ''));
    return ensureTerminalPunctuation(`the ${wordsToPhrase(words)}`);
  }

  const firstWord = splitIdentifierWords(method.name)[0];
  if (firstWord === 'is' || firstWord === 'has' || firstWord === 'can' || firstWord === 'should') {
    return ensureTerminalPunctuation(`{@code true} if the condition holds; {@code false} otherwise`);
  }

  return ensureTerminalPunctuation(`the resulting ${describeType(method.returnType)}`);
}

/** Builds a @throws tag description for a declared checked or unchecked exception type. */
export function generateThrowsDescription(exceptionType: string, method: JavaMethod): string {
  const simple = simpleTypeNameRaw(exceptionType);
  // Strip the generic suffix before keyword-matching, otherwise "...Exception"
  // itself spuriously matches the 'io' substring check below for every single
  // exception type (since "except-io-n" contains "io").
  const stripped = simple.replace(/(Exception|Error|Throwable)$/, '');
  const lowerSimple = stripped.toLowerCase();

  if (lowerSimple.includes('notfound')) {
    return ensureTerminalPunctuation(`if the requested resource cannot be found`);
  }
  if (lowerSimple.includes('validation') || lowerSimple.includes('illegalargument') || lowerSimple.includes('badrequest')) {
    return ensureTerminalPunctuation(`if the supplied arguments are invalid`);
  }
  if (lowerSimple.includes('access') || lowerSimple.includes('forbidden') || lowerSimple.includes('unauthorized') || lowerSimple.includes('security')) {
    return ensureTerminalPunctuation(`if the caller is not authorized to ${splitIdentifierWords(method.name).join(' ')}`);
  }
  if (lowerSimple.includes('io') || lowerSimple.includes('sql') || lowerSimple.includes('timeout') || lowerSimple.includes('connect')) {
    return ensureTerminalPunctuation(`if an underlying I/O or connectivity failure occurs`);
  }
  if (lowerSimple.includes('duplicate') || lowerSimple.includes('conflict') || lowerSimple.includes('alreadyexists')) {
    return ensureTerminalPunctuation(`if a conflicting resource already exists`);
  }
  if (lowerSimple.length === 0 || simple.toLowerCase() === 'runtimeexception') {
    return ensureTerminalPunctuation(`if the operation cannot be completed`);
  }
  return ensureTerminalPunctuation(`if a ${wordsToPhrase(splitIdentifierWords(stripped))} related error occurs`);
}

/** Builds the class/interface/enum/record-level summary sentence based on its kind, name and modifiers. */
export function generateTypeSummary(type: JavaType): string {
  const words = splitIdentifierWords(type.name);
  const phrase = wordsToPhrase(words);

  switch (type.springRole) {
    case 'restController':
      return ensureTerminalPunctuation(`REST controller exposing HTTP endpoints related to ${phrase}`);
    case 'controller':
      return ensureTerminalPunctuation(`MVC controller handling web requests related to ${phrase}`);
    case 'service':
      return ensureTerminalPunctuation(`Service component encapsulating the business logic for ${phrase}`);
    case 'repository':
      return ensureTerminalPunctuation(`Repository providing data access operations for ${phrase}`);
    case 'entity':
      return ensureTerminalPunctuation(`JPA entity representing a persistent ${phrase} record`);
    case 'configuration':
      return ensureTerminalPunctuation(`Spring configuration class defining beans and settings for ${phrase}`);
    case 'springBootApplication':
      return ensureTerminalPunctuation(`Application entry point that bootstraps the Spring context for ${phrase}`);
    case 'component':
      return ensureTerminalPunctuation(`Spring-managed component providing ${phrase} functionality`);
    default:
      break;
  }

  switch (type.kind) {
    case 'interface':
      return ensureTerminalPunctuation(`Defines the contract for ${phrase}`);
    case 'enum':
      return ensureTerminalPunctuation(`Enumerates the possible ${pluralize(phrase)}`);
    case 'record':
      return ensureTerminalPunctuation(`Immutable data carrier representing a ${phrase}`);
    case 'annotation':
      return ensureTerminalPunctuation(`Marks a target as related to ${phrase}`);
    default:
      if (type.modifiers.includes('abstract')) {
        return ensureTerminalPunctuation(`Base class providing shared behavior for ${phrase} implementations`);
      }
      return ensureTerminalPunctuation(`Represents a ${phrase}`);
  }
}

/** Builds the field-level summary, distinguishing constants, Spring-injected dependencies, and plain state. */
export function generateFieldSummary(field: JavaField): string {
  const words = splitIdentifierWords(field.name);
  const phrase = wordsToPhrase(words);
  const annotationNames = field.annotations.map((a) => a.name);

  if (field.isConstant) {
    return ensureTerminalPunctuation(`The ${phrase}`);
  }
  if (annotationNames.includes('Autowired') || annotationNames.includes('Inject') || annotationNames.includes('Resource')) {
    return ensureTerminalPunctuation(`Injected ${simpleTypeNameRaw(field.type).toLowerCase()} used to ${phrase ? `access ${phrase}` : 'delegate operations'}`);
  }
  if (annotationNames.includes('Value')) {
    return ensureTerminalPunctuation(`Configuration value for ${phrase}, bound from application properties`);
  }
  if (annotationNames.includes('Id')) {
    return ensureTerminalPunctuation(`Primary key identifying this entity`);
  }
  if (annotationNames.includes('Column')) {
    return ensureTerminalPunctuation(`The ${phrase} column value`);
  }

  return ensureTerminalPunctuation(`The ${phrase}`);
}

/** Generates a {@code @deprecated} explanation sentence when none is supplied, used only as a placeholder prompting the author to fill in details. */
export function generateDeprecationPlaceholder(): string {
  return 'No longer supported; see the replacement API referenced below. TODO: document the migration path.';
}

/** Capitalizes and finalizes any heuristic sentence so it reads as proper English prose. */
export function finalizeSentence(sentence: string): string {
  return ensureTerminalPunctuation(capitalizeFirst(sentence));
}
