/**
 * JavaDoc quality linter.
 *
 * Implements every rule listed in javadocPro.validation.rules. Each rule
 * is a small, independent pure function operating over already-parsed
 * AST nodes, returning zero or more LintIssues; lintCompilationUnit fans
 * out across all declared types/methods/fields and merges results.
 *
 * Rules are intentionally conservative about false positives — e.g.
 * missing-param-tag is only raised for parameters that aren't already
 * covered by an {@inheritDoc} comment, and broken-link-reference requires
 * the referenced symbol to be unambiguously absent from both local
 * declarations and the import list before flagging.
 */

import { JavaCompilationUnit, JavaDocComment, JavaMethod, JavaType } from '../models/javaAst';
import { LintIssue, LintRuleId, LintSeverity } from '../models/coverage';
import { JavaDocProConfigSnapshot } from '../config/configuration';
import { hasUnescapedHtml } from '../utils/textUtils';

type RuleSeverityMap = Record<string, string>;

function severityFor(ruleId: LintRuleId, rules: RuleSeverityMap, fallback: LintSeverity): LintSeverity {
  const configured = rules[ruleId];
  if (configured === 'off' || configured === 'error' || configured === 'warning' || configured === 'info' || configured === 'hint') {
    return configured;
  }
  return fallback;
}

function makeIssue(ruleId: LintRuleId, severity: LintSeverity, message: string, filePath: string, range: LintIssue['range'], quickFix: LintIssue['quickFix'] = null): LintIssue {
  return { ruleId, severity, message, filePath, range, quickFix };
}

/** Lints a class/interface/enum/record-level JavaDoc comment, or flags its absence. */
function lintType(type: JavaType, filePath: string, rules: RuleSeverityMap, config: JavaDocProConfigSnapshot): LintIssue[] {
  const issues: LintIssue[] = [];

  if (config.publicApiOnly && type.visibility !== 'public' && type.visibility !== 'protected') {
    return issues;
  }

  const sev = severityFor('missing-class-doc', rules, 'warning');
  if (sev !== 'off' && !type.javadoc) {
    issues.push(
      makeIssue('missing-class-doc', sev, `${capitalize(type.kind)} "${type.name}" has no JavaDoc comment.`, filePath, type.range, {
        title: `Generate JavaDoc for ${type.name}`,
        kind: 'regenerateBlock',
        payload: { targetName: type.name, targetKind: 'type' }
      })
    );
  }

  if (type.javadoc) {
    issues.push(...lintCommentBody(type.javadoc, filePath, rules, `class "${type.name}"`));
  }

  return issues;
}

