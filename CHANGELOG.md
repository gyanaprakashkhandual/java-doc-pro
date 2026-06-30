# Changelog

All notable changes to JavaDoc Pro are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [1.0.0] - 2026-06-30

### Added

- Initial release.
- Dependency-free heuristic Java parser (tokenizer + structural parser) supporting classes, interfaces, enums, records, annotations, generics, nested types, and Java text blocks.
- Four generation modes: `template`, `heuristic`, `ai`, `hybrid`, with automatic fallback to heuristic output if AI generation fails.
- Spring Boot annotation awareness: HTTP method/path/status-code documentation for controllers, JPA entity cross-references for repositories, behavioral notes for `@Transactional`, `@Async`, `@Cacheable`, `@Scheduled`, and `@EventListener`.
- 16 built-in lint rules with independently configurable severities and quick fixes via the editor lightbulb.
- Broken `{@link}`/`@see` reference detection across the whole workspace via a cross-file symbol index.
- Four activity bar views: Coverage Explorer, Lint Diagnostics, Missing Documentation, Spring Boot Components.
- Live status bar coverage indicator.
- Inlay hints marking undocumented or outdated members directly in the editor.
- AI suggestion review flow (CodeLens-based Accept/Reject) gated by `javadocPro.ai.requireReviewBeforeInsert`.
- Settings Panel webview for managing AI provider API keys via VS Code Secret Storage.
- Commands for package-info/module-info generation, changelog-from-git-diff, Maven Javadoc site generation, class relationship diagram rendering, Confluence export, and a headless CI quality gate.
- Project-level `.javadocpro.json` configuration override file with JSON Schema validation.
- Interactive Getting Started walkthrough.
