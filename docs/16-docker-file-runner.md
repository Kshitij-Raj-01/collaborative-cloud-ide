# Docker file execution and immutable source snapshots

Date: 2026-12-01. First M4 execution slice. This guide describes the initial Node file runner; [Python file execution](32-python-file-runner.md) was added afterward. Persistent Node environments and static previews were added in later guides; interactive terminals and dependency installation remain future work.

## Try it

Start Docker Desktop, then prepare the official runtime images:

```sh
npm run runtime:setup
npm run dev
```

Sign in, share a local workspace or open an existing owned workspace, and select a .js, .mjs, .cjs, .ts, .mts, .cts or .py file. Once its editor is synchronized, click **Run file** in the panel beneath the editor. The panel opens to show standard output, standard error, status, exit code and the source-snapshot hash. Owners can stop a run; members can view output but cannot start/stop execution in this first slice.

```ts
const message: string = 'Hello from Docker';
console.log(message);
```

Imports of other source files are supported, for example ./lib/helper.ts when that file is in the workspace. Node 24 uses its built-in [TypeScript type stripping](https://nodejs.org/docs/latest-v24.x/api/typescript.html); it does not type-check, transform TSX, implement tsconfig paths or install dependencies. Syntax errors and nonzero exits appear in stderr/exit status. Python behavior is covered in the [Python guide](32-python-file-runner.md). A server-only Docker image/setup failure appears as a failed run with setup guidance; there is no execution fallback on the host.

## What runs

The server captures its current saved Yjs state and tree before starting work. Every live source file is materialized under data/workspaces/_runs/RUN_ID/source, including unopened files and empty folders. Runtime records live beside that source directory in run.json, not inside the mounted project. The validator is shared with ZIP export and rejects unsafe names, invalid parents/cycles, duplicate identities/paths, missing text and source payloads over 8 MiB. There are at most 64 logical entries.

Each run receives a new source directory. Edits, renames or deletions made while it executes affect a later run. The source is mounted read-only and is never written back into the editor. The snapshot hash includes sorted paths, entry kinds and hashes of UTF-8 bytes. An image ID resolved from the locally installed node:24-alpine or python:3.14-alpine image selected from the saved file path is retained in the run record and used for that execution.

This implements one-way materialization into immutable execution checkpoints. It does not implement a mutable filesystem bridge or external-tool conflict reconciliation. FILES-001 and the full persistent workspace lifecycle remain open.

## Execution policy

| Boundary | Fixed policy |
| --- | --- |
| Runtime | Official node:24-alpine / python:3.14-alpine image selected by file type, resolved to its local image ID before create |
| Process | node -- /workspace/VALIDATED_PATH; argument array, shell disabled |
| User | 1000:1000 |
| Filesystem | Read-only container root and read-only source bind mount |
| Writable scratch | /tmp tmpfs, 16 MiB, noexec and nosuid |
| Network | none; no host ports published |
| Privileges | Drop ALL capabilities; no-new-privileges; Docker's default seccomp remains in effect |
| Limits | One CPU, 128 MiB RAM, no additional swap allowance, 64 PIDs, 128 open files |
| Time/output | Five seconds from attach initiation; 64 KiB combined incoming stdout/stderr bytes |
| Concurrency | One active job per workspace; at most two active jobs in this server instance |

No Docker socket, host home, account store, server workspace JSON or control-plane credentials are mounted. Host environment variables are not copied into the container. Docker configuration follows its [container execution](https://docs.docker.com/engine/containers/run/) and [resource constraint](https://docs.docker.com/engine/containers/resource_constraints/) interfaces. The API accepts file IDs and request IDs, not shell commands, image names, mounts or policy flags.

Docker shares the host kernel. These controls support a trusted local/team alpha and are not a public hostile-tenant execution guarantee. Public hosting still requires the previously documented deployment and isolation gates.

## Lifecycle and recovery

```mermaid
stateDiagram-v2
  [*] --> preparing: owner starts an idempotent request
  preparing --> running: image and container ready
  preparing --> cancelled: access ended or stop requested
  preparing --> failed: setup failure
  running --> stopping: stop / timeout / output limit / logout
  running --> succeeded: exit zero and cleanup confirmed
  running --> failed: nonzero exit or runtime failure
  stopping --> cancelled: explicit stop / access ended
  stopping --> timed_out: wall-time cap
  stopping --> output_limit: output budget reached
  preparing --> interrupted: server crash then recovery
  running --> interrupted: server crash then recovery
```

A UUID requestId is saved with the run. Retrying it in the same workspace returns the existing job; another request while that room is active returns 409. Results and idempotency records survive a server restart until the owner clears history. Clearing history intentionally ends that retry window.

A persisted cleanupPending marker is set before Docker create. A crash after container creation can therefore be reconciled even if the Running update never reached disk. On startup, the manager probes only recorded container names, verifies the per-data-directory ownership label, removes the owned container and marks the run interrupted. Normal terminal status is published after cleanup completes. Containers belonging to another instance/label are never removed.

Logout cancels jobs started by that session. Access is checked again during preparation and periodically during execution; removed members cannot poll new output. Output already delivered to a member cannot be recalled. Graceful server shutdown cancels owned jobs before closing the collaboration server. Abrupt-crash recovery is separately tested with a killed Node child process.

If Docker/cleanup cannot be confirmed, further starts are blocked with a recovery error rather than accumulating unknown containers. Start Docker Desktop and restart the server to retry reconciliation. Control-plane Docker CLI commands have timeouts; a daemon outage can prevent immediate container termination, so the five-second limit is not an unconditional guarantee during an unavailable Docker control plane.

## Retention and API

Latest output is shown per workspace; up to 64 source checkpoints are retained across this server's data directory. Owners can open output and choose **Clear run history** to remove their room's completed snapshots and output. The app asks for confirmation, verifies resolved cleanup paths remain inside the runtime root, rejects symbolic-link targets and refuses active/unconfirmed jobs. Canonical shared files, memberships and browser drafts are not removed. An incomplete checkpoint written during a host filesystem failure may require operator inspection after stopping the server.

| Method | Route | Access |
| --- | --- | --- |
| GET | /api/workspaces/:room/run | Member reads latest output/status and owner capability |
| POST | /api/workspaces/:room/run | Owner sends fileId and UUID requestId; receives 202/job |
| POST | /api/workspaces/:room/run/stop | Owner sends runId; stops that exact job |
| POST | /api/workspaces/:room/run/clear | Owner clears completed run records/checkpoints |

All routes retain cookie/session, exact Origin, JSON and request-body bounds. Runtime routes are disabled in the explicitly isolated legacy editor test mode. Active-file sync is required by the Run button; inactive offline buffers are not merged into the server snapshot. Save/upload code to the shared workspace before expecting it to run.

## Code walkthrough and verification

1. [source.ts](../src/workspace/source.ts) builds validated source entries shared by export and execution. [runs.ts](../server/runs.ts) materializes them, records jobs and controls lifecycle/cleanup.
2. [docker.ts](../server/docker.ts) owns fixed Docker arguments, image inspection, attach and ownership-checked removal. Project code is only executed by the container's fixed Node/Python interpreter.
3. [run-http.ts](../server/run-http.ts) verifies owner/member permissions before touching runtime state. [collaboration.ts](../server/collaboration.ts) connects session revocation, expiry checks and graceful shutdown.
4. [RunPanel.tsx](../src/workspace/RunPanel.tsx) polls status, shares output, guards overlapping requests and reuses a start request ID after an uncertain network error. Source and output are rendered as text, not HTML.

Run npm run check, npm run build, npm run test:browser and npm run test:auth for existing checks. Run `npm run runtime:setup -- --all`, npm run test:runtime and npm run test:runtime:browser for the real Docker layers. CI now runs all of them on Ubuntu. Unit/model tests use a fake engine to verify state, retry, preparation-cancel, concurrency, UTF-8 decoding, output/time limits and scoped cleanup. Real Docker tests inspect configured mounts/resources, verify non-root execution and TypeScript imports, blocked source writes, absence of a host-only environment variable, nonzero exits, stop, timeout, output limits and recovery after a killed server process. Browser tests cover owner execution, member-only output, denied starts/reads, logout cancellation, retries and clearing history. Desktop/mobile output layouts were inspected.

## Concurrent cleanup

Cancellation can finish the Docker attach stream while container removal is still pending. The completion path then also needs cleanup. RunManager now shares one in-flight removal promise per job across cancellation, completion and recovery, preventing competing removals from falsely reporting unconfirmed cleanup and blocking later jobs. Real removal failures still block execution; a finished/rejected promise is cleared so a later cleanup can retry. The held-removal model regression explicitly reproduces the attach/removal overlap, verifies one removal call and confirms a subsequent run succeeds.
