/**
 * Pure unit tests for the heuristic Java parser — no VS Code APIs involved,
 * so these run directly under Mocha + ts-node (`npm run test:unit`) without
 * needing the extension host. Covers the parser surface most other modules
 * depend on: type/method/field extraction, javadoc attachment, annotation
 * argument parsing, and Spring stereotype detection.
 */
import * as assert from 'assert';
import { parseJavaSource } from '../../src/parsers/heuristicJavaParser';

suite('heuristicJavaParser', () => {
  test('parses a simple class with package and import', () => {
    const source = `
package com.example.app;

import java.util.List;

/**
 * A simple greeter.
 */
public class Greeter {
}
`;
    const unit = parseJavaSource('Greeter.java', source);
    assert.strictEqual(unit.packageName, 'com.example.app');
    assert.strictEqual(unit.imports.length, 1);
    assert.strictEqual(unit.imports[0].qualifiedName, 'java.util.List');
    assert.strictEqual(unit.types.length, 1);
    assert.strictEqual(unit.types[0].name, 'Greeter');
    assert.ok(unit.types[0].javadoc);
    assert.strictEqual(unit.types[0].javadoc?.summary, 'A simple greeter.');
  });

  test('parses methods with parameters, return type, and throws clause', () => {
    const source = `
public class Calculator {
    /**
     * Divides two numbers.
     * @param a the dividend
     * @param b the divisor
     * @return the quotient
     * @throws ArithmeticException if b is zero
     */
    public double divide(double a, double b) throws ArithmeticException {
        return a / b;
    }
}
`;
    const unit = parseJavaSource('Calculator.java', source);
    const method = unit.types[0].methods.find((m) => m.name === 'divide');
    assert.ok(method);
    assert.strictEqual(method?.parameters.length, 2);
    assert.strictEqual(method?.parameters[0].name, 'a');
    assert.strictEqual(method?.returnType, 'double');
    assert.deepStrictEqual(method?.thrownExceptions, ['ArithmeticException']);
    assert.strictEqual(method?.javadoc?.tags.filter((t) => t.tagName === 'param').length, 2);
    assert.strictEqual(method?.javadoc?.tags.find((t) => t.tagName === 'return')?.description, 'the quotient');
  });

  test('parses fields including constants and visibility', () => {
    const source = `
public class Config {
    public static final int MAX_RETRIES = 3;
    private String name;
}
`;
    const unit = parseJavaSource('Config.java', source);
    const fields = unit.types[0].fields;
    assert.strictEqual(fields.length, 2);
    const maxRetries = fields.find((f) => f.name === 'MAX_RETRIES');
    assert.ok(maxRetries?.isConstant);
    assert.strictEqual(maxRetries?.visibility, 'public');
    const name = fields.find((f) => f.name === 'name');
    assert.strictEqual(name?.visibility, 'private');
    assert.strictEqual(name?.isConstant, false);
  });

  test('parses annotation arguments for Spring mapping annotations', () => {
    const source = `
@RestController
@RequestMapping("/api/users")
public class UserController {
    @GetMapping(value = "/{id}", produces = "application/json")
    public String getUser() {
        return "ok";
    }
}
`;
    const unit = parseJavaSource('UserController.java', source);
    const type = unit.types[0];
    assert.strictEqual(type.springRole, 'restController');

    const method = type.methods[0];
    const getMapping = method.annotations.find((a) => a.name === 'GetMapping');
    assert.ok(getMapping);
    assert.strictEqual(getMapping?.arguments['value'], '/{id}');
    assert.strictEqual(getMapping?.arguments['produces'], 'application/json');
  });

  test('detects Spring stereotypes for service, repository, entity, and configuration', () => {
    const cases: { annotation: string; expectedRole: string }[] = [
      { annotation: '@Service', expectedRole: 'service' },
      { annotation: '@Repository', expectedRole: 'repository' },
      { annotation: '@Entity', expectedRole: 'entity' },
      { annotation: '@Configuration', expectedRole: 'configuration' }
    ];

    for (const { annotation, expectedRole } of cases) {
      const source = `${annotation}\npublic class Sample {}\n`;
      const unit = parseJavaSource('Sample.java', source);
      assert.strictEqual(unit.types[0].springRole, expectedRole, `expected ${annotation} to map to ${expectedRole}`);
    }
  });

  test('never throws on malformed input and reports a usable fallback unit', () => {
    const malformed = 'public class { this is not valid java @@@ ((( ';
    assert.doesNotThrow(() => {
      const unit = parseJavaSource('Broken.java', malformed);
      assert.strictEqual(unit.usedFallbackParser, true);
    });
  });

  test('parses nested types and records component lists', () => {
    const source = `
public class Outer {
    public record Point(int x, int y) {}

    class Inner {
    }
}
`;
    const unit = parseJavaSource('Outer.java', source);
    const outer = unit.types[0];
    assert.strictEqual(outer.nestedTypes.length, 2);
    const record = outer.nestedTypes.find((t) => t.name === 'Point');
    assert.strictEqual(record?.kind, 'record');
    assert.strictEqual(record?.recordComponents.length, 2);
  });

  test('parses {@inheritDoc} as an inherit-doc-only comment', () => {
    const source = `
public class Base {
    /**
     * {@inheritDoc}
     */
    @Override
    public String toString() {
        return "base";
    }
}
`;
    const unit = parseJavaSource('Base.java', source);
    const method = unit.types[0].methods[0];
    assert.strictEqual(method.javadoc?.isInheritDocOnly, true);
    assert.strictEqual(method.isOverride, true);
  });

  test('parses void return type and does not misidentify a void method as a constructor', () => {
    const source = `
public class Service {
    public void deleteUser(Long id) throws RuntimeException {
    }
}
`;
    const unit = parseJavaSource('Service.java', source);
    const method = unit.types[0].methods[0];
    assert.strictEqual(method.name, 'deleteUser');
    assert.strictEqual(method.returnType, 'void');
    assert.strictEqual(method.isConstructor, false);
    assert.strictEqual(method.visibility, 'public');
    assert.deepStrictEqual(method.modifiers, ['public']);
    assert.strictEqual(method.parameters.length, 1);
  });

  test('parses parameters with leading Spring annotations without swallowing the type and name', () => {
    const source = `
@RestController
public class UserController {
    @GetMapping("/{id}")
    public String getUser(@PathVariable Long id) {
        return "ok";
    }

    @PostMapping
    public String createUser(@RequestBody CreateUserRequest request) {
        return "ok";
    }
}
`;
    const unit = parseJavaSource('UserController.java', source);
    const getUser = unit.types[0].methods.find((m) => m.name === 'getUser');
    assert.strictEqual(getUser?.parameters.length, 1);
    assert.strictEqual(getUser?.parameters[0].name, 'id');
    assert.strictEqual(getUser?.parameters[0].type, 'Long');
    assert.strictEqual(getUser?.parameters[0].annotations[0]?.name, 'PathVariable');

    const createUser = unit.types[0].methods.find((m) => m.name === 'createUser');
    assert.strictEqual(createUser?.parameters.length, 1);
    assert.strictEqual(createUser?.parameters[0].name, 'request');
    assert.strictEqual(createUser?.parameters[0].type, 'CreateUserRequest');
    assert.strictEqual(createUser?.parameters[0].annotations[0]?.name, 'RequestBody');
  });
});
