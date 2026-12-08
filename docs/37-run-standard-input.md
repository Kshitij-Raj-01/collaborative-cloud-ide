# Standard input for file runs

Date: 2026-12-04.

## Requirements and acceptance

An owner of a shared workspace can enter up to 2048 UTF-8 bytes in Standard input before choosing Run file. Python `input()` and Node stdin reads receive that finite text followed by EOF. No newline is added automatically. CRLF and CR are normalized to LF before measuring and capturing input. Leave it empty to deliver immediate EOF. A program asking for more input can finish with EOFError; it cannot wait for later keystrokes.

Members can view output but cannot supply input or run code. The input field is local component state, resets on remount/reload, and is not part of the collaborative document or its undo history. Accepted input is stored privately alongside the immutable run snapshot in `_runs/<id>/run.json`. Run status responses omit raw input; a program can still print input into shared output. Clear run history removes the saved records and snapshots through the existing verified cleanup path.

| Acceptance | Implementation |
| --- | --- |
| Finite input | Pipe the text into Docker CLI stdin, then end the pipe |
| Byte bound | Shared validator enforces 2048 normalized UTF-8 bytes before creating job files |
| Wire bound | HTTP request is capped at 16384 bytes, allowing JSON escaping of all accepted input bytes |
| Idempotency | Same workspace/request ID returns the original run, input and source |
| Uncertain response | Retry run keeps the exact request payload; input is disabled until acknowledgement |
| Backward compatibility | Missing stdin and old checkpoints mean empty input |
| Isolation | Non-root, no network, read-only source, fixed image/command, 5-second run and 64-KiB output limits remain |

## Design and flow

```mermaid
sequenceDiagram
  participant Owner
  participant Panel as RunPanel
  participant API as Run API
  participant Jobs as RunManager
  participant Docker
  Owner->>Panel: Enter input; Run file
  Panel->>Panel: Normalize and validate; capture request
  Panel->>API: POST fileId, requestId, stdin
  API->>API: Authenticate owner; bound JSON body
  API->>Jobs: Start or return accepted request
  Jobs->>Jobs: Persist source snapshot and private input
  Jobs->>Docker: Create restricted container with stdin open
  Jobs->>Docker: Attach; write input; close stdin
  Docker-->>Jobs: stdout, stderr, exit status
  Jobs-->>Panel: Shared bounded output
```

## Code walkthrough

1. `src/workspace/run.ts`: `runInput` accepts only text, normalizes line endings and measures actual encoded bytes with TextEncoder. Missing input defaults to empty; null is invalid.
2. `src/workspace/RunPanel.tsx`: a ref captures file ID, UUID and validated input together. Network failure retains that object and changes the button to Retry run. Acknowledgement clears it; definite invalid/unauthorized HTTP responses also release it. Polling cannot replace the captured payload. The input remains editable after a successful run for the next run.
3. `server/run-http.ts`: the authenticated, owner-only route bounds the JSON body before passing input to RunManager. Escaped control characters can use six wire bytes per input byte, so the body limit exceeds the decoded input limit.
4. `server/runs.ts`: validate new input before creating the snapshot directory, persist it with the private record, then pass it to the runtime engine. An already accepted request ID returns its original run before considering a changed retry payload. The explicit public view excludes private input.
5. `server/docker.ts`: create with `--interactive`, start with `--attach --interactive`, and use a pipe without a TTY. `child.stdin.end` delivers finite UTF-8 data and EOF. Expected broken-pipe errors from a program that exits early are ignored; other pipe errors fail the run and trigger existing cleanup. Docker documents the start flag in its [CLI reference](https://docs.docker.com/reference/cli/docker/container/start/).

## Verification

Model tests cover UTF-8 boundaries, normalization, invalid types, no job creation after rejection, private persistence, retries and restart. Real Docker tests cover Unicode in Node, multiple Python input lines, EOF, empty input and early process exit. Browser tests cover owner controls, oversized input, lost-response retry payload equality, member restrictions, private status responses, HTTP limits, JSON-escaped input and mobile width. Existing runtime tests continue to exercise timeout, output caps, cancellation, recovery and source isolation.

Run `npm run check`, `npm run build`, `npm run test:runtime` and `npm run test:runtime:browser`. Docker Desktop and both images prepared by `npm run runtime:setup -- --all` are required for integration suites.

## Scope

This is pre-supplied input for one-shot Node/Python file jobs. Persistent environment commands retain their existing noninteractive contract. Live terminal input, PTYs, dependency installation and network access remain deferred.
