# Literal Find and Replace in our editor

Date: 2026-12-02.

## Requirements and usage

Open Find with Ctrl+F or the toolbar search button, then choose **Show replace**. Ctrl+H opens both rows directly. Enter search text and replacement text; choose **Replace next** or **Replace all**. Enter in the replacement field performs Replace next; Escape closes the panel and returns focus to the editor.

Search defaults to literal, case-sensitive, non-overlapping matches in the current file. [Case/whole-word options](35-find-match-options.md) now apply consistently to Find navigation and replacement. Regex syntax and replacement tokens such as $& are ordinary characters. An empty replacement deletes matches; an empty query disables replacement. Newlines are not entered through these single-line controls. Workspace search is covered in its [separate guide](25-workspace-search.md); regex and batch previews remain future work.

Replace next uses the exact selected match when present; otherwise it chooses the next match at or after the selection end, wrapping to the first. It leaves the caret after the inserted text, so repeated clicks advance instead of recursively reprocessing that insertion. Replace all applies the current snapshot's matches once, reports the number of changed ranges, moves the caret to the file start and creates one local undo step. Identical replacements create no undo entry. Text is normalized to LF by the model.

Replacement is disabled while the current file initializes, after access rejection, without an active file, or while the code editor is composing IME input. Local/offline editing retains the same policy as ordinary typing. Source changes use the existing Yjs transport and persistence; Save draft keeps its existing browser snapshot behavior.

## Design

```mermaid
flowchart TD
  Input[Literal query and replacement] --> Click[Recompute matches from current model on click]
  Click --> Ranges[Choose next range or all non-overlapping ranges]
  Ranges --> Validate[Validate every range and final UTF-8 size]
  Validate -->|invalid| Reject[Keep text and undo history unchanged]
  Validate -->|valid| Transaction[One local Yjs transaction]
  Transaction --> Reverse[Apply ranges from right to left]
  Reverse --> History[One isolated undo item with anchored selections]
  Reverse --> Sync[Existing collaboration and persistence]
```

The editor's 100-KiB UTF-8 file limit applies to the final result. Validation happens before mutation and before building an expanded result. Repeated inserted strings are normalized and measured once; byte counts are adjusted for each removed range. This prevents a query matching every character from allocating a huge expanded string merely to reject it. All ranges must be integral, ordered, non-overlapping, inside the same source snapshot and outside surrogate-pair boundaries.

## Why multiple ranges matter

For `foo gap foo` replaced with `bar`, the changed ranges are [0,3) and [8,11). Replacing the complete string would delete and recreate ` gap ` as well. Instead, the model edits only the two matches inside one transaction, preserving the untouched Yjs character identities.

Applying the rightmost range first keeps earlier numeric offsets valid. The operation is synchronous: a received remote edit cannot interleave halfway through it. The UI recomputes matches from model.value at click time, rather than trusting stale positions from an earlier render.

Yjs still merges simultaneous overlapping work using CRDT identities, not language meaning. A remote insertion exactly at a replaced boundary may appear beside restored text in a surprising order after undo. It survives and replicas converge; this feature does not promise semantic placement or an owner-review conflict system. The tests explicitly distinguish that boundary case from an insertion in untouched text.

## Code walkthrough

1. [commands.ts](../src/editor/commands.ts): literalReplacements turns literal match offsets into replacement ranges. The query's characters and replacement tokens are never interpreted as regex.
2. [document.ts](../src/editor/document.ts): replaceMany validates the complete batch, caches insertion normalization/byte sizes, removes no-op edits, stops adjacent undo capture, applies ranges in reverse inside one transaction and stores anchored before/after selections. Only this model's origin is tracked by its undo manager.
3. [App.tsx](../src/App.tsx): replaceMatches reads current model text and textarea selection, chooses the action's ranges, restores selection, reports errors/counts and focuses the editor. The UI guard also protects IME composition. The existing per-file EditorView lifetime keeps queries/replacements scoped to the active view.
4. [styles.css](../src/styles.css): find/replace rows wrap on narrow screens; inputs take a full row on mobile so the action buttons remain reachable.

No server endpoint, database table, dependency or runtime container change is needed. Replacements are ordinary authorized collaborative document edits. The existing transport rejects unauthorized clients; file switching, cached history, persistence and refresh behavior stay on the same path used by typing.

## Verification

Run npm run check, npm run build and npm run test:browser. Model cases cover atomic validation, byte growth, Unicode, literal tokens, deletion, non-overlap, no-op history, line-ending normalization, one-step undo/redo, separation from later typing, offline concurrent edits and remote insertions at replacement boundaries. Browser cases cover Ctrl+H, next/all, literal tokens, empty deletion, disabled empty queries, Escape/focus, size rejection, synthetic IME guards, two-user sync/independent undo and desktop/mobile layouts.

Synthetic IME checks exercise our event handling, but do not close the existing real OS IME and broader browser-validation backlog. Regex, workspace-wide replacement and semantic conflict review are not implemented by this feature.
