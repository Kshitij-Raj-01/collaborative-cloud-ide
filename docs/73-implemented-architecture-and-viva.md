# Implemented architecture and viva guide

This page describes the running local implementation on 2026-12-08. [The original architecture proposal](03-architecture.md) also shows future components such as PostgreSQL and a filesystem bridge; those are **not** part of this demo.

## What the project does

CodeRoom is a browser IDE for a small invited team. Its editor is built from a native textarea, an input controller and Yjs documents; it does not embed Monaco or Theia. Users can create React or Node starter projects, edit shared files and folders, see collaborators, undo their own edits, run bounded commands in Docker and open a protected app preview. The server listens on loopback for a local demonstration.

The main innovation to explain is the integration: the same authenticated workspace connects a custom concurrent editor, versioned file tree, durable shared text, restricted project runtime and member-checked preview. The CRDT itself is Yjs; the project does not claim to have invented a new merge algorithm or a full VS Code replacement.

## High-level diagram

```mermaid
flowchart LR
  A[Owner browser: React editor] <-->|Yjs document updates and presence| S[Node/Hocuspocus server]
  B[Member browser: React editor] <-->|Yjs document updates and presence| S
  A <-->|Authenticated HTTP| S
  B <-->|Authenticated HTTP| S
  S --> I[(Local identity JSON)]
  S --> W[(Workspace JSON: tree and encoded Yjs state)]
  S --> M[Runtime managers]
  M --> D[Restricted Docker containers]
  A --> P[Member-checked preview origin]
  B --> P
  P -->|Fixed loopback fetch in container| D
```

The server owns the canonical live documents and local records. Each open text file has a stable file ID, so a rename changes the tree path without changing its Yjs document identity. The runtime receives a saved source snapshot. Browser code cannot directly control Docker or reach its daemon.

## Low-level edit and save flow

```mermaid
sequenceDiagram
  participant U as Developer A
  participant E as Native editor / EditorDocument
  participant H as Hocuspocus server
  participant F as WorkspaceStorage
  participant B as Developer B
  U->>E: Type or replace a range
  E->>E: Y.Text transaction with A's local origin
  E->>H: Send Yjs update
  H->>B: Broadcast update
  H->>F: Save encoded document and tree in room JSON
  B->>B: Apply remote update without adding it to B's undo stack
  U->>E: Undo
  E->>H: Send selective undo operation
  H->>B: Broadcast resulting update
```

`src/editor/document.ts` finds the smallest changed range from native input, checks the 100 KiB text limit and edits a `Y.Text`. Its `Y.UndoManager` tracks only this editor instance's origin. Relative positions keep selections attached to shared text across many remote changes. The Hocuspocus hooks in `server/collaboration.ts` authorize documents, load persisted updates and save changes. `server/storage.ts` writes a complete temporary JSON record with flush, then renames it over the prior room record. A local edit is visible before the durable save finishes; the UI must not promise that every unacknowledged keystroke survives a sudden crash.

Concurrent changes are represented as operations in Yjs, so replicas converge without one client replacing the entire other client's buffer. If two people replace the same words at once, the result may still need human review for meaning. Undo removes only the current editor's tracked operations; it does not restore an old whole-file snapshot or erase a teammate's independent work.

## Logical data records

These are local JSON records and in-memory maps, **not SQL tables**.

| Record | Key fields | Purpose and location |
| --- | --- | --- |
| User | ID, password hash | Account in `_identity.json` under the configured workspace data directory. |
| Session | Token hash, user ID, expiry | Sign-in session in `_identity.json`; raw token stays in the HttpOnly cookie. |
| Workspace access | Room ID, owner, members | Membership in `_identity.json`; consulted on HTTP, document and preview access. |
| Invitation | Token hash, room, expiry/uses | Limited invitations in `_identity.json`. |
| Management event | Room, actor ID, action, optional target ID, time, correlation ID | Last 512 local events in `_identity.json`; owner-only activity view. |
| Workspace | Room ID, name/version, file-tree version, entries | One `<room>.json` record; tree mutations require the expected version. |
| Document | Stable file ID, base64 encoded Yjs update | Stored inside the same room record; the path lives in the tree. |
| Runtime/command/run | ID, generation or request ID, actor, status, output/cleanup state | Local manager records used to reconcile jobs and avoid duplicate retries. |

The room record is limited to one server process. It is neither a distributed database nor a public multi-tenant storage design. `server/workspaces.ts` materializes an export snapshot from the file tree and saved Yjs documents when the runtime needs source files.

