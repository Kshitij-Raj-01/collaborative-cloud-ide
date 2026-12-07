# Type an opening bracket to wrap a selection

Date: 2026-12-06.

## Use

Select text and type `(`, `[` or `{` with a hardware keyboard. The editor wraps the existing text in its matching pair and keeps the text selected inside the delimiters. Backward selection stays backward. This works in any ready text file and uses one locally scoped undo item. Another collaborator's edits inside the wrapped text remain independent when the wrapper is undone.

At a plain caret, [automatic bracket pairing](58-auto-pair-brackets.md) now inserts a pair in a recognized code gap. Other caret contexts keep native typing, and mobile virtual-keyboard/IME input stays on its native path. The existing [Wrap selection](56-wrap-selection.md) Commands action explicitly inserts a pair at any caret. Keyboard layouts report the produced character through `KeyboardEvent.key`; the handler matches that character, not a physical key code.

## Design and code walkthrough

```mermaid
flowchart LR
  A[Editor keydown] --> B{Composing, modified or read-only?}
  B -->|Yes| C[Native/shortcut path]
  B -->|No| D{Opening bracket and nonempty selection?}
  D -->|No| C
  D -->|Yes| E[Prevent native replacement]
  E --> F[Existing delimiter-only wrap command]
  F --> G[One Yjs transaction, mapped selection and focus]
```

`src/App.tsx` checks composition and modifier state before recognizing the produced opening character. It intercepts only a nonempty, writable native selection, then calls the same `wrapInPair` handler as the palette. The handler rechecks readiness and access. `src/editor/wrap-selection.ts` plans delimiter-only insertions, while `EditorDocument.replaceMany` checks size and applies them atomically. Selected body characters retain their Yjs identities. No input event is synthesized or manually replayed.

## Verification

Browser tests type all three opening characters around Unicode text, verify direction and one-step undo, confirm ordinary caret typing, and check that a composing key event is ignored. A two-browser scenario types braces around shared text, edits its interior from a peer and undoes each contributor independently. The full browser suite covers the surrounding native-input behavior.

Real OS IME and virtual-keyboard acceptance remain in the existing editor backlog; this keyboard shortcut makes no claim about their generated event sequences. See the next walkthrough for plain-caret behavior.
