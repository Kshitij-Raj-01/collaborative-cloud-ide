# Quick Open file navigation

Date: 2026-12-02.

## Requirements and user flow

Press Ctrl+P (or Command+P), or choose the toolbar's **Quick open file** button. Type a file name or part of its full path, use the up/down arrows to choose a result, then press Enter. Clicking a result also opens it. Escape closes the picker and restores the prior focus. After opening a file, focus moves to its code editor.

The picker includes every live file in the current workspace, including closed tabs and collapsed folders. It excludes folders and deleted files. Names shared by different folders remain separate results with full paths. A blank query lists all live files; a query without results displays an empty state and Enter does nothing. The button remains usable with no active tab.

Search is case-insensitive literal substring matching, not fuzzy/regex/content search. Query and metadata are normalized to NFC for matching, and backslashes in a query work as path separators. Leading/trailing query whitespace is ignored. No recent-file ordering or line/column jumping is implemented.

| Acceptance criterion | Behavior |
| --- | --- |
| Ranking | Exact basename, basename prefix, basename substring, then full-path substring |
| Tie breaking | Folded path, original path, then stable ID; blank queries use the same path order |
| Keyboard | Ctrl/Command+P opens, arrows wrap, Enter chooses, Escape closes |
| Stable identity | Opening uses the file ID, preserving cached buffers and local undo |
| Shared metadata | Renames and deletions appear through the existing file-list polling |
| Scope | Only the current workspace's authorized metadata is searched |
| Composition | Code-editor composition disables opening; picker composition suppresses navigation |
| Availability | Disabled during sharing, invalid-room/loading states, file-list failures or access rejection |

## Design

```mermaid
flowchart LR
  Tree[Current authorized file tree] --> Filter[Exclude deleted entries and folders]
  Query[Query normalization] --> Rank[Rank basename and full-path matches]
  Filter --> Rank
  Rank --> List[Combobox and listbox with active stable ID]
  List --> Choose[Validate selected ID is still live]
  Choose --> Cache[Existing Workbench open and cached FileBuffer]
  Cache --> Focus[Focus new or existing code editor]
```

This feature adds no server endpoint, database table, dependency or source-file index. The existing workspace tree contains the names, parents and stable IDs needed to build full paths. Searching does not connect unopened Yjs documents or read file contents. Results are derived during rendering from the current metadata; query changes reset selection, while metadata changes retain the selected ID when it still matches. If that ID disappears, selection falls back to the first remaining result.

The existing 64-entry workspace bound makes a linear scan plus sort appropriate. Query input is bounded to 256 characters. Matching returns fresh public candidate objects containing only id, name and path, and never mutates the supplied tree. The original Unicode/path strings remain visible even when normalized strings drive matching.

## Code walkthrough

1. [quick-open.ts](../src/workspace/quick-open.ts) builds paths from live entries, normalizes matching strings, scores candidates and sorts deterministically. The same basename in two directories yields two distinct stable IDs.
2. [QuickOpen.tsx](../src/workspace/QuickOpen.tsx) renders a native modal dialog containing an ARIA combobox/listbox. Input keeps focus while aria-activedescendant identifies the selected option. Arrow keys update selection; Enter/click opens the selected stable ID. The selected row scrolls into view.
3. [App.tsx](../src/App.tsx) places the picker in the editor toolbar and passes composition/access state into its enabled guard. The window keyboard listener is removed when that file view unmounts. It does not take focus from another open dialog, and repeated Ctrl+P inside the picker retains the query.
4. [Workbench.tsx](../src/workspace/Workbench.tsx) provides live entries and file-list readiness. It verifies that an ID is still a live file immediately before using the existing open function. That reuses FileBuffer models rather than reseeding text or resetting undo. After React switches views, a frame callback focuses the new code-editor element.
5. [styles.css](../src/styles.css) supplies wrapping full paths and a scrollable result list within the existing responsive modal.

There are two IME protections: the code editor disables the trigger while its composition draft is active, and the picker ignores Enter/arrows while its own input is composing. Escape cancellation is also suppressed during picker composition. These are synthetic-event-tested guards; real OS IME acceptance remains in the existing editor backlog.

## Access and recovery

Quick Open uses the same authorized metadata as the explorer. It grants no new read permission. If the file-list request fails or the active document is rejected, results are hidden and an open picker closes. The existing access-revocation test opens the picker before removal and verifies that it closes and its trigger becomes disabled afterward. Known names already seen by a user cannot be erased from their memory; this is UI/access enforcement, not a claim to erase previously delivered data.

A remote rename does not change the selected file's identity or its cached history. A remote deletion removes the row; an activation is also checked again by the Workbench. Deleted/recovered buffers remain on the existing recovery-download path and are not searchable through this picker.

## Verification and learning

Run npm run check, npm run build, npm run test:browser and npm run test:auth. Model tests cover ranking, literal metacharacters, Unicode normalization, Windows-style separators, duplicate basenames, rename identity, deletion, deterministic ordering, blank/no-match results and metadata immutability. Browser tests cover arrow wrapping, Enter/click, repeated Ctrl+P, Escape/focus, no active tab, unsaved closed buffers, independent undo, composition guards, remote rename/delete, room isolation and desktop/mobile layouts. Account tests cover picker closure on membership revocation.

The learning points are separating metadata search from document loading, ranking deterministic results, preserving stable identity across renames, designing keyboard/accessibility state and coordinating focus with a React view switch. Workspace-wide content search, fuzzy matching, recent files and go-to-line remain future work.
