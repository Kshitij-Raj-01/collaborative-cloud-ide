# Workspace commands and shared output

Date: 2026-12-02. This feature depends on the workspace lifecycle in PR #5. It adds owner-only non-interactive shell commands inside that existing Docker environment. It is not an interactive PTY/terminal emulator and does not enable network access, mutable source or application previews.

## Try it

Start Docker Desktop, prepare the image with `npm run runtime:setup`, then run `npm run dev`. Open a shared workspace, choose **Runtime**, start the environment and wait for ready. Enter a **Workspace command**, then choose **Run command**:

```sh
pwd
ls
node main.ts
```

Only the owner runs or cancels commands. Members see the same command text, output and status. stdout/stderr are separate and the exit code is verified from Docker. Each command starts in /workspace; cd/export changes do not carry into the next shell. Source files are the frozen snapshot captured at environment start. Stop and start the environment again to include newer shared edits.

/tmp is writable and lasts for that environment generation:

```sh
printf saved > /tmp/example
cat /tmp/example
```

Workspace source and the container root stay read-only. Source-write attempts fail instead of silently changing Yjs files. Network-dependent package installation and interactive programs are unsupported in this slice. stdin is closed, TTY is false, and output is displayed as text without interpreting terminal escape sequences or HTML.

## Requirements and acceptance

| Item | Contract |
| --- | --- |
| Execution | Owner command, fixed /bin/sh -c inside the current ready container; never a host shell |
| Output | Live member-visible stdout/stderr, streamed to the server and polled every 500 ms while the dialog is open |
| Result | Docker exec ID and container ID are checked; success requires a verified non-running exec and integer exit code |
| Limits | 2048 UTF-8 command bytes, 10-second foreground/verification budget, 64 KiB combined incoming output |
| Capacity | One active command per room, two active commands globally, 64 retained command records |
| Cancellation | **Stop command & environment**, timeout or output cap removes the entire generation |
| Retry | A persisted request UUID returns its existing command; it does not run it again, even after restart |
| Cleanup | Unconfirmed cleanup retains a durable marker, blocks starts and prevents history deletion |
| Files | Canonical shared files/undo are untouched; successful commands can keep scratch files in /tmp |
| Access | Current session/owner checks before acceptance, during preparation and while active |

Nonzero program exits are ordinary failed commands and leave a healthy environment available. Unknown transport/exit results trigger environment cleanup rather than claiming success. Stale cancellation addresses the original command ID and generation, so it cannot kill a later command or replacement environment.

The ten-second budget covers the foreground exec and exit verification. A shell can deliberately detach a process with redirected output; that process remains bounded by the environment's CPU/RAM/PID limits and 15-minute lease. Cancellation/stop removes all processes in the generation, including detached descendants. This implementation does not claim per-command process-group isolation.

## High-level design

```mermaid
flowchart LR
  Owner[Owner command form] --> API[Origin + session + owner checks]
  API --> Jobs[Command manager + durable request ID]
  Jobs --> Environment[Ready generation + session guards]
  Jobs --> IPC[Private local Docker IPC client]
  IPC --> Exec[Create exec / start stream / inspect exit]
  Exec --> Decode[Docker frame parser + UTF-8 decoder + byte cap]
  Decode --> Members[Shared output polling]
  Jobs --> Stop[Generation-specific whole-environment stop]
```

The Docker socket is available only to the control plane. The browser receives a narrow room-scoped API, not a Docker proxy. Callers cannot choose a container ID, user, working directory, Docker socket, network, mount or image. The backend derives the target from the authorized ready generation and verifies its ownership label and health again through Docker before creating an exec.

## Request and lifecycle flow

```mermaid
sequenceDiagram
  participant Browser
  participant API
  participant Jobs
  participant Docker
  Browser->>API: POST command + generation + requestId
  API->>API: Check Origin/session/owner/body bounds
  API->>Jobs: Accept or return recorded request
  Jobs->>Jobs: Persist preparing record
  Jobs->>Docker: Inspect owned healthy container; create exec
  Jobs->>Jobs: Persist exec/container IDs and cleanup intent
  Jobs->>Docker: Start exec without stdin or TTY
  Docker-->>Jobs: Multiplexed stdout/stderr
  Browser->>API: Poll latest command
  Jobs->>Docker: Inspect exec exit after stream ends
  Jobs->>Jobs: Persist verified result
  Note over Jobs,Docker: Cancel/timeout/unknown result stops the whole environment
```

