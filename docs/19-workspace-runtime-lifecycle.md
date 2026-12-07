# Workspace runtime lifecycle: bounded Node environments

Date: 2026-12-02. This slice supplies owner-controlled start/stop, real Node readiness, persistent lifecycle records and source snapshots. It prepares the runtime for later terminal and application-server integration; the primary process remains an idle Node health anchor. Non-interactive child commands are now connected through the [command feature](20-workspace-commands.md).

Update 2026-12-07: Node/Python profiles, a bounded interactive terminal, React/Node app previews, cached npm registry dependencies and saved-code live reload have since been added. See [the app dependency and live reload guide](63-app-dependencies-and-live-reload.md) for the current workflow. The original slice description below remains as its historical design record.

## Try it

Start Docker Desktop, prepare the image once with `npm run runtime:setup`, then run `npm run dev`. Sign in and open a shared workspace. Choose **Runtime** beside Source control, then **Start environment**. Its status changes from starting to ready only after Docker reports the Node health check as healthy. Members can inspect the same status; only the owner sees start/stop controls.

The dialog shows file count, source hash, start time and session expiry. Close the dialog to keep editing. **Stop environment** removes that container and preserves shared files and the source snapshot. Starting again captures the latest server-saved files into a fresh generation. Pending/offline browser edits are not included until they reach the server. Empty workspaces are supported.

Run file remains a separate five-second execution job; it does not run in this environment yet. The static HTML/CSS preview is also independent. Bounded owner commands now use this environment. Interactive stdin/PTY, dependency installation, writable project files, persistent app serving/routing and HMR remain open.

## Acceptance contract

| Requirement | Implemented behavior |
| --- | --- |
| Owner lifecycle | Start, readiness, stop and failure are real Docker state, with asynchronous 202 responses |
| Member access | Authenticated members read status; owner-only writes; removed members/outsiders cannot poll |
| Idempotency | Last 64 operation UUIDs per room survive restart; repeating a start returns current state without creating another generation |
| Stale stop protection | Stop carries the generation UUID; an old stop cannot terminate a later generation |
| Source retention | Server-saved text and empty folders materialize into a read-only snapshot; stop/recovery never writes back into Yjs |
| Recovery | Persist cleanup intent before create; verify ownership and remove recorded containers after a control-process crash |
| Limits | One active generation per room; two active environments; 32 room records; 15-minute lease from start |
| Session lifecycle | Starting or bound command-session logout, access loss, lease expiry and graceful shutdown stop its environment |
| Failure | Unconfirmed cleanup/status persistence blocks new starts and provides recovery guidance |

The lease is not extended by polling, repeated starts or another owner session opening the dialog. Closing a tab/dialog does not end it. Explicitly stopping and starting creates a new lease and source snapshot. A repeated start while starting/ready observes that generation; a new start while stopping receives 409. A retry for a retired generation returns its stopped/current state and does not resurrect it. Idempotency records form a sliding window of 64 operations, not an unlimited retry archive.

## High-level design

```mermaid
flowchart LR
  Browser[Runtime dialog] --> API[Origin + session + room authorization]
  API --> Manager[Environment manager]
  Manager --> State[Atomic environment JSON]
  Manager --> Source[Read-only source checkpoint]
  Manager --> Docker[Private Docker CLI adapter]
  Docker --> Node[Bounded idle Node container + health check]
  Timer[Health / lease / access reconciliation] --> Manager
  Logout[Session revocation + shutdown] --> Manager
```

[environment-http.ts](../server/environment-http.ts) accepts room-scoped requests. [environments.ts](../server/environments.ts) captures and validates source, persists generations, orchestrates Docker, checks health/access and owns cleanup. [environment-docker.ts](../server/environment-docker.ts) uses fixed argument arrays with shell disabled on the host. The health command is a fixed trusted command inside the container. [RuntimeControl.tsx](../src/workspace/RuntimeControl.tsx) provides the native modal, polling, explicit controls and retry IDs.

## Lifecycle flow

```mermaid
stateDiagram-v2
  [*] --> starting: owner starts a new generation
  starting --> ready: running + healthy Node probe
  starting --> stopping: stop / logout / server shutdown
  starting --> failed: setup or readiness failure, cleanup attempted
  ready --> stopping: stop / lease / access loss / health loss
  stopping --> stopped: owned container removal confirmed
  stopping --> failed: cleanup could not be confirmed
  stopped --> starting: fresh request captures saved source
  failed --> starting: fresh request after confirmed cleanup
  starting --> stopped: startup recovery after crash
  ready --> stopped: startup recovery after crash
```

The manager persists cleanupPending before Docker create, covering a crash between create and readiness publication. It publishes ready only after inspecting a running, healthy container. Startup checks get a 15-second readiness window after Docker start; each Docker CLI call independently has a 10-second control timeout. Failures attempt ownership-checked removal before publishing a terminal state. A failed metadata write must not suppress stop/cleanup; that case has a regression test. A Docker create error is treated conservatively as uncertain allocation: cleanup is attempted, the durable marker is retained, and further starts are blocked until the operator checks that Docker has settled and restarts the server to reconcile. A quick not-found response after a failed create is not treated as proof that a late create cannot appear.

Every start receives a new generation/container name. Stop includes that exact generation. Replaying a previously recorded stop returns current state; a new request targeting an older generation gets 409. These rules prevent delayed HTTP retries from stopping a replacement environment.

## Persistence and data fields

