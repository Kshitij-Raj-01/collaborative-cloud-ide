# Standard input for workspace commands

Date: 2026-12-04.

Update: [interactive terminal mode](44-interactive-terminal.md) now provides a separate bounded live PTY option. This document describes finite input mode.

## Requirements and user flow

Open Runtime in an owned shared workspace, start a Node or Python environment and wait for ready. Enter a command, then optionally enter Command standard input before Run command. For example, `cat` prints the supplied input; Python commands using input() and Node commands reading file descriptor zero can consume it too. Shell read works with newline-terminated input.

Input is limited to 2048 normalized UTF-8 bytes. CRLF and CR become LF. No extra newline is added. The command receives the fixed bytes followed by EOF; it cannot ask the browser for later keystrokes. Leave input empty for the existing immediate-EOF behavior. This is pre-supplied, file-backed stdin rather than a PTY or live terminal.

The current command, input, environment generation and request ID are captured together before submission. If the response is uncertain, Retry command resends that exact payload and both fields stay locked until acknowledgement. A successful command leaves the input available for the next run. Reloading or remounting the runtime panel resets the field. Copy command to input recalls only command text, leaving the current stdin field unchanged; saved input is not recalled from history.

Members can read command output but cannot submit input or execute commands. Raw input is not included in command status, history summaries or individual result responses, including owner responses. A program can print input into shared output or write it into runtime files, so this is not a secret-input mechanism.

## Design

```mermaid
sequenceDiagram
  participant Owner
  participant Panel as CommandPanel
  participant API as Command API
  participant Jobs as CommandManager
  participant Docker
  Owner->>Panel: Enter command and optional input
  Panel->>Panel: Normalize/bound input; capture immutable request
  Panel->>API: POST command, generation, requestId, stdin
  API->>API: Owner/session checks and bounded JSON
  API->>Jobs: Start or return accepted command
  Jobs->>Jobs: Persist private input with command record
  Jobs->>Docker: Verified exec with literal command/input argv
  Docker->>Docker: Stage private /tmp input; redirect fd 0
  Docker-->>Jobs: Bounded stdout/stderr and verified exit
  Docker->>Docker: Cleanup temporary input
  Jobs-->>Panel: Shared result without raw stdin
```

| Data/rule | Contract |
| --- | --- |
| stdin | Optional string; undefined means empty; null/nontext rejected |
| Decoded bound | 2048 UTF-8 bytes after LF normalization |
| Command request | Up to 32768 wire bytes for command plus JSON-escaped input |
| Cancel/clear bodies | Existing 4096-byte bound |
| Private storage | Existing _commands/UUID.json gains stdin |
| Public responses | Explicit projection still omits stdin |
| Old checkpoints | Missing stdin defaults to empty |
| Cleanup | Normal completion removes the temporary file; generation removal discards tmpfs on forced cleanup |
| Execution policy | Existing non-root user, no network, read-only root/source or bounded writable mode, 10-second foreground and 64-KiB output limits |

The command/input byte limits are separate. JSON can encode one decoded control byte using six wire bytes, so the combined request bound permits valid fully escaped command/input payloads. Validation occurs before creating a new command job. Accepted request IDs return their original record rather than using changed retry input.

## Code walkthrough

1. `src/workspace/CommandPanel.tsx` reuses runInput and RUN_INPUT_BYTES from the finite file-run input contract. Pending captures normalized stdin together with command, generation and UUID. Validation failure leaves fields editable; uncertain requests retain the captured payload. The owner form shows a UTF-8 byte count and explains shared-output visibility.
2. `server/command-http.ts` bounds the command body, rechecks the owner session after reading it, then passes stdin to CommandManager. Cancel and clear retain smaller request limits.
3. `server/commands.ts` validates new input with the shared validator, persists it privately and passes it only to engine creation. Constructor validation supplies empty input for old records. The existing view projection means raw input never enters shared status/history/detail output. Clear history deletes its record along with captured input.
4. `server/command-docker.ts` keeps the existing verified local Engine IPC transport and exec IDs. Empty input retains the original shell argv. Nonempty input uses a fixed container-side wrapper with separate positional arguments for Base64 data and the original command. No input bytes are interpolated into shell source and no host shell is invoked.
5. The wrapper saves the original umask, creates a private mktemp file under the existing /tmp tmpfs with umask 077, decodes the bounded data and restores the original mask before running the user's shell command with fd 0 redirected to that file. EXIT cleanup removes the file, and the command's exit status is preserved. The input file is a regular seekable file, not a terminal or pipe; EOF and ordinary reads behave as finite input. If staging fails, the wrapper exits 125 before running the user command.

The underlying exec is still non-TTY and AttachStdin false at the Docker transport level: process stdin is supplied inside the container by redirection, not a new interactive socket. This retains the documented [Docker exec API](https://docs.docker.com/reference/api/engine/version/v1.51/) create/start/inspect protocol and separate multiplexed output. Stage files are on container tmpfs, not host storage or the imported /workspace tree.

## Verification

Model tests cover normalized UTF-8 input, type/size rejection before execution, private persistence/projection, immutable retries and restart, literal argv separation and empty-input compatibility. Real Docker tests cover Node/Python Unicode reads, multiple Python input calls, EOF/empty input, shell read, literal shell metacharacters, stderr/nonzero exits, early exit, temporary cleanup, mode 0600, unchanged command umask, cancellation, foreground timeout and output limits. Browser coverage checks invalid input, lost-response payload equality, locked retries, member restrictions, hidden input in all history endpoints, escaped JSON bounds, mobile layout and field reset on reload.

Run npm run check, npm run build, npm run test:runtime and npm run test:commands. Docker Desktop and the existing fixed images are required for integration suites. Existing editor, environment, file-run, preview and source-control CI suites remain required.

## Scope

Live stdin, terminal emulation, PTYs and interactive prompts after launch remain open. Input is captured for one bounded command; it does not change dependency/network policy, source import review or writable capture behavior. Cancellation/timeouts still remove the environment promptly, with the established skipped-capture notice for uncaptured writable changes.
