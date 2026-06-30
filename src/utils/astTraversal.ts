/**
 * Small traversal helpers for walking a JavaCompilationUnit's type tree.
 * Most commands need "every type including nested ones" or "every method
 * across every type" — these utilities provide that once so each command
 * doesn't reimplement its own recursive walk.
 */

import { JavaCompilationUnit, JavaField, JavaMethod, JavaType } from '../models/javaAst';

/** Flattens a type and all of its nested types (recursively) into a single array, parents before children. */
export function flattenTypes(types: JavaType[]): JavaType[] {
  const result: JavaType[] = [];
  for (const type of types) {
    result.push(type);
    if (type.nestedTypes.length > 0) {
      result.push(...flattenTypes(type.nestedTypes));
    }
  }
  return result;
}

/** Returns every type declared anywhere in the compilation unit, including nested types. */
export function allTypesIn(unit: JavaCompilationUnit): JavaType[] {
  return flattenTypes(unit.types);
}

/** Returns every method (including constructors) declared anywhere in the compilation unit. */
export function allMethodsIn(unit: JavaCompilationUnit): JavaMethod[] {
  return allTypesIn(unit).flatMap((t) => t.methods);
}

/** Returns every field declared anywhere in the compilation unit. */
export function allFieldsIn(unit: JavaCompilationUnit): JavaField[] {
  return allTypesIn(unit).flatMap((t) => t.fields);
}

export type MemberAtLine =
  | { kind: 'type'; type: JavaType }
  | { kind: 'method'; method: JavaMethod; owner: JavaType }
  | { kind: 'field'; field: JavaField; owner: JavaType };

/** Finds the innermost type/method/field whose range contains the given zero-based line number. Used to resolve "generate for this member" from a cursor position. */
export function findMemberAtLine(unit: JavaCompilationUnit, line: number): MemberAtLine | null {
  for (const type of allTypesIn(unit)) {
    for (const method of type.methods) {
      if (line >= method.range.start.line && line <= method.range.end.line) {
        return { kind: 'method', method, owner: type };
      }
    }
    for (const field of type.fields) {
      if (line >= field.range.start.line && line <= field.range.end.line) {
        return { kind: 'field', field, owner: type };
      }
    }
  }

  let best: JavaType | null = null;
  for (const type of allTypesIn(unit)) {
    if (line >= type.range.start.line && line <= type.range.end.line) {
      if (!best || rangeSize(type) < rangeSize(best)) {
        best = type;
      }
    }
  }
  return best ? { kind: 'type', type: best } : null;
}

function rangeSize(type: JavaType): number {
  return type.range.end.line - type.range.start.line;
}
