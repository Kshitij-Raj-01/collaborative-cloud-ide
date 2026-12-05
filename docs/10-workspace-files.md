# Workspace files, folders and tabs

Implemented 2026-11-30 on feat/workspace-files. This is a logical text-file workspace, not yet a server filesystem or an executable project.

## Try it

Restart npm run dev if it is already running: the server has new file API routes and document-name validation. Open http://127.0.0.1:5173/.

- Use New folder to create src, then New file to create app.ts inside it. The Parent folder field can also select Workspace root.
- Click files in the explorer to open tabs. Close a tab and reopen it: this page retains its text, selection, scrolling and undo history.
- Rename an open file or a folder. Its stable ID remains unchanged; only its displayed name/path changes.
- In a shared room, open the same file in two browsers to collaborate. Open different files to work independently.
- Delete an open file from one browser. Other browsers close that tab after metadata refresh and show the cached buffer under Recovered buffers, where it can be downloaded.
- Nonempty folders must have their contents removed first. Deletion is an explicit confirmation step, not a keyboard shortcut on a selected row.
- On narrow screens, Show explorer opens the file panel and Close explorer dismisses it.

## Code map

| File | Responsibility |
| --- | --- |
| [files.ts](../src/workspace/files.ts) | Entry types, name validation, pure create/rename/delete operations, paths, language labels and stable document names. |
| [workspaces.ts](../server/workspaces.ts) | Authoritative file trees, optimistic versions, document admission and bounded HTTP requests; now backed by local storage. |
| [Workbench.tsx](../src/workspace/Workbench.tsx) | Explorer forms, metadata refresh, tab state, buffer cache, workspace draft storage and recovery downloads. |
| [buffer.ts](../src/workspace/buffer.ts) | Data retained for each file while the page remains open. |
| [App.tsx](../src/App.tsx) | EditorView for the current file; no longer owns the lifetime of a cached document. |
| [files.test.ts](../src/workspace/files.test.ts) | Naming, identity, deletion, stale requests and path rules. |
| [files.spec.ts](../tests/browser/files.spec.ts) | Local/shared workspace flows in real browser contexts. |

## Learning: names are not identity

An entry contains id, parentId, name, kind and deleted. Its path is derived by following parents; it is not the synchronization key. Renaming src to lib changes app.ts's path without changing either ID or text history.

For compatibility, the default file has ID main and uses the original room document name. A new file uses room~file-id. The server rejects aliases and admits only live file IDs belonging to that room's tree. A folder never has an editable Yjs document.

```text
Workspace room
  file ID main        -> its Y.Doc / Y.Text / local UndoManager
  file ID random UUID -> another Y.Doc / Y.Text / local UndoManager
  folders             -> metadata only
```

A filename extension currently changes the language label and download name. It does not install a language server, highlighting, compiler or runtime.

## Learning: separate metadata from text operations

Typing needs conflict-tolerant operation synchronization through Yjs. Structural file operations need a server check for duplicate names, valid parents and stale UI state. We therefore use HTTP for file metadata, and keep WebSockets for text and presence.

GET /api/workspaces/:room/files returns a versioned tree. POST to the same endpoint carries an expected version and create/rename/delete operation. The server applies each accepted change synchronously to a copied tree, then increments its version. A stale version returns HTTP 409; the client refreshes metadata and asks the user to retry rather than silently overwriting a newer operation.

Both browser and server use the pure file-operation function. It rejects traversal separators, reserved filesystem symbols/names, case-insensitive duplicate siblings, stale parents and nonempty-folder deletion. The prototype caps a workspace at 64 entries, including tombstones. No file move or recursive delete is implemented.

Other browsers refresh tree metadata every 750 ms using non-overlapping requests; text changes remain real-time. This deliberately simple polling can later become server-pushed invalidation. Failed polling reports a connection error, and successful refresh clears that error without erasing an unrelated form validation message.

## Learning: buffer lifetime differs from tab lifetime

Workbench caches a FileBuffer for every file opened during this page session. It owns the EditorDocument and undo history. Switching or closing a tab unmounts EditorView, saves view state and disconnects that file's provider; it does not destroy the cached model.

Reopening binds a fresh view/provider to the existing model. Yjs catches up with changes made while that file was inactive. Undo selections are already stored as relative positions, allowing history to remain tied to document items when remote changes arrive.

Only the currently displayed file has an active collaboration connection. Presence and cursor overlays describe peers editing that same file; workspace-wide user/file presence is not implemented yet. Closed cached buffers do not receive updates until reopened.

## Learning: deletion should not silently discard local work

Deletion marks the entry as a tombstone; IDs are never reused for a recreated name. The server closes existing connections for the deleted file and rejects subsequent messages/rejoins to it. Metadata polling closes affected tabs in other browsers.

Each browser retains its last observed cached buffer for explicit download. That may be older than the server's final content if the file was inactive. If the view is interrupted during composition, its native text can also be retained as an interrupted-input recovery copy. These recovery buffers are session memory, not a version-history feature; download them before refreshing or closing the page.

## Saving and refresh

In local mode, Save draft stores the complete logical workspace tree and file contents in browser localStorage, including buffers other than the active tab. It also works when no file is open. Reload restores text and tree with fresh undo managers. Existing single-file browser drafts are imported when no newer workspace snapshot exists.

In shared mode, Save draft remains a per-file browser snapshot. Download exports the active file under its current filename and remains available for a cached file during reconnect. Server tree and Yjs state now persist on local disk; [sharing and storage](11-sharing-and-storage.md) explains the adapter and Share this workspace flow. A server reset is reported instead of silently replacing a newer client tree with version zero.

## Tests and limits

Seven additional model cases cover stable rename identity, sibling uniqueness, unsafe names, tombstones, invalid parents, nonempty folders, version races and deleted-document admission. Seven new browser scenarios cover local restore, independent shared content and tab undo, renames, deletion recovery, errors, API origin/version checks and the empty/narrow workspace.

The full suite has 22 model tests and 29 Chromium tests. Run npm run check, npm run build and npm run test:browser. Dedicated test services use ports 5174/43135, leaving an existing development server alone.

Local [accounts and membership permissions](13-accounts-and-access.md) are now implemented. Executable server source filesystem, import/export archives, binary files, file moves and code execution remain future work. Real OS IME and other desktop-browser validation remain open. Local persistence is implemented; production database storage and filesystem/runtime integration remain.
