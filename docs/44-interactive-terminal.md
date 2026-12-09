# Bounded interactive workspace terminal

Date: 2026-12-04. First live PTY slice of FR-07.

## Requirements and user flow

Start a Node or Python environment, enter a command in Runtime, enable Interactive terminal mode, then choose Run command. To open a shell use `/bin/sh -i`; to run an input-driven Python script use `python -u main.py`. Wait for Input connected, click the terminal and type. Enter submits a line; Ctrl+C sends an interrupt character and Ctrl+D sends the terminal EOF character. Mobile buttons expose those control keys too.

A shell retains its directory and shell state within that one command session. `cd /tmp` affects later lines in that shell, unlike separate finite commands. `exit` ends the shell. Normal exit or a foreground Ctrl+C that ends the initial command leaves the environment available. In an interactive shell, Ctrl+C normally interrupts only its current foreground job; the shell can keep running. Stop command & environment always removes the whole generation.

Interactive sessions are limited to 10 minutes from execution start, two minutes without input or output, 512 KiB combined PTY output, 64 KiB input and 4096 input batches. The environment still has its 15-minute lease and existing memory/CPU/process/no-network policy. Finite commands keep their 10-second limit and pre-supplied input. Interactive mode ignores the retained finite input field and submits empty initial stdin; the server rejects combining nonempty initial input with interactive mode.

Only the owner session that started a terminal can send input or resize it. Other sessions, including another login for the same owner account, receive read-only output. Members cannot start/control/resize. Output and terminal history are shared with members; PTY echo can expose typed input. Treat it as shared project output, not a secret-entry channel.

## Architecture

The editor remains our own native-input/Yjs implementation. Terminal display is provided by pinned @xterm/xterm 6.0.0 and @xterm/addon-fit 0.11.0, loaded lazily when an interactive result is shown. Our server implements the Docker PTY connection, command lifecycle, session checks, input receipts and bounded HTTP controls. No host PTY or host shell is opened.

```mermaid
sequenceDiagram
  participant Owner
  participant UI as Lazy xterm display
  participant API as Command HTTP API
  participant Jobs as CommandManager
  participant Docker as Local Docker Engine
  Owner->>API: Start command with interactive true
  API->>Jobs: Require owner and capture generation/session
  Jobs->>Docker: Create exec (TTY and stdin attached)
  Jobs->>Docker: Start via local IPC with HTTP upgrade
  Docker-->>Jobs: 101 upgraded raw PTY stream
  Jobs-->>UI: Poll bounded raw output and inputReady
  Owner->>UI: Keystrokes / paste / control character
  UI->>API: Bounded input batch with fresh message ID
  API->>Jobs: Recheck owner, starting session and generation
  Jobs->>Jobs: Persist pending receipt hash before write
  Jobs->>Docker: Write UTF-8 to owned upgraded socket
  Jobs->>Jobs: Persist delivered receipt
  Jobs-->>UI: Input byte acknowledgement
  UI->>API: Debounced bounded resize
  API->>Docker: Resize verified exec
  Docker-->>Jobs: EOF / process exit
  Jobs->>Docker: Verify exit with exec inspect
```

| Endpoint/data | Contract |
| --- | --- |
| POST commands | Optional interactive boolean; defaults false |
| GET commands | inputReady true only for the starting session of the current connected terminal |
| POST commands/input | commandId, UUID messageId and nonempty data up to 2048 UTF-8 bytes |
| Input limits | 8192 bytes and 512 unique batches per terminal, one in-flight batch |
| POST commands/resize | commandId, integer columns 10–240 and rows 5–80 |
| Resize limits | At most one changed size per 100 ms; identical dimensions are no-ops |
| Public result | interactive, columns, rows, inputBytes plus existing fields; no input receipt hashes |
| Private record | interactive flag, terminal dimensions and bounded input receipts |
| Receipt | UUID, SHA-256 of exact UTF-8 data, byte count and delivered flag; raw keystrokes are not stored separately |
| Input wire limit | 16 KiB to accommodate JSON escapes; other existing request bounds remain |

A terminal shares the existing per-room active-command slot and global command limits. It cannot run alongside a finite command in the same workspace. The Docker upgrade accepts only the expected 101 response and bounds transport duration to 11 minutes; the application deadline remains 10 minutes. PTY stdout and stderr are merged by the terminal, while finite command output remains demultiplexed. The existing exec inspect verifies command/container identity and exit status.

## Retry, lifecycle and failure rules

The client batches keystrokes roughly every 100 ms, splitting at UTF-8 character boundaries. Input is not replayed merely because status is polled. A failed or uncertain HTTP input response pauses typing and exposes Retry terminal input with the same message ID and bytes. The server returns the saved receipt for acknowledged duplicates and waits for the same in-flight write for duplicates that arrive during delivery. An ID reused for different data is rejected.

