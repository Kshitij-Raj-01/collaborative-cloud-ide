# Token-preserving JSON formatting

Date: 2026-12-04.

## Requirements and use

Open a .json file, choose Commands and run Format JSON. The active file is indented with two spaces. Nonempty containers use multiple lines; empty arrays/objects stay compact. One existing final LF is retained; otherwise formatting does not add a final newline. Existing leading/trailing whitespace is normalized. Save does not format implicitly.

The action changes only whitespace between tokens. Object order, duplicate keys, literal number spellings, negative zero, huge integers, exponent notation and string escapes stay exactly as written. The shared bounded JSON syntax validator checks grammar without constructing values. JSONC comments and trailing commas are not supported. Invalid JSON leaves the file unchanged and reports an error.

Formatting is one selective undo item. A second format on already formatted text is a no-op and adds no history. Selection endpoints are mapped through whitespace changes while preserving direction; positions inside replaced whitespace clamp within the new whitespace. The command returns focus to the editor and reveals the resulting caret. It is disabled for non-.json files, unavailable files and composition, and uses existing readiness/access guards.

Both input and output are limited to 100 KiB of UTF-8. Nesting over 128 levels and output growth beyond the editor limit are rejected before mutation. Large minified JSON may therefore be too large when expanded. The native editor already normalizes line endings to LF. A leading BOM is not accepted by the strict JSON grammar and is reported as invalid JSON.

## Design

```mermaid
flowchart TD
  A[Format JSON palette action] --> B[Check file, readiness and composition]
  B --> C[Validate size, selection and JSON syntax]
  C --> D[Scan original string and punctuation/value tokens]
  D --> E[Plan only whitespace gap changes]
  E --> F[Check nesting and formatted UTF-8 size]
  F --> G[Map selection through gap changes]
  G --> H[Existing replaceMany: one Yjs transaction]
  H --> I[Restore selection and focus]
```

## Code walkthrough

1. src/editor/format-json.ts validates selection offsets, Unicode surrogate boundaries, input size and JSON syntax before building a formatting plan. The shared validator constructs no values, preventing numeric conversion or object-key semantics from rewriting the source.
2. The tokenizer retains each complete quoted string, punctuation token and scalar token exactly. Since syntax is validated first, tokenization only needs to locate source boundaries. Escaped quotes/backslashes remain inside strings. A depth counter selects indentation without recursively traversing parsed objects.
3. Opening containers, commas, closing containers and colons determine the whitespace before the next token. Only gaps whose text actually differs become Replacement ranges. Original token characters are never deleted or reinserted. Building the candidate text checks length incrementally, then verifies normalized UTF-8 size before returning any plan.
4. Selection mapping adds the length delta of earlier gaps. Endpoints inside a replaced gap clamp to its new width; endpoints on retained tokens stay attached to the corresponding offset. Backward direction is retained.
5. App.formatActiveJson applies the plan through the existing applyCommand/EditorDocument.replaceMany path. replaceMany validates the complete batch before applying it from right to left in one local-origin Yjs transaction. Existing token CRDT identities therefore survive formatting, and undo targets only that user's gap edits.
6. The command palette provides Format JSON only as an enabled action for ready .json files. The handler repeats runtime checks including the composition ref so a stale action cannot edit during native composition. No dependency, formatter service, server route or persistence format is added.

## Verification

Model tests check nested containers/scalars, empty containers, huge/exponent/negative-zero numbers, duplicate keys/order, escape spelling, Unicode, final newline policy, whitespace-only ranges, mapped backward selections, invalid syntax/selection/depth, character and UTF-8 growth rejection, no-op history, retained Yjs anchors and offline peer token edits with independent undo.

Browser tests cover palette enablement, mobile selection and one-step undo/redo, saved reload with fresh history, invalid/growing JSON rejection, composition guards and offline formatting combined with a peer editing a retained token. Full CI retains all existing editor/account/Git/preview, Docker, environment and command regressions.

Run npm run check, npm run build and npm run test:browser. For focused checks, use npx playwright test tests/browser/format-json.spec.ts.

## Remaining work

JSONC, configurable indentation, format-on-save and additional language formatters remain open. Concurrent peers editing JSON structure can still produce invalid JSON through normal CRDT merging; formatting is not a semantic merge or schema validator.

Explicit validation and error navigation are documented in the [JSON validation guide](53-json-validation.md).
