# Architecture: custom editor, HLD, LLD and flows

Revised 2026-11-29. Accepted strategy: our own editor plus Yjs, per [ADR 0002](adr/0002-custom-editor-yjs.md). No prebuilt editor engine. Components below are proposed, not implemented.

## High-level design

```mermaid
flowchart TB
  A[Browser A: our React editor] <--> Sync[Authenticated collaboration server]
  B[Browser B: our React editor] <--> Sync
  A --> API[Express control API]
  B --> API
  API --> DB[(PostgreSQL metadata and Yjs checkpoints)]
  Sync --> DB
  Sync <--> Bridge[Filesystem synchronization bridge]
  Bridge <--> Files[(Persistent project volume)]
  API --> Agent[Restricted runtime orchestrator]
  Agent --> Runtime[Docker project environment]
  Runtime <--> Files
  A --> Gate[Authorized terminal and preview gateway]
  B --> Gate
  Gate --> Runtime
```

Use one collaboration server initially. Hocuspocus is the candidate transport/persistence host, subject to version verification. Redis scaling is deferred. Each text file has a stable ID and its own Y.Doc/Y.Text; path changes do not change document identity. No browser is a permanent host.

## Low-level editor design

```mermaid
flowchart LR
  Input[Native textarea input and selection] --> Controller[Input and command controller]
  Controller --> Adapter[Document adapter: replace range]
  Adapter --> Text[Y.Text in Y.Doc]
  Text --> Projection[Observed text and selection projection]
  Projection --> Input
  Controller --> Undo[Origin-scoped Y.UndoManager]
  Undo --> Text
  Text <--> Provider[Collaboration provider]
  Provider <--> Server[Document authorization and sync]
  Input --> Presence[Relative-position presence adapter]
  Presence <--> Provider
```

| Module | Responsibility |
| --- | --- |
| DocumentAdapter | Read, replace range, observe deltas, undo/redo and dispose. One canonical Y.Text, including in local mode. |
| InputController | Translate browser input into bounded range changes; handle selection, paste, IME, keyboard commands and history events. |
| SelectionAdapter | Convert textarea UTF-16 offsets to stable shared positions; map selections after remote edits. |
| HistoryController | Track only this editor's local origin; group typing and split at meaningful command boundaries. |
| CollaborationProvider | Connect, reauthorize, synchronize and clean up listeners; transport origin is distinct from local editing. |
| FileService | Stable IDs, tree metadata, path validation and deletion tombstones. |
| PersistenceService | Store encoded shared state with revision checkpoints; report durability accurately. |
| FilesystemBridge | Materialize shared text, detect external writes, suppress self-generated events and expose conflicts. |

Avoid a React-controlled full-value replacement on every remote update. Preserve focus/selection, avoid input-observer feedback loops, and handle composition explicitly. Start with bounded documents rather than prematurely implementing a rope or piece table alongside Yjs. Browser selection offsets and grapheme-aware commands require distinct treatment.

## Input and undo contract

```mermaid
sequenceDiagram
  participant U as Developer
  participant I as Input controller
  participant D as Y.Text / local history
  participant S as Sync server
  participant B as Other editor
  U->>I: Replace selected range
  I->>D: Transaction with local origin
  D-->>I: Text delta and selection update
  D->>S: Binary update
  S->>B: Remote update
  B->>B: Apply without adding to local undo
  U->>I: Undo
  I->>D: Selective undo
  D->>S: Synchronize resulting operation
  S->>B: Apply undo update
```

Undo is per editor session, not a document snapshot or guaranteed persisted history. An overlap can yield surprising but convergent text; do not promise intention preservation. Native browser undo and application history must not both execute. A later file restore is an explicit shared change.

During IME composition keep native composing input stable. Before enabling network composition, implement and test mapping the local composing range through remote updates and applying the final intent without resetting the shared document. If that is not correct, the feature is not complete; do not silently drop incoming changes.

## File authority and persistence

Live open text is represented by the collaboration server's Yjs state. Metadata and encoded checkpoints live in PostgreSQL. Runtime files are a materialized representation for tools and execution; external tools can also write them. This is a reconciliation boundary, not two independent last-writer-wins authorities.

- Opening: authorize membership, obtain stable file ID, load persisted shared state, synchronize and bind input.
- Saving: serialize checkpoint/filesystem writes per file and report which revision is persisted/materialized.
- External write without unsaved divergence: import as a server-origin transaction after base-revision validation.
- External write with divergence: retain both current shared content and external content, show an explicit resolution state. Do not silently replace either.
- Resolution: compare-and-set against the reviewed revision; stale resolution choices refresh. Applying a resolution is a new shared transaction.
- Self-generated filesystem changes: suppress using revision/content hashes and serialized bridge operations; do not rely on timestamps alone.
- Rename/delete: update metadata transactionally, serialize filesystem actions and reject stale writes to tombstoned IDs.
- Recovery: PostgreSQL checkpoints and filesystem writes are not one atomic transaction. Persist checkpoint and pending materialization state, write file atomically, then record completion. Reconcile pending work after crash and detect unexpected disk changes before replay.

Save states distinguish local-only, synced, checkpoint persisted, materializing, saved-to-runtime and failed. Running tools must use a flushed filesystem checkpoint or explicitly show pending changes. Abrupt crashes can lose unacknowledged edits; no zero-loss claim.

## User flow

```mermaid
flowchart TD
  Start[Open project] --> Auth{Session and membership valid?}
  Auth -->|No| Deny[Sign in or access denied]
  Auth -->|Yes| Tree[Load file tree]
  Tree --> Open[Open stable file ID]
  Open --> Sync[Synchronize and bind native input]
  Sync --> Edit[Edit and selectively undo]
  Edit --> Save[Checkpoint and materialize revision]
  Save --> Run[Start authorized runtime command]
  Run --> Preview[Open protected application preview]
  Edit --> Disconnect[Disconnected]
  Disconnect --> Reauth[Reauthorize and resynchronize]
  Reauth --> Sync
```

## Control plane and runtime lifecycle

Keep SessionService, ProjectPolicy, InvitationService, WorkspaceService, RuntimeAdapter, lifecycle reconciler, gateway grants and metadata-only audit. Current membership is checked on REST and document/terminal/preview connections; revocation closes established connections.

```mermaid
stateDiagram-v2
  [*] --> STOPPED
  STOPPED --> STARTING: idempotent start
  STARTING --> RUNNING: health confirmed
  STARTING --> FAILED: timeout
  RUNNING --> STOPPING: stop
  RUNNING --> FAILED: runtime lost
  STOPPING --> STOPPED: exit confirmed
  STOPPING --> FAILED: cleanup failure
  FAILED --> STARTING: reconcile and retry
  FAILED --> STOPPING: cleanup
```

Only the local agent can control Docker. No orchestration socket or control-plane credentials in project environments. Configure CPU/RAM/PID limits after measuring the host. Each terminal has an authorized owner/session and explicit sharing policy; PTY execution remains inside the runtime.

Preview applications use an origin separate from platform UI and scoped session exchange. Route only registered runtime/port combinations, never arbitrary URLs. Support authorized HMR WebSocket upgrades. Filesystem and runtime services validate paths, permissions and bounded requests.

## Delivery boundary

M1 is a loopback single-user editor with no command execution. M2 adds local collaboration proof without claiming production authorization. M3 introduces identity, files and persistence; M4 adds isolated execution and preview. Never expose development experiments as a public execution service.

## References

- [Selective undo and origins](https://docs.yjs.dev/api/undo-manager)
- [Browser composition events](https://developer.mozilla.org/en-US/docs/Web/API/Element/compositionstart_event)
