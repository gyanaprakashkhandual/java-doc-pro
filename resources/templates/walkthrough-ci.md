# Wire Up CI

The **Run Quality Gate** command (`javadocPro.runQualityGate`) computes workspace-wide coverage and lint error counts, then reports a single pass/fail verdict — and writes a machine-readable `.javadocpro-quality-gate.json` to your workspace root:

```json
{
  "coveragePercentage": 87.4,
  "coverageThreshold": 80,
  "coveragePassed": true,
  "lintErrorCount": 0,
  "overallPassed": true
}
```

Invoke it headlessly from a pipeline step using the VS Code CLI, or parse the JSON file directly in your build script to gate merges on documentation quality the same way you'd gate on test coverage.

> Set `javadocPro.maven.failOnWarning` to `true` to also fail the gate on lint warnings, not just errors.
