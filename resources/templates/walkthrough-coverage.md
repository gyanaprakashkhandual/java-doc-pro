# Review Coverage

Open the **JavaDoc Pro** icon in the activity bar to see four live views:

- **Coverage Explorer** — documentation percentage per file, drilling down to individual members.
- **Lint Diagnostics** — rule violations (missing tags, stale `@param`s, broken `{@link}`s) grouped by file.
- **Missing Documentation** — a flat checklist of every undocumented public member, click-to-generate.
- **Spring Boot Components** — every detected controller, service, repository, entity, and configuration class in one architectural map.

The status bar also shows a live coverage percentage — click it to open the full HTML report.

> Coverage thresholds are configurable via `javadocPro.validation.minimumCoverageThreshold` and feed directly into the CI quality gate.