The server persists an undelivered receipt before socket write. If write or acknowledgement persistence fails, it cancels the terminal and generation; an uncertain receipt is never blindly written again. Delivered means the local socket accepted the write, not that the application parsed the input. There is no exactly-once application-side effect guarantee after a process or OS failure. After server restart, prior commands become interrupted and the owned environment is reconciled; no terminal stream is reattached and no pending input is replayed.

Closing the dialog, switching the active editor file or reloading destroys that display and discards unsent local keystrokes. It does not immediately kill a connected server-side terminal; it remains bounded by the 60-second deadline. The starting session can reopen the current output and resume while it remains connected. An unacknowledged local input batch is not persisted in the browser and cannot be automatically recovered after reload. Stop explicitly when leaving a running program.

Input/control requests recheck the starting session and owner membership, and the existing access polling/log-out revocation cancels execution. Removal, timeout, output overflow, shutdown or transport failure triggers generation cleanup. Writable mode retains its established rule: exit the terminal command normally, then choose Stop environment to capture files. Forced cleanup during active commands skips capture and reports that uncaptured changes were not retained.

## Display and security

The display consumes raw terminal bytes as text/ANSI through xterm and incrementally appends output from the existing polling response. A plain-text output log remains available beneath it for history and verification. Terminal history is output replay at the recorded latest size, not a pixel-perfect reconstruction of every historical resize.

No WebLinks addon is installed and link activation is disabled. OSC clipboard and hyperlink handlers are intercepted; program output cannot trigger clipboard writes or automatic navigation through these features. Terminal-generated input is sent only while starting-session inputReady is true. Read-only peers can render output but cannot reply to terminal queries. No HTML from program output is inserted directly into the DOM.

The Fit addon measures the display and sends debounced dimensions from the controlling session. Viewers retain server-recorded dimensions and can scroll a narrow viewport. The separate terminal bundle and CSS load only when needed. Existing custom editor selection, composition and collaborative undo stay outside the terminal.

## Code walkthrough

1. `server/command-docker.ts`: CommandEngine now exposes optional readiness/input/resize controls. Interactive create attaches stdin and a TTY. DockerApi.terminal opens the verified exec over the existing local Unix socket or Windows named pipe, handles HTTP upgrade and raw PTY output, enforces a control timeout and destroys the stream on completion/error. Noninteractive start keeps its existing transport and multiplexing.
2. `server/commands.ts`: captures interactive mode with the command request, uses the 60-second budget only for interactive sessions, tracks session-bound input readiness, persists bounded receipt hashes, validates dimensions and rate-limits resize. Private records are still projected explicitly before sharing. Input failures stop the generation through existing cleanup; restart uses the existing interrupted-command recovery path.
3. `server/command-http.ts`: owner-only input/resize routes validate bounded JSON and recheck the session after reads. The current owner session hash is passed only to status projection, so inputReady cannot grant another owner login control.
4. `src/workspace/terminal-input.ts`: computes a bounded UTF-8 chunk without splitting an astral code point.
5. `src/workspace/InteractiveTerminal.tsx`: owns xterm/Fit, incremental output replay, queued input, exact-batch retries, native keyboard controls, resize observation and teardown. React never uses terminal output as HTML. The backend independently enforces every control and resource limit.
6. `src/workspace/CommandPanel.tsx`: adds explicit interactive mode, disables finite stdin for that mode and lazily loads the terminal result. Latest-command controls stay distinct from reviewed history.

See the official [xterm API](https://xtermjs.org/docs/api/terminal/classes/terminal/), [Fit addon usage](https://xtermjs.org/docs/guides/using-addons/) and [Docker exec API](https://docs.docker.com/reference/api/engine/version/v1.51/) for the underlying APIs. The local Windows Docker probes verified upgraded PTY Unicode input and Ctrl+D before implementation.

## Verification

Model tests cover starting-session isolation, input IDs/byte bounds, duplicate and in-flight receipts, uncertain delivery, resize validation/rate limits, 60-second versus finite deadlines, private projections and UTF-8 splitting. Real Docker tests cover Node/Python live PTY input, Unicode, resized dimensions, EOF, Ctrl+C, verified exit, output overflow, abrupt controller crash recovery and the actual 60-second deadline. Browser tests cover real typing, lost-response exact-batch retry, member/other-owner denial, peer display, mobile fit, EOF, persistent shell directory, interrupt/exit and logout revocation. Existing finite stdin, capture/conflict, editor and access suites remain required.

Run npm run check, npm run build, npm run test:runtime and npm run test:commands. The full CI also runs editor/account/Git/preview/file-run/environment regressions.

## Remaining work

Long-lived resumable terminal sessions, simultaneous shared input/multiple controllers, multiple terminals per environment, durable dependency volumes, network-enabled installs and application-server preview remain future slices. These terminal sessions are bounded local development tools, not unrestricted host shells.