Storage is data/workspaces/_environments/ROOM/environment.json plus source/. JSON uses write/flush/rename replacement. Source replacement occurs only after the previous generation is inactive and cleanup is confirmed. Resolved recursive-cleanup paths must remain under the environment root; symlink targets are rejected. Logical file paths reuse the existing 64-entry/8-MiB workspace source validator.

| Field | Purpose/exposure |
| --- | --- |
| room, generation | Stable room and current generation; generation is an internal API correlation/stop target |
| status | starting, ready, stopping, stopped or failed |
| createdAt, updatedAt, expiresAt | UTC lifecycle timestamps; browser displays local time |
| sourceHash, fileCount | SHA-256 snapshot identity and live-file count |
| error | Human-readable stop/failure/recovery explanation |
| cleanupPending | Private durable cleanup intent set before creating Docker resources |
| imageId | Private resolved local image ID used by this generation |
| requestedBy | Private starting owner ID |
| operations | Last 64 start/stop IDs, actions, generation, actor ID and timestamps; private bounded correlation history |

Session hashes and authorization callbacks live in memory, never in environment JSON or public status. Lifecycle operations record identity/correlation metadata, not source text or tokens. The public view exposes only status/source summary and owner capability; no host paths, operation ledger or Docker credentials.

On graceful shutdown the server drains Git work, stops file jobs and removes environments before exiting. On abrupt restart, the manager reconciles only recorded names with the matching per-data-directory label. Sources and canonical workspace JSON survive; running processes are not automatically resumed. Explicit start is required, so replayed requests cannot unexpectedly restart code. One collaboration-server process must own each data directory.

If cleanup cannot be confirmed, start Docker and restart the server to reconcile. If disk writes failed, repair storage first. Never delete records to bypass recovery. Docker/host outages or suspended event loops can delay lease enforcement and termination; the lease is a local control-plane policy, not an unconditional kill guarantee. Power-loss durability and operator disk quotas remain broader deployment concerns.

## Fixed Docker policy

| Setting | Value |
| --- | --- |
| Image | Locally prepared node:24-alpine, resolved to image ID |
| Source | Read-only /workspace bind; platform state is outside the mount |
| Process | Idle Node timer; readiness probe starts Node and exits zero |
| Identity | 1000:1000, init enabled, ALL capabilities dropped, no-new-privileges |
| Network | none; no published ports |
| Filesystem | Read-only root; /tmp tmpfs 16 MiB, noexec/nosuid |
| Resources | One CPU, 128 MiB RAM/no extra swap, 64 PIDs, 128 open files |
| Logs | Local driver, 1-MiB size/one file, compression disabled |

No host home, account store, Docker socket or control-plane configuration is mounted; host environment variables are not forwarded. Docker's [create/health options](https://docs.docker.com/reference/cli/docker/container/create/) and [local logging options](https://docs.docker.com/engine/logging/drivers/local/) define the underlying controls. Ownership checks precede removal, and tests verify that a wrong instance cannot remove a healthy container.

These two environment slots are separate from the two existing file-job slots: the server can own up to four containers across both features. Containers share the host kernel; the existing trusted local-team alpha boundary remains. This feature does not enable public untrusted execution or relax deployment gates.

## API

| Method | Route | Access/result |
| --- | --- | --- |
| GET | /api/workspaces/:room/environment | Member: current environment, recovery state, owner capability |
| POST | /api/workspaces/:room/environment/start | Owner: UUID requestId; returns 202/current generation |
| POST | /api/workspaces/:room/environment/stop | Owner: UUID requestId + generation; returns 202/current state |

The existing exact-Origin gate, HttpOnly session cookie, no-store JSON and 4-KiB body bound apply. Legacy unauthenticated editor-test mode cannot manage environments. Denied member writes/outsider reads use the existing 404 permission contract; anonymous reads receive 401. Stale/action-reused IDs return 409, active/count caps 429, invalid requests 400 and recovery blocks 503. Client retries keep the same action/request/generation after uncertain responses.

The dialog polls every 750 ms while open, clears displayed metadata/controls on a failed status read, and recovers after connectivity returns. This is best-effort UI cleanup; previously delivered information cannot be recalled. Authorization is checked again during asynchronous startup and periodically while ready, independently of the dialog.

## Code walkthrough and verification

The key learning is separation between desired action, persisted operation identity and observed Docker health. An HTTP success means the lifecycle request was accepted, while ready means Node passed a real probe. Generation IDs prevent stale actions; durable cleanup intent makes partial startup recoverable. Shared files remain the canonical model, so lifecycle operations do not mutate undo history or overwrite concurrent edits.

- `npm run check`: model/type/document checks. Environment cases cover frozen source, repeats, stale stops, cancellation, capacity, partial failures, cleanup failure, lease/session revocation, failed status writes, failed idempotency writes and shutdown retention.
- `npm run test:runtime`: existing three real file-job tests plus two real environment tests. They inspect health/resources/mounts, verify non-root read-only source and no host-only environment variable, reject wrong ownership, preserve/reload files across stop/start, drain shutdown and recover a killed child controller.
- `npm run test:environment`: fresh servers on 5184/23144 verify owner/member UI, denied access, empty workspaces, retries, source refresh, stop/start, logout cleanup observed by a second owner session, member removal, connection recovery and desktop/mobile layout.

CI runs these alongside the existing editor, account, Git and static-preview suites. Terminal/PTY access, command supervision inside this environment, app-serving previews, writable filesystem reconciliation and persistent installed dependencies remain future work. RUNTIME-001 remains open for the complete interactive development environment.
