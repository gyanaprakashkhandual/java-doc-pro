# Scan Your Workspace

JavaDoc Pro automatically detects your project structure the first time it runs:

- Reads `pom.xml` (or `build.gradle` / `build.gradle.kts`) to find your Java version, group/artifact IDs, and whether you're on Spring Boot.
- Walks every `.java` file under your source roots, skipping `target/`, `build/`, and `generated/` by default.
- Classifies each class by Spring stereotype (`@RestController`, `@Service`, `@Repository`, `@Entity`, `@Configuration`, etc.) so generated docs can be annotation-aware.

Run **JavaDoc Pro: Generate JavaDoc for Workspace** to document everything in one pass, or start smaller with **Generate JavaDoc for Current File**.

> All workspace-wide generation happens as a single undoable edit — `Ctrl+Z` / `Cmd+Z` reverts the whole batch.
