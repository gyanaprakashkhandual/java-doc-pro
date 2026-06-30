/**
 * Spring Boot annotation-aware documentation enrichment.
 *
 * This is the feature that goes beyond what generic JavaDoc tooling (and
 * Eclipse's built-in JavaDoc generator) offers: it reads Spring MVC,
 * Spring Data, and Jakarta Persistence annotations already present on the
 * code and turns them into accurate, structured documentation — HTTP
 * method + path, request/response media types, inferred status codes,
 * persistence column mapping — instead of generic boilerplate.
 *
 * None of this requires network access; everything here is derived
 * deterministically from annotation arguments already captured by the
 * parser.
 */

import { JavaAnnotation, JavaMethod, JavaParameter, JavaType } from '../models/javaAst';
import { FormattedTagInput } from './javadocFormatter';
import { JavaDocProConfigSnapshot } from '../config/configuration';

const HTTP_METHOD_ANNOTATIONS: Record<string, string> = {
  GetMapping: 'GET',
  PostMapping: 'POST',
  PutMapping: 'PUT',
  PatchMapping: 'PATCH',
  DeleteMapping: 'DELETE'
};

/** Extracts the effective HTTP path from a mapping annotation, handling `value`, `path`, and bare-string forms. */
function extractPath(annotation: JavaAnnotation): string | null {
  return annotation.arguments['path'] ?? annotation.arguments['value'] ?? null;
}

/** Finds the first mapping-style annotation (RequestMapping or one of the HTTP-verb-specific shortcuts) on a method. */
function findMappingAnnotation(method: JavaMethod): { annotation: JavaAnnotation; httpMethod: string } | null {
  for (const annotation of method.annotations) {
    if (annotation.name in HTTP_METHOD_ANNOTATIONS) {
      return { annotation, httpMethod: HTTP_METHOD_ANNOTATIONS[annotation.name] };
    }
    if (annotation.name === 'RequestMapping') {
      const methodArg = annotation.arguments['method'] ?? 'GET';
      const verb = methodArg.replace('RequestMethod.', '').toUpperCase();
      return { annotation, httpMethod: verb };
    }
  }
  return null;
}

/**
 * Builds extra tags for a REST/MVC controller method: an `@apiNote` summarizing
 * the HTTP verb + path + media types, and inferred status-code documentation
 * when `spring.documentHttpStatusCodes` is enabled.
 */
export function buildSpringAwareMethodTags(method: JavaMethod, config: JavaDocProConfigSnapshot): FormattedTagInput[] {
  const tags: FormattedTagInput[] = [];
  const mapping = findMappingAnnotation(method);

  if (mapping && config.springGenerateApiNoteTags) {
    const path = extractPath(mapping.annotation) ?? '/';
    const consumes = mapping.annotation.arguments['consumes'];
    const produces = mapping.annotation.arguments['produces'];

    let apiNote = `${mapping.httpMethod} ${path}`;
    if (consumes) apiNote += ` — consumes {@code ${consumes}}`;
    if (produces) apiNote += ` — produces {@code ${produces}}`;

    tags.push({ tagName: 'apiNote', name: null, description: apiNote });
  }

  if (mapping && config.springDocumentHttpStatusCodes) {
    tags.push(...inferStatusCodeDocs(method, mapping.httpMethod));
  }

  const validatedBodyParam = method.parameters.find((p) => p.annotations.some((a) => a.name === 'Valid' || a.name === 'Validated'));
  if (validatedBodyParam) {
    tags.push({
      tagName: 'implNote',
      name: null,
      description: `Bean validation constraints on {@code ${validatedBodyParam.name}} are enforced before this method body executes; a constraint violation short-circuits with HTTP 400.`
    });
  }

  if (method.annotations.some((a) => a.name === 'Transactional')) {
    const txAnnotation = method.annotations.find((a) => a.name === 'Transactional')!;
    const readOnly = txAnnotation.arguments['readOnly'] === 'true';
    tags.push({
      tagName: 'implNote',
      name: null,
      description: readOnly
        ? 'Executes within a read-only transaction; no changes made here are persisted.'
        : 'Executes within a database transaction; an uncaught runtime exception triggers a full rollback.'
    });
  }

  if (method.annotations.some((a) => a.name === 'Async')) {
    tags.push({
      tagName: 'implNote',
      name: null,
      description: 'Runs asynchronously on a separate thread pool; callers should not assume synchronous completion.'
    });
  }

  if (method.annotations.some((a) => a.name === 'Cacheable')) {
    const cacheAnnotation = method.annotations.find((a) => a.name === 'Cacheable')!;
    const cacheName = cacheAnnotation.arguments['value'] ?? cacheAnnotation.arguments['cacheNames'] ?? 'the configured cache';
    tags.push({
      tagName: 'implNote',
      name: null,
      description: `Result is cached under {@code ${cacheName}}; subsequent calls with the same key return the cached value without re-executing this method.`
    });
  }

  if (method.annotations.some((a) => a.name === 'Scheduled')) {
    tags.push({
      tagName: 'implNote',
      name: null,
      description: "Invoked automatically by Spring's task scheduler rather than called directly by application code."
    });
  }

  if (method.annotations.some((a) => a.name === 'EventListener')) {
    tags.push({
      tagName: 'implNote',
      name: null,
      description: 'Invoked automatically when a matching application event is published; not intended for direct invocation.'
    });
  }

  return tags;
}

