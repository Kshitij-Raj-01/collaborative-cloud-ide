# Expand selection to brackets

Date: 2026-12-05.

## Behavior

In a ready JS, TS, JSON or Python file, place the caret inside a bracket pair or select part of its contents. Run **Expand selection to brackets** from Commands. The smallest enclosing `()`, `[]` or `{}` pair becomes the selection, including its delimiters. Run the command again to select the next outer pair. A backward selection stays backward. At the outermost pair, the command reports that no enclosing pair remains and preserves the selection.

The action only changes native selection. It breaks the current typing group, restores focus and reveals the active endpoint; it does not edit shared source, mark the file dirty or create an undo item. Typing over the selected range uses the existing editor replacement and undo behavior.

## Design and code walkthrough

```mermaid
flowchart LR
  A[Current native range] --> B[Scan live text with existing lexical bracket rules]
  B --> C[Keep complete pairs strictly larger than the range]
  C --> D[Choose shortest enclosing pair]
  D --> E[Restore directional selection and reveal active end]
```

`src/editor/matching-bracket.ts` now exposes a private `bracketPairs` scan, shared by matching-bracket navigation, interior selection and expansion. The scanner checks the entire file rather than relying on the syntax color rendering budget. For each opening/closing offset pair, `expandBracketSelection` considers the inclusive range `[open, close + 1)`. A candidate must contain the current `[start, end)` and strictly grow it. The shortest candidate is the nearest enclosing pair. No bracket text or Yjs identity is rewritten.

`src/App.tsx` reads the current model and textarea selection when the command runs. It repeats file, readiness, access and composition guards, then calls `model.breakHistory()`, restores the selected range and scrolls to its active endpoint. The palette entry is disabled for unsupported file types.

The shared lexical limitations apply: bracket mismatches anywhere in the file fail closed; strings, comments and JSON properties are skipped; script slash expressions are refused because the lexer cannot distinguish regex from division. This is lexical selection, not a parser or JSX/interpolation-aware structural editor. A caret on a delimiter boundary is eligible if that pair contains its position.

## Verification

Model tests cover nested and Unicode pairs, repeated growth, backward direction, selected interiors, invalid ranges, skipped lexical regions and unsafe source. Browser tests cover mobile layout, repeated expansion, no new history, end-of-expansion errors, latest peer text, ordinary replacement and undo, composition and unsupported-file guards.

Run `npm run check`, `npm run build`, `npm run test:browser`, or the focused `npx playwright test tests/browser/matching-bracket.spec.ts`.
