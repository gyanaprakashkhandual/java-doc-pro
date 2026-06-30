# Configure Lint Rules

JavaDoc Pro ships 16 built-in lint rules — missing class/method docs, mismatched `@param` names or order, empty descriptions, unescaped HTML, broken `{@link}` references, and more.

Every rule's severity is independently configurable under `javadocPro.validation.rules`, accepting `"error"`, `"warning"`, `"info"`, `"hint"`, or `"off"`. For example:

```json
"javadocPro.validation.rules": {
  "missing-class-doc": "error",
  "since-tag-missing-on-public-api": "off"
}
```

Open the Settings Panel to manage AI provider keys, or edit `settings.json` directly for fine-grained rule tuning.

> Quick fixes are available via the lightbulb (💡) on most rule violations, and **Fix All Lint Issues in File** resolves every fixable issue in one edit.
