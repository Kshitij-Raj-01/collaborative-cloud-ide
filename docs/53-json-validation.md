# JSON validation and error navigation

Date: 2026-12-05.

## Requirements and use

In a ready .json file, open Commands and choose Validate JSON. The editor reports either valid JSON syntax or the first syntax error with line and column. Go to JSON error moves the caret to that position and reveals it without changing text or adding undo history. Validation itself retains the existing selection and returns focus to the editor.

This is syntax validation only. Duplicate object keys remain allowed; values are not checked against a schema or converted into JavaScript values. Large integer/exponent spelling and string escapes remain untouched. JSONC comments, trailing commas, BOM-prefixed documents and non-JSON literals are rejected. Empty text is invalid. The validator accepts standard JSON whitespace, escaped Unicode and JSON string code-unit semantics, including escaped unpaired surrogates.

Input is bounded to 100 KiB of UTF-8 and nesting to 128 container levels. These are editor validation limits, not claims about the full JSON specification. Offsets and columns use UTF-16 code units, matching native textarea selection; lines/columns are one-based. At an unexpected end of file, the diagnostic points to the end caret.

A diagnostic belongs to the exact file ID and text snapshot that was checked. Typing or receiving a peer edit hides it immediately. The navigation handler independently checks the current model before moving, so an outdated error position cannot navigate newer text. Renaming to a non-JSON extension also hides the diagnostic. Validation and navigation retain existing readiness, access and composition guards.

## Design

```mermaid
flowchart TD
  A[Validate JSON command] --> B[Check .json readiness and composition]
  B --> C[Bound UTF-8 size and recursive depth]
  C --> D[Recursive descent over JSON grammar]
  D --> E{Syntax valid?}
  E -->|Yes| F[Display syntax-valid status]
  E -->|No| G[Display first offset, line and column]
  G --> H[Go to JSON error]
  H --> I{File ID and exact source still current?}
  I -->|Yes| J[Collapse selection and reveal caret]
  I -->|No| K[Do not navigate]
```

## Code walkthrough

1. src/editor/json-validation.ts implements a small recursive-descent syntax validator. Objects require quoted keys, colon separators and comma/closing delimiters; arrays require value sequences. Strings scan escapes and control characters. Numbers use a sticky JSON-number grammar; true/false/null are exact literals. Parsing the complete input rejects valid prefixes followed by invalid text.
2. The validator never constructs objects or converts number values. A local JsonIssue carries the first failure offset. After failure, one prefix scan converts that offset into line/UTF-16 column. Input and nesting checks run before uncontrolled allocation or recursion. Output is a discriminated valid/error result.
3. format-json.ts now calls the same validator rather than JSON.parse. Its existing whitespace-only token formatting and size/selection/undo semantics stay intact. Invalid formatting reports the stable diagnostic line/column and leaves the file unchanged.
4. App.validateActiveJson stores the result together with file ID and exact source. A labelled JSON validation section renders it only while both remain current. A successful result explicitly describes its syntax-only scope. No diagnostics are persisted or sent to peers.
5. App.goToJsonError rechecks the source against model.value plus the usual readiness/composition/access conditions before moving. It uses the existing selection, caret reveal and gutter synchronization helpers. It breaks the current edit group like Go to line but creates no edit/undo item.

## Verification

Model tests cover JSON scalar/container grammar, duplicate/prototype-like keys, huge numbers, Unicode and escapes, exact first-error positions including UTF-16 columns and EOF, malformed strings/numbers/separators, comments, BOM, nesting and UTF-8 bounds. Reproducible generated documents and whitespace variants are checked alongside JSON.parse; existing formatter tests verify unchanged token preservation and selective undo.

Browser tests check syntax-error status and navigation on mobile, unchanged saved text/fresh undo history, success status after correction, file/composition guards, stable formatter errors and stale-diagnostic removal after peer edits. Full editor regressions retain formatting, palette, highlighting, collaboration and other navigation behavior.

Run npm run check, npm run build and npm run test:browser. Focused browser command: npx playwright test tests/browser/json-validation.spec.ts. Full CI also retains account/Git/preview, Docker, environment and command tests.

## Remaining work

Schema diagnostics, duplicate-key warnings, multiple simultaneous issues, inline underlines and automatic validation remain open. Validation is explicit and reports one syntax issue at a time.
