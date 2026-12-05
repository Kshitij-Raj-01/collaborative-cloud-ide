# Writable runtime files and explicit editor import

Date: 2026-12-04. First bounded slice of mutable runtime files and FR-12 reconciliation.

Update: [per-path conflict resolution](42-runtime-conflict-resolution.md) now adds version comparisons and explicit editor/runtime choices before atomic import; the original no-choice behavior below remains the default.

## Requirements and user flow

In an owned shared workspace, open Runtime, choose Node or Python, enable Writable runtime files, and Start environment. The editor source is copied into a 16-MiB container working filesystem. Commands can create, edit, rename and delete working files; editor documents remain separate until import.

Try a command such as `printf 'created by a command' > generated.txt`, then Stop environment and wait for stopped. Choose Review runtime changes. Review lists create/modify/delete paths and conflicts. Import reviewed changes applies the complete result only if there are no conflicts and the server-saved editor revision still matches the review. Start is blocked until the capture has been imported or explicitly discarded.

If both sides edited a path, import is blocked. Download runtime ZIP to compare the captured version with your editor. Resolve manually, refresh review, or discard the capture with confirmation. There is no automatic overwrite/force button. If you manually make editor text equal to the desired runtime version, a fresh review can accept it. Renames are represented as deletion plus creation; same-path modifications retain file IDs.

Reconnect all editing sessions and wait for synchronization before review. The server cannot know about edits that a disconnected browser has not sent. On reconnection, Yjs merges those edits with the imported update; it does not provide semantic conflict detection for previously unknown offline work. Review is against server-saved text, not an assertion that every browser has acknowledged that revision.

## Acceptance rules

| Requirement | Behavior |
| --- | --- |
| Opt in | Existing read-only environments and Run file jobs keep their behavior |
| Bounded writes | 16-MiB /workspace tmpfs, within the existing 128-MiB container memory limit |
| Host isolation | Root filesystem and /source bind remain read-only; no writable host-source mount |
| Stop capture | Owner stop after completed commands captures text before removal; cancellation/automatic cleanup takes priority |
| Import format | At most 64 live files/folders, 100 KiB per text file, validated 2-MiB JSON snapshot |
| Invalid data | Reject links, hard links, special files, invalid UTF-8, NUL-containing binary text and invalid paths |
| Changes | File create/edit/delete and folder changes; rename is delete plus create |
| Conflict | Compare baseline, captured runtime and current editor; reject same-path divergence and hierarchy/case collisions |
| Stale review | Hash current snapshot; recheck it synchronously at import; changed revision returns 409 |
| Atomic publication | Persist one complete tree/document checkpoint before applying live Yjs deltas |
| History | Imported updates have a separate origin; they are not inserted into a user's local undo stack |
| Retention | Completed captures persist in the environment record across server restarts until import/discard |
| Next start | Seeds from saved editor source after resolution; imported files survive stop/start |

Workspace metadata still counts deleted entries toward the existing 64-entry limit. An import that would exceed that limit is rejected before publication. File-size or capacity failures never partially import the other files.

## HLD and trust boundaries

```mermaid
flowchart LR
  E[Shared editor / Yjs] -->|saved baseline| S[Private server checkpoint]
  S -->|read-only /source| C[Restricted container]
  C -->|initial copy| W[16 MiB writable /workspace]
  W -->|trusted bounded export on stop| R[Private retained capture]
  E --> P[Three-way review]
  S --> P
  R --> P
  P -->|no conflicts + same reviewed revision| A[Atomic server checkpoint]
  A -->|Yjs delta + metadata poll| E
  R --> Z[Owner-only ZIP download]
```