```mermaid
stateDiagram-v2
  [*] --> preparing
  preparing --> running: exec created, ownership/access checked, intent saved
  preparing --> stopping: cancel/access ended
  running --> succeeded: verified exit zero
  running --> failed: verified nonzero exit or infrastructure failure
  running --> stopping: cancel/time/output/access/environment ended
  stopping --> cancelled: explicit stop + confirmed removal
  stopping --> timed_out: budget reached + confirmed removal
  stopping --> output_limit: byte cap reached + confirmed removal
  stopping --> failed: termination unconfirmed
  preparing --> interrupted: restart + environment reconciled
  running --> interrupted: restart + environment reconciled
```

A normal shell exit does not prove every detached child has exited. Therefore every executing session is bound to the environment until it stops. A generation keeps up to 16 command-session guards plus its starting-session guard in memory. Logout/access expiry of any bound session stops the entire generation even if its command completed and history was cleared. These guards are not serialized; startup always reconciles/removes previously active environments before recovering commands.

Graceful shutdown rejects new commands, drains/cancels active command work, then shuts down environments and the other services. Abrupt restart never reruns active commands: after environment reconciliation they become interrupted, or failed with recovery guidance if removal was not confirmed. An in-flight authorized start can race with revocation, so revocation terminates the generation rather than assuming that aborting an HTTP connection killed its processes.

## Docker transport and output decoding

[command-docker.ts](../server/command-docker.ts) connects through the selected local Docker Unix socket or Windows named pipe. It resolves the CLI context and explicit DOCKER_HOST/DOCKER_CONTEXT precedence; TCP/SSH/remote contexts are rejected. Keep one fixed local Docker context while the server owns resources.

The Engine API creates an exec instance, starts its stream and exposes inspectable completion state. This avoids treating a lost CLI connection as proof of a command's exit. With TTY disabled, each output frame has an eight-byte header: stream number, three reserved bytes, and a big-endian payload length. The parser handles fragmented headers/payloads incrementally and validates stream/frame bounds. StringDecoder preserves UTF-8 across byte chunks. The output cap counts incoming payload bytes, not JavaScript string length.

Control-plane JSON requests have five-second timeouts and bounded responses. The stream has a 20-second hard control timeout in addition to the ten-second job budget. Timeout/cancel completion includes environment-removal verification, so a stopping status can remain visible while Docker cleanup or transport shutdown finishes. A Docker/host outage can prevent prompt termination; the app reports uncertainty and requires recovery instead of promising an unconditional kill guarantee.

