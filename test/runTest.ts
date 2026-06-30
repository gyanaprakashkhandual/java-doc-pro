/**
 * Entry point invoked by `npm test` (compiled to out/test/runTest.js). Downloads
 * (or reuses a cached) VS Code instance, launches it with this extension loaded,
 * and points it at the Mocha suite in ./suite/index.ts so tests run against a
 * real extension host rather than mocked APIs.
 */
import * as path from 'path';
import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  try {
    const extensionDevelopmentPath = path.resolve(__dirname, '../../');
    const extensionTestsPath = path.resolve(__dirname, './suite/index');

    await runTests({ extensionDevelopmentPath, extensionTestsPath });
  } catch (error) {
    console.error('Failed to run tests:', error);
    process.exit(1);
  }
}

void main();
