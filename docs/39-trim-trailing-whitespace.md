# Explicit trailing whitespace cleanup

Date: 2026-12-04.

## Requirements and user flow

Open Commands or press Ctrl+Shift+P, search for **Trim trailing whitespace**, and choose it. All ASCII spaces and tabs at line ends in the active file are deleted, including whitespace-only lines and the final line. Newlines are retained, including the final newline. Indentation before nonblank text, interior spaces, nonbreaking spaces and other Unicode characters remain unchanged.

The command applies to the whole active file, regardless of selection. The selection keeps its direction; endpoints inside removed padding clamp to the end of retained text. Later endpoints move left by the number of deleted UTF-16 code units. The caret is revealed after cleanup. One Undo restores the cleanup, and Redo reapplies it; an already clean file adds no undo item.

Cleanup is explicit and never runs on typing, Save draft, sharing, execution or refresh. Trailing spaces may be meaningful inside multiline strings or Markdown: this text command does not parse language semantics. Use Undo if the result is unwanted. Save draft and refresh still restore content with fresh undo history, following the established editor contract.

## Design and data flow

```mermaid
flowchart LR
  A[Palette action] --> B{Active ready file and no composition?}
  B -->|yes| C[Read current text and selection]
  C --> D[Scan line ends once]
  D --> E[Plan whitespace-only deletion ranges]
  E --> F[Map selection through deletions]
  F --> G[One validated Yjs batch]
  G --> H[Restore selection and reveal caret]
  G --> I[Peers receive ordinary shared update]
```

| Concern | Behavior |
| --- | --- |
| Source bound | Existing 100-KiB editor limit; command only deletes text |
| Algorithm | Linear scan, at most one deletion per line |
| Atomicity | Existing replaceMany validates the full batch before applying it |
| Collaboration | Delete only identified whitespace, retain original body character identities |
| History | Existing tracked local origin, one separate transaction, no-op creates no history |
| Authorization | Existing file readiness, invalid/rejected workspace and sharing guards |
| Input | Disabled during composition; uses native textarea selection |
| Storage | No new table, route or persistence format; ordinary file updates |

## Code walkthrough

1. `src/editor/trim-whitespace.ts` validates integer UTF-16 selection bounds and rejects endpoints splitting a surrogate pair. It finds each newline, walks backward over ASCII space/tab suffixes, and emits deletion ranges against the original snapshot. A line with text retains all preceding indentation. A blank line keeps its newline.
2. Selection mapping accumulates deleted lengths before each endpoint. An endpoint within a deletion maps to the deletion start after prior removals. Direction is copied unchanged.
3. `src/App.tsx` adds a palette action using the existing editReady condition. Its handler reads the current model at execution time, routes the plan through applyCommand and EditorDocument.replaceMany, restores focus, reveals the caret and synchronizes the gutter scroll.
4. `EditorDocument.replaceMany` applies nonoverlapping ranges from right to left in one tracked transaction. It does not replace the entire file. This preserves identities of unchanged characters and lets concurrent peer edits merge and remain independently undoable.

Only whitespace present in the executing user's current snapshot is removed. Newly inserted remote text is not included in those deletion ranges. After offline edits merge, remaining whitespace may require another explicit cleanup. This is normal collaborative behavior, not an automatic global formatting guarantee.

## Verification

Model tests cover blank/final lines, Unicode, retained anchors, backward selection and caret clamping, no-op history, invalid offsets, the maximum-size whitespace document, offline peer body/suffix edits, convergence and independent undo. Browser tests cover palette focus, one-step undo/redo, unchanged save semantics, fresh history after reload, composition/no-file/cancel guards, two-browser offline cleanup and mobile final-caret reveal.

Run npm run check, npm run build and npm run test:browser -- trim-whitespace.spec.ts. The standard test:browser command runs sequential isolated shards; the full CI also verifies account, Git, preview and Docker runtime behavior.