## Run and preview flow

```mermaid
flowchart TD
  C[Owner selects React or Node project] --> A{Authenticated owner and valid project?}
  A -->|No| X[Return an access or validation error]
  A -->|Yes| S[Export saved project snapshot]
  S --> D[Create bounded Docker environment]
  D --> R[Start app or command inside container]
  R --> P[Open local preview URL]
  P --> M{Current workspace member and valid session?}
  M -->|No| X
  M -->|Yes| F[Fetch fixed container loopback app port]
  F --> O[Return bounded asset with preview headers]
```

`server/environments.ts` manages lifecycle and source snapshots. `server/environment-docker.ts` creates the container with no project network, read-only source by default, dropped Linux capabilities, a nonroot user and resource limits. `server/commands.ts` and `server/runs.ts` bound command sessions and file runs. `server/app-manager.ts` gives the app a separate local origin, checks membership for every preview request and fetches only the container's loopback app port. React uses pinned Vite tooling; Node uses a direct `node` start script. Runtime output, not the browser, reports compiler or process errors. `Check project` runs a fixed validation command; React TypeScript errors can now open their file and caret position.

## What happens when many people join?

The current server caps total document WebSocket connections at 64 by default, configurable to 16–128, and each signed-in account at eight established connections. One person can use multiple connections by opening multiple files or tabs, so this is not a guaranteed 64-person room. At the cap, a new connection is rejected; existing editors should keep working. The instance also permits at most two active environments, two commands and two file-run jobs. Requests over those limits return an error instead of starting unlimited processes. Three Chromium contexts converged through 100 sequential rotating edits. A separate 24-user local two-server test checked one shared edit and revocation; it did not measure throughput. Local p95 visibility was 76 ms in isolation and 358 ms while six browser workers shared the host; the 300 ms design target was missed under concurrent test load. The exact setup, scope and security limits are in [the measured review](71-capacity-security-review.md).

The optional [local two-server mode](78-local-multi-server-sync.md) uses a shared directory and Redis to synchronize documents and presence between two processes. A browser test covers cross-node edits, restarts and revocation. It does not provide multi-host storage, a highly available primary, global quotas, load balancing or representative load testing. Those are required before claiming capacity for many internet users.

## Security answer for the examiner

An anonymous user cannot open a shared workspace. Sign-in uses scrypt password hashes and hashed session tokens. Origin checks, current membership checks, per-message WebSocket authorization and revocation cleanup protect collaboration. Commands are owner-only, while members can view an authorized app preview. Docker restrictions reduce the impact of running project code, and preview assets come through a controlled local gateway. These controls are demonstrated by account, revocation, runtime and browser tests. This is still a loopback teaching project: it lacks HTTPS/WSS, production cookie configuration, distributed quotas and isolation suitable for unknown hostile tenants. See [the focused security review](71-capacity-security-review.md) before claiming a public deployment is safe.

## Demonstration script

1. Start the local server and sign in as the owner; create a React starter and run it without manually typing install or dev commands.
2. Invite a second account. Open the same file in two independent browser contexts; edit, show presence, then undo on one side and confirm the other person's text remains.
3. Run **Check project** with a TypeScript error and open its diagnostic. Show the file and caret selection.
4. Open the protected app preview as a member; remove that member and show that their next preview or edit access is denied. Open **Manage access → Activity** to show the management event without exposing the invite token or source code.
5. Stop and restart the server, reopen the project and verify the saved file and tree. Explain the connection/process caps and the measured three-user result without claiming internet-scale capacity.

## Useful code entry points

| Question | Start reading |
| --- | --- |
| How does typing become a shared operation? | `src/editor/document.ts`, `src/workspace/Workbench.tsx`, `server/collaboration.ts` |
| How are files and saved text represented? | `src/workspace/files.ts`, `server/workspaces.ts`, `server/storage.ts` |
| Who can join, edit or run? | `server/identity.ts`, `server/identity-http.ts`, `server/collaboration.ts`, `server/command-http.ts` |
| How does a project start and show a preview? | `server/environments.ts`, `server/environment-docker.ts`, `server/app-manager.ts`, `server/app-docker.ts` |
| How do errors open the right file? | `src/workspace/project-check.ts`, `src/workspace/diagnostics.ts`, `src/workspace/CommandPanel.tsx`, `src/workspace/Workbench.tsx` |

This guide can be adapted into the final project report after its required format is known.
