# Saved workspaces and names

Date: 2026-11-30. This is the local project-discovery slice of M3. The subsequent [account/access implementation](13-accounts-and-access.md) now scopes the list to the signed-in user's memberships and restricts naming to owners.

## Requirements and behavior

- Open **Saved workspaces** from either the local editor or a shared room.
- See workspace names, stable room IDs, live file counts and last server-update times, newest first. A local browser draft is not a server workspace and is not listed.
- Click a workspace name to reopen its existing room and files. Ordinary unsaved-work warnings still apply when navigating away from local edits.
- Click **Rename**, enter a name of 1–80 characters, then **Save name**. Names may repeat; room IDs distinguish workspaces. Names do not change invite links, file paths, Yjs identities or file undo history.
- Names are trimmed and normalized to NFC. Blank names, overly long names and control characters are rejected on the server.
- Concurrent renames compare a dedicated name version. A stale rename receives 409, refreshes the list and preserves the typed name for review. Cancel rename and start again to use the latest version.
- Names survive browser refresh and server restart. A rename of the open workspace also reaches other clients through their existing metadata polling.
- The native modal dialog supports keyboard focus containment, Escape and an explicit close button. Refresh list retries failed reads; each read or rename request has a 15-second timeout.

## Data and API

The existing room JSON optionally includes metadata with name, nameVersion and updatedAt. Old room files remain readable: they receive Untitled workspace, name version zero and an unknown historical update time. The adapter writes the new fields on the next successful mutation. Old data is not erased or rewritten at startup.

| Route | Result |
| --- | --- |
| GET /api/workspaces | A workspaces array of summaries; no file contents or document states |
| POST /api/workspaces/:room/name | JSON name and expected version; returns the updated summary |
| GET /api/workspaces/:room/files | Existing tree plus workspace summary for the current header |

A summary contains room, name, nameVersion, updatedAt and fileCount. Text/file mutations update the timestamp but retain the name version. Only rename increments nameVersion. File-tree version remains independent, so typing does not cause rename conflicts and naming does not invalidate file operations. A missing room cannot be created accidentally by rename.

All routes retain the existing accepted-origin checks and now require a session. Membership controls discovery/opening and only owners may rename rooms. The [account/access implementation](13-accounts-and-access.md) describes enforcement and migration; [expiring invitations](14-workspace-invitations.md) grant collaborator membership after explicit acceptance.

## Code walkthrough

1. [catalog.ts](../src/workspace/catalog.ts) defines the summary contract and name validation shared by frontend and server.
2. [workspaces.ts](../server/workspaces.ts) maintains workspace metadata, builds summaries and performs versioned renames. Its commit writes the complete room record before updating any in-memory tree, text or metadata cache. A failed disk write leaves the previous name intact.
3. [storage.ts](../server/storage.ts) retains the existing temporary-write-and-rename storage path; metadata lives alongside Yjs states in the same snapshot.
4. [WorkspaceLibrary.tsx](../src/workspace/WorkspaceLibrary.tsx) owns modal state, loading/retry, the rename form and list navigation. The server decides which version is accepted; a browser cannot force a stale rename through by changing the displayed list.
5. [Workbench.tsx](../src/workspace/Workbench.tsx) reads the current name from metadata polling and passes it to the editor header. Renaming never replaces an editor model.

## Verification and limits

Model tests cover name validation, stale renames, stable room and CRDT identities, legacy room records and disk-write failure. The real-process restart test verifies both the named room and catalog survive abrupt restart. Browser cases cover naming/reopening from a separate local editor, modal Escape and narrow layout, concurrent rename review, retry after network failure and origin rejection. Existing editor/collaboration tests remain regression checks.

The list is bounded by the existing 32-room server limit. It loads when opened and when Refresh list is clicked; it is not a live activity feed. Last update means a server state write, not a separate user-issued Save action. Search, project deletion and production database storage remain future work. Owner-only naming and account-scoped discovery are now implemented.
