# Toggle line comments

Date: 2026-12-02.

## Requirements and behavior

Press Ctrl+/ (Command+/ on macOS) while editing, or choose **Toggle line comment** in the toolbar. With no selection, the current line is affected. With a selection, each touched line is affected, except a final line whose column 1 is exactly the selection end. This matches the editor's existing multiline-indent boundary convention.

| Condition | Outcome |
| --- | --- |
| Script file: js, ts, jsx, tsx, mjs, cjs, mts, cts | Use // followed by one space when commenting |
| Python .py | Use # followed by one space |
| JSON, CSS, HTML, plain/other files | Disable the command; do not invent invalid line-comment syntax |
| All eligible lines start with the marker after indentation | Remove one marker and at most one following ASCII space |
| Mixed or uncommented lines | Add one outer marker to every eligible line |
| Blank lines in a selected range | Leave them untouched |
| Caret on a blank/empty line | Insert the marker after its spaces/tabs |
| Composition, loading, rejected access, sharing or no file | Do not execute |

Each line keeps its original indentation. Existing whitespace and source characters stay intact. A mixed selection receives an outer layer even on already-commented lines, so toggling again restores the original mixture rather than discarding earlier comments.

This is a line-based text command, not a parser-aware refactoring. It does not handle block-comment syntax or special syntax contexts inside multiline strings. Simultaneous toggles can produce two comment layers under ordinary CRDT merging; the editor does not infer that independent actions had the same intent.

## Design

```mermaid
flowchart LR
  Selection[Current native selection and current model text] --> Lines[Select touched lines with final-boundary rule]
  Lines --> Eligible[Keep nonblank lines or one blank caret line]
  Eligible --> Mode{All lines already commented?}
  Mode -->|Yes| Remove[Delete marker and optional one space]
  Mode -->|No| Insert[Insert outer marker after each indentation]
  Remove --> Batch[Map selection through prefix edits]
  Insert --> Batch
  Batch --> Validate[Existing atomic batch validation]
  Validate --> Yjs[One local Yjs transaction and undo item]
```

Only marker ranges are changed. Replacing entire lines would recreate untouched code and give concurrent edits different CRDT identities. Inserting/deleting prefixes instead preserves the original body characters. The existing replaceMany method validates every range and final UTF-8 size before any mutation, applies edits right-to-left, and isolates the transaction from adjacent typing history.

## Selection and undo

The command returns mapped start/end positions and preserves selection direction. A collapsed caret follows a newly inserted prefix so it stays at the same body character. A range starting at an insertion boundary remains before that prefix; its end moves through affected edits. Positions inside a removed marker clamp to the start of that removed region.

Toolbar mouse-down prevents the button from taking the native selection before it is captured. After applying the batch, the editor restores the mapped selection and focus. Undo/redo use the existing anchored selections and local-origin UndoManager. A whole selected block toggles in one undo step; undoing markers does not undo another user's body edits. All-blank range no-ops create no history.

## Code walkthrough

1. [line-comments.ts](../src/editor/line-comments.ts) maps filename suffixes to supported markers. toggleLineComments validates the selection, collects eligible lines, chooses comment/uncomment mode, builds ordered prefix edits and maps both selection endpoints through those edits.
2. [App.tsx](../src/App.tsx) supplies the toolbar action and Ctrl/Command+/ shortcut. The handler reads model.value and the native selection at execution time, so it does not trust a stale render. It guards IME/access/loading state and calls EditorDocument.replaceMany.
3. [document.ts](../src/editor/document.ts) supplies the existing atomic byte/range validation and single transaction. No source rewrite, transport change or alternate history store is introduced.
4. [styles.css](../src/styles.css) supplies the compact marker icon. Syntax colors repaint through the existing model update path; Python remains native plain text in the current highlighting slice.

No server route, persisted schema, dependency or container change is needed. Authorized collaborators use the same document-edit transport as typing; the marker operation itself is not a privileged runtime action.

## Verification and learning

Run npm run check, npm run build and npm run test:browser. Model cases cover extension policy, indentation/tabs, selection end boundaries and direction, mixed comment round trips, optional-space removal, blank caret/range behavior, mapped selections, atomic size-limit failure, and concurrent body edits with independent undo.

Browser cases exercise the keyboard and toolbar, one-step undo, retained selection/focus, syntax repaint, Python Unicode source, unsupported JSON, blank lines, composition guards, desktop/mobile layouts and two-client propagation/undo. The full editor and CI regressions remain in place.

This feature teaches deriving edits from selection geometry, mapping positions through a batch, preserving CRDT identity and isolating user commands in selective history. Real OS IME and additional browser validation remain tracked separately; block comments and parser-aware transformations are future work.