Primary references: [Docker exec/start](https://docs.docker.com/reference/api/engine/version/v1.57/operations/ExecStart/), [exec inspection](https://docs.docker.com/reference/api/engine/version/v1.57/operations/ExecInspect/), [stream framing](https://docs.docker.com/reference/api/engine/version/v1.49/) and [Node IPC paths](https://nodejs.org/api/net.html#ipc-support).

## Persistence and API data

Each command is stored outside source mounts under data/workspaces/_commands/COMMAND_ID.json, using write/flush/rename replacement. Completed output is persisted; active output is kept in memory and can be lost after a crash. A persisted preparing/running record still prevents automatic re-execution after a lost response or restart.

| Field | Purpose |
| --- | --- |
| id, room, generation, sourceHash | Command identity and exact source/environment association |
| command, stdout, stderr | Member-visible submitted text and captured output |
| status, createdAt, finishedAt, exitCode, error | Observed lifecycle/result |
| requestId, requestedBy | Private retry correlation and actor ID |
| exec.id, exec.containerId | Private Docker correlation, saved before start |
| sequence | Private per-room ordering independent of clock ties |
| stopId, cleanupPending | Private stop request and unconfirmed-termination marker |

Session hashes/callbacks remain in memory. The latest command stays live; a history selector opens earlier original results and lets the owner copy command text back into the input without executing it. See [shared command history](21-command-history.md). The service retains up to 64 records. **Clear command history** removes only that room's completed, confirmed records and ends their retry window. The app confirms this consequence, refuses active/unconfirmed cleanup, verifies file paths/symlink policy and leaves shared files, environment and session guards intact.

| Method | Route | Access/result |
| --- | --- | --- |
| GET | /api/workspaces/:room/commands | Member: latest output/result, recovery state, owner capability |
| POST | /api/workspaces/:room/commands | Owner: command + generation + requestId; 202/current command |
| POST | /api/workspaces/:room/commands/cancel | Owner: commandId; 202, stops that active command and its environment |
| POST | /api/workspaces/:room/commands/clear | Owner: clears completed history after confirmation |

Existing no-store JSON, exact Origin, HttpOnly session, 4-KiB body bounds and legacy-mode restrictions apply. Member writes/outsider reads use 404; anonymous reads use 401. Busy/stale/active-clear conditions use 409, caps 429, invalid input 400 and recovery blocks 503. Output/commands are shared project data; this is not a credential-entry surface or secret vault.

## Proxy isolation and local startup

Docker can automatically populate container proxy variables from client configuration, which may include operator credentials. [container-policy.ts](../server/container-policy.ts) explicitly blanks both cases of the five supported proxy variables for file jobs and environments. The command adapter also rejects an older environment containing nonempty proxy variables and asks for a restart. This protects PID 1 and its descendants; merely blanking the exec child would leave /proc/1/environ readable. The real test uses a temporary Docker client configuration, never the operator's config. See [Docker's proxy documentation](https://docs.docker.com/engine/cli/proxy/).

Windows/WSL may reserve low ports, including the former test backend ports. Isolated browser suites now use 23135/23136/23138/23140/23142/23144/23146, retaining their separate frontend ports and data directories. These backend ports also sit below the [default Linux ephemeral client-port range](https://docs.kernel.org/networking/ip-sysctl.html#ip-variables), 32768–60999. A GitHub Actions run failed at backend startup with EADDRINUSE on the former port 43142; moving the test listeners below that range avoids collisions with default automatic client-port allocation. An explicitly occupied test port still fails startup. [dev.mjs](../scripts/dev.mjs) preflights the normal launcher: preferred backend 1234 falls back to 43134 only on an OS permission/reservation error, and both services receive the same selected URL. It fails on occupied or explicitly configured invalid/blocked ports rather than reusing an unknown service. Normal paired development always enables accounts. `node scripts/dev.mjs --check` validates availability without starting servers. Standalone dev:sync keeps its configured/default port; use the paired launcher or explicit matching environment variables.

## Code walkthrough and verification

1. [commands.ts](../server/commands.ts) owns acceptance, durable IDs, limits, UTF-8 capture, verified results, cancellation, retention and recovery.
2. [command-docker.ts](../server/command-docker.ts) implements local IPC, narrow exec requests and stream decoding; project script text is sent inside Docker, never into a host-shell command.
3. [environments.ts](../server/environments.ts) supplies generation fencing and persistent-in-memory execution-session guards.
4. [command-http.ts](../server/command-http.ts) applies ownership/body rules; [CommandPanel.tsx](../src/workspace/CommandPanel.tsx) handles polling, uncertainty-safe retries, text rendering and clear/cancel controls.

Run `npm run check`, `npm run build`, `npm run test:runtime` and `npm run test:commands`. The command browser suite uses fresh services on 5186/23146. Existing editor/account/Git/preview/environment suites remain in CI and were checked after the port migration.

Model cases cover byte-fragmented frames, truncation, UTF-8, persisted retries, verified exits, active-work exclusion, cancel/time/output bounds, failed cleanup, history safety and session revocation after history clearing. Real Docker cases verify actual exits/output, scratch retention, complete cancellation, configured-proxy isolation including PID 1, foreground timeout/output limits, and recovery after killing a controller during an active command. Browser cases cover owner/member permissions, live shared output, unchanged editor source, mobile/desktop layouts, stale cancellation, lost-response retry without duplicate side effects, literal HTML output, removed-member reads, clear semantics and background-session logout.

This teaches process vs transport completion, framed streams, generation fencing, authorization over detached work, idempotency, and failure-aware cleanup. Interactive stdin/PTY, terminal emulation, writable filesystem reconciliation, dependencies, app serving and preview routing remain future work. RUNTIME-001 remains open for that full environment.

## Finite input update

Commands now support pre-supplied bounded stdin; see the [workspace command input guide](43-workspace-command-input.md). Live keyboard input and a PTY remain deferred.
