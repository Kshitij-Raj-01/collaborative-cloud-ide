# Wrap selection in paired delimiters

Date: 2026-12-06.

## Use and behavior

Select text in any ready file and run **Wrap selection in parentheses**, **Wrap selection in brackets**, or **Wrap selection in braces** from Commands. The selected text remains selected inside the new delimiters, including backward selection direction. With a caret and no selected text, the command inserts an empty pair and places the caret between its characters.

The wrapper is one undoable edit. Undo removes its delimiters while retaining independent collaborator edits inside the original selected text. Saved drafts restore the resulting source after refresh with fresh undo history, as elsewhere in the editor. Commands are disabled while input composition is active or the file is not ready. Invalid range, split Unicode surrogate and 100 KiB growth checks refuse the edit without changing source.

## Design

```mermaid
flowchart LR
  A[Native selection and current model] --> B{Selected text?}
  B -->|Yes| C[Insert closing delimiter at end and opening at start]
  B -->|No| D[Insert one empty pair at caret]
  C --> E[Single Yjs transaction and undo item]
  D --> E
  E --> F[Restore inner selection or caret, focus and reveal]
```

`src/editor/wrap-selection.ts` is a pure edit planner. It validates UTF-16 selection boundaries and returns ordered insertion ranges plus the resulting native selection. For a nonempty selection, the plan contains two zero-width insertions. No selected characters are deleted or recreated. This preserves their Yjs identities and relative cursor anchors when another developer edits the enclosed body. A collapsed selection uses one insertion of both delimiters, with the caret between them.

`EditorDocument.replaceMany` validates the final UTF-8 size before mutation, applies the insertions right to left in one Yjs transaction and creates one locally scoped undo item. `src/App.tsx` exposes three palette actions, checks readiness/access/composition again at execution, restores the mapped selection and reveals its active end. The wrapper is a literal text operation; it does not parse or validate language grammar.

## Verification

Model tests cover all three pairs, backward Unicode selection, caret insertion, invalid offsets and size limits, plus offline peer insertion and independent undo. Browser tests cover mobile palette layout, native focus/selection, one-step undo/redo, saved refresh, typing inside an empty pair, composition guard and two-user editing.

Run `npm run check`, `npm run build`, `npm run test:browser`, or focused `npx playwright test tests/browser/wrap-selection.spec.ts`.