/**
 * Infers likely HTTP response status codes from the method's return type,
 * thrown exceptions, and common Spring exception-naming conventions, and
 * renders them as a single readable apiNote describing the response
 * contract — something neither plain javadoc nor Eclipse's generator does.
 */
function inferStatusCodeDocs(method: JavaMethod, httpMethod: string): FormattedTagInput[] {
  const codes: string[] = [];

  if (method.returnType?.startsWith('ResponseEntity')) {
    codes.push(httpMethod === 'POST' ? '201 Created' : '200 OK');
  } else {
    codes.push('200 OK');
  }

  for (const ex of method.thrownExceptions) {
    const lower = ex.toLowerCase();
    if (lower.includes('notfound')) codes.push('404 Not Found');
    else if (lower.includes('badrequest') || lower.includes('illegalargument') || lower.includes('validation')) codes.push('400 Bad Request');
    else if (lower.includes('unauthorized')) codes.push('401 Unauthorized');
    else if (lower.includes('forbidden') || lower.includes('access')) codes.push('403 Forbidden');
    else if (lower.includes('conflict') || lower.includes('duplicate') || lower.includes('alreadyexists')) codes.push('409 Conflict');
  }

  const unique = Array.from(new Set(codes));
  if (unique.length <= 1) return [];

  return [
    {
      tagName: 'apiNote',
      name: null,
      description: `Possible responses: ${unique.join(', ')}.`
    }
  ];
}

/**
 * Builds extra descriptive paragraphs for a class-level JavaDoc when the
 * type carries Spring stereotype annotations — e.g. listing the base
 * request mapping path for a controller, or the backing table for an
 * entity.
 */
export function buildSpringAwareTypeParagraphs(type: JavaType): string[] {
  const paragraphs: string[] = [];

  if (type.springRole === 'restController' || type.springRole === 'controller') {
    const requestMapping = type.annotations.find((a) => a.name === 'RequestMapping');
    if (requestMapping) {
      const basePath = extractPath(requestMapping) ?? '/';
      paragraphs.push(`All endpoints in this controller are rooted at {@code ${basePath}}.`);
    }
  }

  if (type.springRole === 'entity') {
    const tableAnnotation = type.annotations.find((a) => a.name === 'Table');
    if (tableAnnotation?.arguments['name']) {
      paragraphs.push(`Maps to the {@code ${tableAnnotation.arguments['name']}} database table.`);
    }
    const idField = type.fields.find((f) => f.annotations.some((a) => a.name === 'Id'));
    if (idField) {
      paragraphs.push(`Identified by the {@code ${idField.name}} primary key field.`);
    }
  }

  if (type.springRole === 'repository') {
    const extendsJpa = type.extendsTypes.find((e) => /Repository</.test(e) || /CrudRepository</.test(e) || /JpaRepository</.test(e));
    if (extendsJpa) {
      const generics = /<(.+)>/.exec(extendsJpa)?.[1];
      if (generics) {
        const [entityType] = generics.split(',').map((s) => s.trim());
        paragraphs.push(`Provides standard CRUD and pagination operations for {@link ${entityType}} via Spring Data JPA.`);
      }
    }
  }

  if (type.springRole === 'configuration') {
    const beanMethods = type.methods.filter((m) => m.annotations.some((a) => a.name === 'Bean'));
    if (beanMethods.length > 0) {
      const beanNames = beanMethods.map((m) => `{@code ${m.name}}`).join(', ');
      paragraphs.push(`Declares the following Spring beans: ${beanNames}.`);
    }
  }

  if (type.springRole === 'springBootApplication') {
    paragraphs.push("Run this class's {@code main} method to start the embedded application server and bootstrap the Spring application context.");
  }

  return paragraphs;
}

/** Determines whether a parameter is bound from the HTTP request (vs. a plain Java argument), used by lint rules and hover content. */
export function isSpringRequestBoundParameter(param: JavaParameter): boolean {
  return param.annotations.some((a) => ['PathVariable', 'RequestParam', 'RequestBody', 'RequestHeader', 'CookieValue', 'ModelAttribute'].includes(a.name));
}