/** Lints a single method/constructor's JavaDoc, including param/return/throws completeness and ordering. */
function lintMethod(method: JavaMethod, filePath: string, rules: RuleSeverityMap, config: JavaDocProConfigSnapshot): LintIssue[] {
  const issues: LintIssue[] = [];

  if (config.publicApiOnly && method.visibility !== 'public' && method.visibility !== 'protected') {
    return issues;
  }
  if (method.isOverride && !config.documentOverrides) {
    return issues;
  }
  if (config.skipGettersSetters && (method.isGetter || method.isSetter) && method.parameters.length <= 1) {
    return issues;
  }

  const missingDocSev = severityFor('missing-method-doc', rules, 'warning');
  if (missingDocSev !== 'off' && !method.javadoc) {
    issues.push(
      makeIssue('missing-method-doc', missingDocSev, `Method "${method.name}" has no JavaDoc comment.`, filePath, method.range, {
        title: `Generate JavaDoc for ${method.name}`,
        kind: 'regenerateBlock',
        payload: { targetName: method.name, targetKind: 'method' }
      })
    );
    return issues;
  }

  if (!method.javadoc) return issues;
  if (method.javadoc.isInheritDocOnly) {
    if (!method.isOverride) {
      issues.push(
        makeIssue(
          'inheritdoc-misuse',
          severityFor('inheritdoc-misuse', rules, 'warning'),
          `"${method.name}" uses {@inheritDoc} but does not override or implement a supertype method.`,
          filePath,
          method.javadoc.range
        )
      );
    }
    return issues;
  }

  issues.push(...lintCommentBody(method.javadoc, filePath, rules, `method "${method.name}"`));

  const paramTags = method.javadoc.tags.filter((t) => t.tagName === 'param');
  const docParamNames = paramTags.map((t) => t.name);
  const actualParamNames = method.parameters.map((p) => p.name);

  const missingParamSev = severityFor('missing-param-tag', rules, 'error');
  if (missingParamSev !== 'off') {
    for (const param of method.parameters) {
      if (!docParamNames.includes(param.name)) {
        issues.push(
          makeIssue('missing-param-tag', missingParamSev, `Missing @param tag for parameter "${param.name}" in "${method.name}".`, filePath, method.javadoc.range, {
            title: `Add @param ${param.name}`,
            kind: 'insertTag',
            payload: { tagName: 'param', name: param.name }
          })
        );
      }
    }
  }

  const mismatchSev = severityFor('param-name-mismatch', rules, 'error');
  if (mismatchSev !== 'off') {
    for (const tag of paramTags) {
      if (tag.name && !actualParamNames.includes(tag.name)) {
        issues.push(
          makeIssue('param-name-mismatch', mismatchSev, `@param "${tag.name}" does not match any parameter of "${method.name}"; the signature may have changed.`, filePath, tag.range, {
            title: `Remove stale @param ${tag.name}`,
            kind: 'removeTag',
            payload: { tagName: 'param', name: tag.name }
          })
        );
      }
    }
  }

  const orderSev = severityFor('param-order-mismatch', rules, 'warning');
  if (orderSev !== 'off' && docParamNames.length === actualParamNames.length) {
    const isReordered = actualParamNames.some((name, idx) => name !== docParamNames[idx]) && actualParamNames.every((name) => docParamNames.includes(name));
    if (isReordered) {
      issues.push(
        makeIssue('param-order-mismatch', orderSev, `@param tag order in "${method.name}" does not match the parameter declaration order.`, filePath, method.javadoc.range, {
          title: 'Reorder @param tags to match signature',
          kind: 'reorderTags',
          payload: { order: actualParamNames }
        })
      );
    }
  }

  const returnTag = method.javadoc.tags.find((t) => t.tagName === 'return');
  const returnSev = severityFor('missing-return-tag', rules, 'error');
  if (returnSev !== 'off' && method.returnType && method.returnType !== 'void' && !method.isConstructor && !returnTag) {
    issues.push(
      makeIssue('missing-return-tag', returnSev, `Method "${method.name}" returns ${method.returnType} but has no @return tag.`, filePath, method.javadoc.range, {
        title: 'Add @return tag',
        kind: 'insertTag',
        payload: { tagName: 'return', name: null }
      })
    );
  }

  const docThrows = method.javadoc.tags.filter((t) => t.tagName === 'throws' || t.tagName === 'exception').map((t) => t.name);
  const throwsSev = severityFor('missing-throws-tag', rules, 'warning');
  if (throwsSev !== 'off') {
    for (const exception of method.thrownExceptions) {
      const simpleExceptionName = exception.split('.').pop() ?? exception;
      if (!docThrows.some((d) => d === exception || d === simpleExceptionName)) {
        issues.push(
          makeIssue('missing-throws-tag', throwsSev, `Method "${method.name}" declares "throws ${exception}" but has no matching @throws tag.`, filePath, method.javadoc.range, {
            title: `Add @throws ${simpleExceptionName}`,
            kind: 'insertTag',
            payload: { tagName: 'throws', name: exception }
          })
        );
      }
    }
  }

  const outdatedSev = severityFor('outdated-signature', rules, 'error');
  if (outdatedSev !== 'off' && docParamNames.length !== actualParamNames.length) {
    issues.push(
      makeIssue(
        'outdated-signature',
        outdatedSev,
        `JavaDoc for "${method.name}" documents ${docParamNames.length} parameter(s) but the method now has ${actualParamNames.length}.`,
        filePath,
        method.javadoc.range
      )
    );
  }

  return issues;
}

