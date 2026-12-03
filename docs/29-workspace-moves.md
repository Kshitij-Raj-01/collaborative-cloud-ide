# Moving workspace files and folders

Date: 2026-12-03.

## Requirements and user flow

Choose **Move to folder** on a file/folder row in the explorer, select a **Destination folder**, then choose **Move**. Workspace root is a valid destination. The current parent is initially selected and the submit button stays disabled until a different destination is chosen. Cancel leaves the workspace unchanged. On narrow screens, open the explorer first; the same form is available.

| Acceptance criterion | Behavior |
| --- | --- |
| File move | Change the parent while keeping name, stable ID, text and cached buffer |
| Nonempty folder move | Change the folder parent; descendants keep their own IDs and parent links |
| Shared workspace | Authorized members can move; peers receive the updated tree through existing polling |
| Collision | Reject a case-insensitive sibling-name collision across files/folders; never overwrite |
| Invalid destination | Reject missing/deleted/non-folder targets, self and descendants |
| No-op | Reject the existing parent without incrementing the metadata version |
| Stale metadata | Reject the old version and leave current state intact |
| Persistence | Store parent/version atomically through the existing workspace snapshot path |
| Text undo | Preserve the same per-file UndoManager and anchored selections |

This feature uses an explicit form, not drag-and-drop. It moves one entry per operation. Bulk moves, global file-operation undo and moving between workspaces are deferred. Undo/Redo still edit text: they do not move an entry back. To reverse a move, choose its former parent in the move form.

## Design

```mermaid
flowchart TD
  Choose[Choose stable entry ID and destination parent ID] --> Context{Local or shared?}
  Context -->|Local| Model[Shared file-operation model]
  Context -->|Shared| API[Existing session/member and metadata-version checks]
  API --> Model
  Model --> Validate[Check source, live folder, ancestry and sibling uniqueness]
  Validate -->|invalid| Reject[Keep tree and source unchanged]
  Validate -->|valid| Parent[Change one parentId and increment tree version]
  Parent --> Store[Existing atomic shared storage or browser draft]
  Parent --> UI[Updated paths in explorer, tabs, search and export]
  UI --> Buffers[Existing file-ID buffers and document connections remain]
```

Paths describe organization; IDs identify documents. A shared document name remains room or room~fileId even when its full path changes. The move does not seed a new Yjs document, delete/reinsert source or reconnect its editing session. Moving a nonempty folder changes only that folder's parent, so all descendant paths change through the existing entryPath traversal.

This is virtual workspace metadata, not a recursive host-filesystem move. No shell or host directory is moved. Future source snapshots and ZIP exports derive their paths from the new tree. Existing running environments retain their immutable captured paths until stopped and started again, as with other workspace changes. Git status sees the new source paths through its existing snapshot workflow.

## Data and API

FileOperation adds `{ type: "move", id, parentId }`, where parentId is a live folder ID or null for root. Shared clients POST the existing `{ version, operation }` body to /api/workspaces/:room/files. No new endpoint, table, permission or dependency is added.

The server uses the same member access as other file editing. It checks the expected metadata version before applying the operation. After the asynchronous body is read, the handler rechecks the live session and room membership before any mutation. This also hardens the existing rename/import/name writes against mid-request logout/removal. A valid move increments that version once and persists the unchanged document map with the updated tree. A failed/stale operation increments nothing. Current route behavior reports invalid operations as 400 and stale versions as 409, and unauthorized room operations as 404; existing Origin and no-store policies apply.

## Validation and code walkthrough

1. [files.ts](../src/workspace/files.ts) extends the typed operation union. validMoveDestination walks folder IDs toward root with a visited set. It rejects the moving entry anywhere in that chain, as well as missing, deleted, non-folder or cyclic ancestors. The model also rejects the existing parent and uses its existing case-insensitive sibling uniqueness check before changing parentId.
2. moveDestinations uses the same ancestry rule to omit the source folder/subtree from the picker. Root is supplied separately. Backend validation remains authoritative even when a caller bypasses the form or metadata changes after it opens.
3. [Workbench.tsx](../src/workspace/Workbench.tsx) tracks a separate move destination so it does not alter the selected New file parent. The row action uses a full-path accessible name to distinguish duplicate basenames. Successful moves expand destination ancestors in the initiating view so the new location is visible. Active tabs and cached buffers continue to use their stable IDs.
4. [workspaces.ts](../server/workspaces.ts) already serializes metadata versions and writes snapshots; the new operation reuses that path. The document map and encoded Yjs bytes remain unchanged by a move. Later source edits save against the current tree normally.
5. [styles.css](../src/styles.css) lets long full paths wrap in forms and keeps the destination control within the explorer width.

Two collaborators can race on metadata. Only the first operation using a given version is accepted; the second gets the existing changed-workspace error and must review the refreshed tree before retrying. A peer may continue text editing while the entry moves because its document identity has not changed.

## Verification and learning

Run npm run check, npm run build, npm run test:browser and npm run test:auth. Model cases cover root/folder moves, nested folder identity, immutable inputs, invalid/deleted/file destinations, cycles, no-op requests, name collisions, picker filtering, stored tree/version recovery and byte-identical Yjs records after restart. A stale request cannot undo a newer move. Two paused-body tests revoke either membership or the session after initial authorization and prove that the pending move returns 404/401 without changing metadata.

Browser cases exercise local draft save/restore, preserved open text and undo, returning to root, a real mobile move form, synchronized nonempty-folder paths in two sessions, independent text undo, subtree filtering and collision errors with both source/destination retained. Account cases verify a member's successful move plus outsider, stale-version, cycle and revoked-member rejection. Desktop/mobile screenshots inspect form and explorer layout. Full CI retains the existing search, export, Git, runtime, presence and editing regressions.

The learning points are stable identity versus path, graph-cycle validation, optimistic concurrency, metadata-only atomic operations and preserving live document sessions while reorganizing a project.