The container never receives the control-plane storage directory or Docker socket. It writes only its tmpfs working copy and existing /tmp scratch. The copy/export design uses the existing Docker exec control path; the [Docker exec reference](https://docs.docker.com/reference/cli/docker/container/exec/) describes working-directory and command execution semantics. The trusted exporter runs by fixed absolute interpreter path with no host shell. Python uses isolated mode. Both exporters walk using open directory descriptors and no-follow file opens, reject nonregular files/hard links, bound reads and check file/directory metadata before and after reads. Output is bounded to 16 MiB with a 10-second control timeout. The server independently validates decoded paths, sizes, identities and hierarchy. No container archive is extracted onto the host.

Capture is intended for completed foreground commands. Cancellation, timeout, output-limit, logout, lease expiry and health/access cleanup take priority over export: they remove the container promptly, retain a visible skipped-capture notice and require owner acknowledgement before the next start. Uncaptured working files are not retained in those cases. A manual Stop while a foreground command is active also skips capture. Background writers can cause capture to fail or produce files from different moments; it is not a filesystem-level atomic snapshot or continuous watcher. Finish writers before stopping. If export fails, the container is still removed, a visible capture error is retained, and the owner must acknowledge/discard it before starting again. Invalid or unsupported files cannot be recovered by the text-only ZIP flow. An already missing/stopped container or failed disk can also prevent capture; the editor source remains intact, but uncaptured tmpfs changes are not durable. This is a bounded text-workspace feature, not dependency-volume persistence.

## LLD and data

The private existing environment.json adds writable, baseline, captured and captureError fields. Baseline and captured hold validated workspace snapshots. Public EnvironmentView projects only writable, pendingChanges and captureError; it never includes captured source in status polling. Command records include a writable flag so historical UI labels sourceHash as Base snapshot, not a claim that later writable command inputs match that initial hash.

| Endpoint | Access | Purpose |
| --- | --- | --- |
| POST environment/start | Owner | Existing runtime/requestId plus optional boolean writable |
| POST environment/stop | Owner | Capture when writable, then cleanup |
| GET environment/changes | Owner | Three-way path review plus generation/revision |
| GET environment/download | Owner | Retained runtime text as ZIP |
| POST environment/import | Owner | Recheck generation/revision/conflicts, publish, resolve capture |
| POST environment/discard | Owner | Resolve capture without changing editor files |

Generation queries bind UI review/download reads to their recorded environment. Session/owner checks run before reads and again after POST bodies. Existing management status remains member-readable. Import/discard require a stopped generation with confirmed cleanup. Capture recovery is attempted before removing a surviving owned writable container after a control-process crash only when its persisted command-active flag is clear. A crash during a command prioritizes removal and records skipped capture.

```mermaid
sequenceDiagram
  participant Owner
  participant API
  participant Env as EnvironmentManager
  participant Store as WorkspaceStore
  participant Peers as Live Yjs documents
  Owner->>API: Review changes
  API->>Env: Compare baseline/runtime/current editor
  Env-->>Owner: Paths, conflicts, generation and revision
  Owner->>API: Import reviewed generation/revision
  API->>Env: Recheck latest editor revision and conflicts
  Env-->>API: Validated merged snapshot
  API->>Store: Prepare tree + minimal text replacements
  Store->>Store: Atomic durable checkpoint
  Store->>Peers: Apply external-origin Yjs deltas
  API->>Env: Resolve retained capture
  API-->>Owner: Updated environment state
```

## Code walkthrough

1. `server/environment-docker.ts`: writable mode changes the existing /workspace bind into read-only /source plus a size-limited tmpfs. A fixed startup command copies source, marks readiness and starts the selected fixed keepalive. Health waits for copy completion. Existing default policy is unchanged. Writable mode defaults off when the runtime dialog is newly mounted; the active environment always displays its accepted mode.
2. `server/runtime-export.ts`: fixed Node/Python walkers reject unsafe file types and bound every read. UTF-8 BOMs are preserved. `server/runtime-files.ts` independently builds a validated text snapshot and retains baseline IDs for matching paths/kinds.
3. `server/environments.ts`: captures before cleanup and during crash recovery, retains baseline/capture privately, blocks a new generation until review resolves, and compares generation plus current revision before returning an import snapshot.
4. `src/workspace/runtime-sync.ts`: pure three-way planner. Unchanged runtime paths leave current editor content alone. Divergent same-path changes and unsafe folder/path outcomes are conflicts. All conflicts block the entire import.
5. `server/workspaces.ts`: builds cloned Yjs documents using existing state, plans prefix/suffix-minimal replacements, writes the complete checkpoint once, then broadcasts only deltas to already loaded documents. Existing same-path IDs are preserved. Deletions use existing tombstone/recovered-buffer behavior; a deleted open buffer can still be downloaded through the editor's recovery flow. Imported formatting can change a whole middle range; this is not a language-aware merge.
6. `server/environment-http.ts` and `server/collaboration.ts`: owner-authorized routes connect revision checks, persistence and live document access. If a response is lost after a successful import, the capture may already be resolved; inspect refreshed status rather than treating it as a new import. A repeated request cannot force a newer generation to change.
7. `src/workspace/RuntimeFileReview.tsx`: shows path actions/conflicts, explicit import/ZIP/discard actions and stale-review errors. `RuntimeControl.tsx` exposes opt-in writable mode and blocks start while review is pending. File-tree polling reveals newly imported paths; Yjs delivers text changes.

## Verification

Model tests cover safe three-way changes, unrelated peer edits, same-path/identity/hierarchy/case conflicts, unsafe paths/binary/size limits, BOM preservation, atomic failed writes, live Yjs publication, independent local undo and offline peer updates. Real Docker tests cover writable Node/Python tmpfs/mount policy, captured edits/additions/deletions, original-source isolation, stale revisions, next-start retention, links/hardlinks/binary/oversized rejection and writable crash recovery. Browser tests cover owner/member permissions, peer visibility, imported-file navigation, preserved undo, generation restart, mobile layout, stale/same-file conflicts, ZIP download and explicit discard. Existing read-only and Python environment regressions remain required.

Run npm run check, npm run build, npm run test:runtime and npm run test:environment. Full CI also checks editor collaboration, accounts, Git, static preview, file jobs and commands.

## Remaining work

Continuous bidirectional file watching, per-file conflict resolution UI, rename identity detection, durable binary/dependency volumes, arbitrary package installation, live terminals and application-server preview remain future slices. This implementation deliberately imports stopped, bounded text captures through an explicit review step.

## Resume update

[Resume captured runtime](45-resume-runtime-capture.md) now starts a new generation from retained text without importing/discarding it. Ordinary fresh starts still require capture resolution. The original editor baseline is preserved through resumes.