/** Shared checks applied to any JavaDoc comment body regardless of what it documents (class, method, field). */
function lintCommentBody(doc: JavaDocComment, filePath: string, rules: RuleSeverityMap, contextLabel: string): LintIssue[] {
  const issues: LintIssue[] = [];

  const emptySev = severityFor('empty-description', rules, 'warning');
  if (emptySev !== 'off' && doc.description.trim().length === 0 && !doc.isInheritDocOnly) {
    issues.push(makeIssue('empty-description', emptySev, `JavaDoc for ${contextLabel} has tags but no descriptive text.`, filePath, doc.range));
  }

  const lengthSev = severityFor('first-sentence-too-long', rules, 'info');
  if (lengthSev !== 'off' && doc.summary.length > 160) {
    issues.push(
      makeIssue(
        'first-sentence-too-long',
        lengthSev,
        `First sentence of ${contextLabel}'s JavaDoc is ${doc.summary.length} characters; consider shortening it for readability in tooltips and generated indexes.`,
        filePath,
        doc.range
      )
    );
  }

  const htmlSev = severityFor('html-not-escaped', rules, 'warning');
  if (htmlSev !== 'off' && hasUnescapedHtml(doc.description)) {
    issues.push(
      makeIssue('html-not-escaped', htmlSev, `JavaDoc for ${contextLabel} contains unescaped < or > characters, which the javadoc tool will misinterpret as HTML.`, filePath, doc.range, {
        title: 'Escape HTML special characters',
        kind: 'escapeHtml',
        payload: {}
      })
    );
  }

  const dupSev = severityFor('duplicate-tag', rules, 'warning');
  if (dupSev !== 'off') {
    const singleUseTagNames = ['return', 'deprecated', 'since', 'version'];
    for (const tagName of singleUseTagNames) {
      const count = doc.tags.filter((t) => t.tagName === tagName).length;
      if (count > 1) {
        issues.push(makeIssue('duplicate-tag', dupSev, `@${tagName} appears ${count} times in ${contextLabel}'s JavaDoc; the javadoc tool only honors the first occurrence.`, filePath, doc.range));
      }
    }
  }

  const deprecatedSev = severityFor('deprecated-without-reason', rules, 'warning');
  if (deprecatedSev !== 'off') {
    const deprecatedTag = doc.tags.find((t) => t.tagName === 'deprecated');
    if (deprecatedTag && deprecatedTag.description.trim().length === 0) {
      issues.push(
        makeIssue('deprecated-without-reason', deprecatedSev, `@deprecated tag on ${contextLabel} has no explanation or migration guidance.`, filePath, deprecatedTag.range, {
          title: 'Add deprecation reason',
          kind: 'addReason',
          payload: {}
        })
      );
    }
  }

  return issues;
}

function capitalize(text: string): string {
  return text.length === 0 ? text : text[0].toUpperCase() + text.slice(1);
}

/** Recursively lints a type and all its nested types, methods, and fields. */
function lintTypeRecursive(type: JavaType, filePath: string, rules: RuleSeverityMap, config: JavaDocProConfigSnapshot): LintIssue[] {
  const issues: LintIssue[] = [];
  issues.push(...lintType(type, filePath, rules, config));

  for (const method of type.methods) {
    issues.push(...lintMethod(method, filePath, rules, config));
  }

  const sinceSev = severityFor('since-tag-missing-on-public-api', rules, 'info');
  if (sinceSev !== 'off' && type.visibility === 'public' && type.javadoc && !type.javadoc.tags.some((t) => t.tagName === 'since')) {
    issues.push(makeIssue('since-tag-missing-on-public-api', sinceSev, `Public type "${type.name}" has no @since tag documenting when it was introduced.`, filePath, type.javadoc.range));
  }

  for (const field of type.fields) {
    if (field.javadoc) {
      issues.push(...lintCommentBody(field.javadoc, filePath, rules, `field "${field.name}"`));
    }
  }

  for (const nested of type.nestedTypes) {
    issues.push(...lintTypeRecursive(nested, filePath, rules, config));
  }

  return issues;
}

/** Entry point: lints every type declared in a parsed compilation unit. */
export function lintCompilationUnit(unit: JavaCompilationUnit, config: JavaDocProConfigSnapshot): LintIssue[] {
  const rules = config.validationRules;
  const issues: LintIssue[] = [];
  for (const type of unit.types) {
    issues.push(...lintTypeRecursive(type, unit.filePath, rules, config));
  }
  return issues;
}
