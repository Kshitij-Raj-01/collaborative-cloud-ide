# Pair brackets at a code caret

Date: 2026-12-07.

## Use and boundaries

In a JS, TS, JSON or Python file, type `(`, `[` or `{` at a caret in a code gap: end of file, whitespace, or immediately before a closing delimiter, comma or semicolon. The editor inserts both characters in one undoable edit and leaves the caret between them. Type the matching closing character later to step past the generated closer without inserting a duplicate. Nested pairs each retain their own closer.

Typing before an identifier, inside a lexically recognized string/comment/JSON property, or in another file type uses native text input. A selected range still follows [type to wrap](57-type-to-wrap-selection.md). Modified shortcuts and composition do not trigger pairing. Virtual keyboards may deliver input without keyboard events; their behavior remains native and needs real-device acceptance.

Generated-closer tracking is local, ephemeral editor state. It is recreated when a file view is opened and is not part of shared source or a saved draft. An existing closer that this session did not generate is never skipped. A deleted generated closer is invalidated. The lexical scanner does not parse regex literals or template interpolation as complete language grammar; this feature does not claim parser-level pairing.

## Design

```mermaid
flowchart TD
  A[Editor keydown] --> B{Opening bracket at collapsed code gap?}
  B -->|Yes| C[Insert pair with existing wrap planner]
  C --> D[Anchor generated closer with two Yjs relative positions]
  B -->|No| E{Closing key at a tracked closer?}
  E -->|Yes| F[Move caret past closer; break typing group]
  E -->|No| G[Native keyboard path]
```

`src/editor/auto-pair.ts` checks the next character and scans the whole bounded source with the existing lexical tokens. `AutoPairTracker` records the start of a generated closer with a right-associated Yjs relative position and its end with a left-associated one. If a collaborator inserts before that closer, both anchors move with it. A closing key is consumed only when the two anchors still enclose exactly one matching character at the caret. Deleted closers collapse and are discarded. The tracker keeps at most 128 markers in a file view.

`src/App.tsx` retains the selection-wrapping shortcut for nonempty ranges. At a code gap it calls the existing `wrapInPair` command for a caret, then records the closer only after the edit succeeds. `applyCommand` now reports success so an oversized or refused edit cannot create a false marker. Skipping a closer changes only native selection, focus and viewport; it creates no Yjs transaction or undo item.

## Verification

Model tests cover lexical contexts, nested markers, peer insertion and deletion beside an identical closer. Browser tests cover actual typing and closing, mobile layout, undo, nested pairs, native fallback in comments/strings/unsupported files, composition, and two-user edits with selective undo. The prior wrapping browser suite continues to verify selected text behavior.

Run `npm run check`, `npm run build`, `npm run test:browser`, or focused `npx playwright test tests/browser/auto-pair.spec.ts tests/browser/wrap-selection.spec.ts`.
