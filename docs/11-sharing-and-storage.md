# Sharing a workspace and retaining shared code

Date: 2026-11-30. Local development implementation. [Accounts and access checks](13-accounts-and-access.md) have since been added; runtime execution remains future work.

## Try it

Start npm run dev. Edit main.ts, create a folder and another file, and close that file's tab. Click **Share this workspace**. After the import succeeds, the editor automatically opens the new shared room. The new room contains the live tree and the latest text of every file, including unsaved and closed buffers. Use **Copy workspace link** for existing members, or **Manage access / Invitations** to create a link that grants collaborator access after acceptance. Create/Join controls are replaced by the shared room's synchronization status, invite control and collaborator list.

Sharing saves a browser backup of the local workspace before sending the import. Editing is paused while sharing so the snapshot cannot fall behind new local changes. Navigation happens only after a successful import and bypasses the unload warning for this backed-up transition. Ordinary unsaved-work warnings remain active. The Local editor link can restore the backup. If backup storage is unavailable, sharing stays local and reports the error; interrupted composition recovery must be downloaded before leaving. Create shared room still starts an empty room. If sharing fails, the local tree, buffers and undo history remain available. A request whose response is lost can leave an unused server room; retries create a separate room rather than overwriting work.

Stop and restart the collaboration server, then reopen the same shared URL. Files, folders, metadata versions, deletion markers and Yjs document identities are restored. Undo history is held by each browser session and starts fresh after refresh; it is not restored from disk. Presence is temporary and is never persisted.

If Share reports that it cannot reach the API, check that both services from npm run dev are running and open http://127.0.0.1:5173/. A previously launched backend can remain outdated while Vite updates the frontend. Save local drafts and download important files from any old memory-only rooms before stopping that old process with Ctrl+C, then run npm run dev again. The backend now uses tsx watch so subsequent server source changes reload automatically. Transport errors identify the API address and page origin; incompatible responses explicitly request a restart.

## Where the code lives

| Mode | Location | What it stores |
| --- | --- | --- |
| Local editor, before Save draft | Browser memory | Tree, cached file text and session undo |
| Local editor, after Save draft | Browser localStorage, coderoom.workspace.local.v1 | Complete tree and plain file text |
| Shared workspace | data/workspaces/ROOM.json relative to the server working directory | Tree and base64 encoded Yjs states for files |
| Shared Save draft | Browser localStorage, coderoom.snapshot.ROOM.FILE | Separate active-file text snapshot |

The default directory in this checkout is D:\Project\IDE\data\workspaces. WORKSPACE_DATA_DIR overrides it, and startup prints the resolved directory. Runtime data is ignored by Git. JSON state is the editor's backing storage, not an executable source directory. Plain source-file materialization for a terminal will be a separate feature.

## Follow the code

1. [Workbench.tsx](../src/workspace/Workbench.tsx) gathers nondeleted entries, reads cached models first and falls back to unopened saved contents. It saves the local backup, sends POST /api/workspaces and navigates to the returned room only after success. A shared navigation ref allows both unload handlers to recognize this safe transition; the inert wrapper prevents edits during the request.
2. [snapshot.ts](../src/workspace/snapshot.ts) validates IDs, filenames, parent folders, cycles, sibling uniqueness and text sizes. Imports allow 64 live entries, 100 KiB per file and a 2 MiB JSON request. Deletion markers are not copied into a new room.
3. [workspaces.ts](../server/workspaces.ts) assigns a new random room, creates one Y.Doc per file and inserts its text exactly once. This initialization happens before anyone connects. Yjs state preserves CRDT identities; saving only plain strings would make reconnecting clients merge duplicated text after a restart.
4. [storage.ts](../server/storage.ts) writes the complete room snapshot to a temporary file, flushes it and renames it over the previous snapshot. Only after the write succeeds does the store publish its new cached record. File metadata and imported text are one replacement, so an import cannot publish half a workspace.
5. [collaboration.ts](../server/collaboration.ts) loads encoded states and persists each document change. A persistence failure closes connections and blocks further work until the server is restarted; browser buffers remain available for download. The Synced label measures transport synchronization, not a separately negotiated disk acknowledgement.

## Decision and limits

Use a small file-backed adapter for local development while Docker is unavailable. It adds no dependency and makes restart recovery reviewable. The planned production database, authenticated workspace membership and runtime filesystem bridge remain separate milestones. This does not replace the production storage design with a distributed JSON database.

Only one server process may own a data directory. Each edit synchronously rewrites its room's Yjs states, so long histories or large projects will need batched checkpoints and a database adapter. There is no cross-process lock, backup service, schema migration or version-history UI. Flushing a file and renaming it is intended for process restart recovery; it does not establish a power-loss guarantee across filesystems. Malformed stored JSON stops startup instead of silently creating an empty replacement. An unfinished .tmp file is ignored.

The 32-room cap now includes persisted rooms and does not clear on restart. There is no room deletion UI yet. To retain important projects, stop the owning server and back up the data directory; never edit its JSON while it is running. Existing rooms from the old memory-only server cannot be recovered after that old process has stopped.

## Verification

Model tests cover restored CRDT state vectors and edits, metadata versions, deletion admission, import validation, folder cycles, empty workspaces and corrupt storage. A separate test starts a real server, imports and renames a file, kills that owned process abruptly, starts another process with the same directory and checks recovery. Browser tests cover unsaved/closed-file sharing, nested folders, fresh undo, reload and failed-share retry. Test servers use isolated temporary data directories and leave the developer's existing server untouched.
