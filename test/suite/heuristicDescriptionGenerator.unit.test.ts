/**
 * Unit tests for the heuristic (zero-AI, zero-network) description generator.
 * These run standalone via Mocha + ts-node since heuristicDescriptionGenerator.ts
 * and its textUtils.ts dependency are kept free of any `vscode` import.
 */
import * as assert from 'assert';
import {
  generateMethodSummary,
  generateParamDescription,
  generateThrowsDescription,
  generateTypeSummary,
  generateFieldSummary
} from '../../src/generators/heuristicDescriptionGenerator';
import type { JavaField, JavaMethod, JavaParameter, JavaType, SourceRange } from '../../src/models/javaAst';

const DUMMY_RANGE: SourceRange = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

function makeMethod(overrides: Partial<JavaMethod>): JavaMethod {
  return {
    name: 'doStuff',
    returnType: null,
    isConstructor: false,
    visibility: 'public',
    modifiers: [],
    parameters: [],
    thrownExceptions: [],
    typeParameters: [],
    annotations: [],
    javadoc: null,
    range: DUMMY_RANGE,
    signatureRange: DUMMY_RANGE,
    bodyRange: null,
    isOverride: false,
    isGetter: false,
    isSetter: false,
    signatureHash: 'x',
    ...overrides
  };
}

function makeParam(overrides: Partial<JavaParameter>): JavaParameter {
  return { name: 'value', type: 'String', annotations: [], isFinal: false, isVarArgs: false, ...overrides };
}

function makeType(overrides: Partial<JavaType>): JavaType {
  return {
    kind: 'class',
    name: 'Thing',
    visibility: 'public',
    modifiers: [],
    extendsTypes: [],
    implementsTypes: [],
    typeParameters: [],
    annotations: [],
    javadoc: null,
    methods: [],
    fields: [],
    enumConstants: [],
    nestedTypes: [],
    range: DUMMY_RANGE,
    springRole: 'none',
    recordComponents: [],
    ...overrides
  };
}

function makeField(overrides: Partial<JavaField>): JavaField {
  return {
    name: 'value',
    type: 'String',
    visibility: 'private',
    modifiers: [],
    annotations: [],
    javadoc: null,
    range: DUMMY_RANGE,
    isConstant: false,
    ...overrides
  };
}

suite('heuristicDescriptionGenerator', () => {
  suite('generateMethodSummary', () => {
    test('uses the verb-prefix table for a recognized prefix with trailing words', () => {
      const result = generateMethodSummary(makeMethod({ name: 'findUserByEmailAddress' }));
      assert.strictEqual(result, 'Finds the user by email address.');
    });

    test('uses the boolean-question phrasing for is/has/can/should prefixes', () => {
      assert.strictEqual(generateMethodSummary(makeMethod({ name: 'isValid' })), 'Checks whether valid.');
      assert.strictEqual(generateMethodSummary(makeMethod({ name: 'hasPermission' })), 'Checks whether permission.');
    });

    test('falls back to a generic phrasing for unrecognized verb prefixes', () => {
      const result = generateMethodSummary(makeMethod({ name: 'reconcileLedger' }));
      assert.strictEqual(result, 'Performs the reconcile ledger operation.');
    });

    test('produces a constructor-specific summary for constructors with parameters', () => {
      const ctor = makeMethod({
        name: 'UserAccount',
        isConstructor: true,
        parameters: [makeParam({ name: 'id', type: 'Long' }), makeParam({ name: 'email', type: 'String' })]
      });
      const result = generateMethodSummary(ctor);
      assert.ok(result.includes('UserAccount'));
      assert.ok(result.includes('long'));
      assert.ok(result.includes('string'));
    });
  });

  suite('generateParamDescription', () => {
    test('describes a plain parameter from its identifier words', () => {
      assert.strictEqual(generateParamDescription(makeParam({ name: 'userId' })), 'the user id.');
    });

    test('describes a Spring @PathVariable parameter distinctly', () => {
      const param = makeParam({
        name: 'id',
        annotations: [{ name: 'PathVariable', argumentsText: null, arguments: {}, range: DUMMY_RANGE }]
      });
      assert.strictEqual(generateParamDescription(param), 'the id path variable.');
    });

    test('describes a Spring @RequestBody parameter with a {@link} reference', () => {
      const param = makeParam({
        name: 'payload',
        type: 'CreateOrderRequest',
        annotations: [{ name: 'RequestBody', argumentsText: null, arguments: {}, range: DUMMY_RANGE }]
      });
      const result = generateParamDescription(param);
      assert.ok(result.includes('{@link CreateOrderRequest}'));
    });
  });

  suite('generateThrowsDescription', () => {
    test('recognizes not-found style exception names', () => {
      const result = generateThrowsDescription('UserNotFoundException', makeMethod({}));
      assert.strictEqual(result, 'if the requested resource cannot be found.');
    });

    test('recognizes validation/illegal-argument style exception names', () => {
      const result = generateThrowsDescription('IllegalArgumentException', makeMethod({}));
      assert.strictEqual(result, 'if the supplied arguments are invalid.');
    });

    test('falls back to a generic phrasing derived from the exception name', () => {
      const result = generateThrowsDescription('StaleInventorySnapshotException', makeMethod({}));
      assert.ok(result.startsWith('if a'));
      assert.ok(result.includes('stale inventory snapshot'));
    });
  });

  suite('generateTypeSummary', () => {
    test('produces Spring-role-aware summaries for REST controllers', () => {
      const result = generateTypeSummary(makeType({ name: 'UserController', springRole: 'restController' }));
      assert.strictEqual(result, 'REST controller exposing HTTP endpoints related to user controller.');
    });

    test('produces Spring-role-aware summaries for services', () => {
      const result = generateTypeSummary(makeType({ name: 'OrderService', springRole: 'service' }));
      assert.strictEqual(result, 'Service component encapsulating the business logic for order service.');
    });

    test('falls back to kind-based summaries for plain interfaces', () => {
      const result = generateTypeSummary(makeType({ name: 'Payable', kind: 'interface' }));
      assert.strictEqual(result, 'Defines the contract for payable.');
    });

    test('falls back to kind-based summaries for abstract classes', () => {
      const result = generateTypeSummary(makeType({ name: 'BaseHandler', modifiers: ['abstract'] }));
      assert.strictEqual(result, 'Base class providing shared behavior for base handler implementations.');
    });
  });

  suite('generateFieldSummary', () => {
    test('describes constant fields distinctly', () => {
      const result = generateFieldSummary(makeField({ name: 'maxRetries', isConstant: true }));
      assert.strictEqual(result, 'The max retries.');
    });

    test('describes @Id fields as the primary key', () => {
      const field = makeField({
        name: 'id',
        annotations: [{ name: 'Id', argumentsText: null, arguments: {}, range: DUMMY_RANGE }]
      });
      assert.strictEqual(generateFieldSummary(field), 'Primary key identifying this entity.');
    });
  });
});
