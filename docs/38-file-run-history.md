# Shared file-run history

Date: 2026-12-04.

## Requirements and user flow

In a shared workspace, choose Show output and use Run history to review earlier Node or Python runs. Each option identifies the original path, time and status. Earlier results show their captured stdout, stderr, exit status, runtime and source fingerprint. Latest run (live) returns to polling output.

Selecting a result never opens or rewrites its source file, changes Standard input, or runs the program again. A new acknowledged run returns the panel to Latest run. The toolbar status and Stop run always refer to the latest actual job, even while an earlier result is selected. Hide output suspends detail loading; reopening refetches the selected older result. Reloading or changing the active editor view resets selection to Latest run.

Members can read summaries and individual results; only the owner can execute, stop or clear. Clear run history removes all completed results, captured inputs and source snapshots in that workspace. Confirmation explains that this also ends retry protection for those requests. Active jobs or unconfirmed cleanup prevent clearing. A cleared or wrong-workspace result ID returns the same Run not found response.

## Design

```mermaid
sequenceDiagram
  participant User
  participant Panel as RunPanel
  participant API as Authenticated run API
  participant Jobs as RunManager
  loop Poll latest
    Panel->>API: GET /run
    API->>Jobs: status(room)
    Jobs-->>Panel: latest output + small history summaries
  end
  User->>Panel: Select earlier run
  Panel->>API: GET /run/UUID
  API->>API: Require workspace membership
  API->>Jobs: result(room, UUID)
  Jobs-->>Panel: original public result
  User->>Panel: Return to latest / close output
  Panel->>Panel: Abort detail request and discard late completion
```

| Data | Storage and public visibility |
| --- | --- |
| Run ID, original file ID/path, times, status, exit code, source hash | Existing private run.json; included in summaries and result views |
| stdout, stderr, error | Existing private record; latest output in polling, older output fetched on demand |
| sequence | New private positive integer per workspace; never sent in public views |
| captured stdin, request/actor/image identifiers | Existing private record; excluded from summaries and details |
| selected run and fetched result | Transient component state, outside editor/Yjs/undo |

The existing global 64-checkpoint limit bounds history size. This feature changes how retained records are read, without creating a second history store or retaining extra outputs. Summaries exclude stdout, stderr and error, so repeated polling does not download every old output.

## Code walkthrough

1. `src/workspace/run.ts` defines RunSummary as the public RunView without its three output/error fields.
2. `server/runs.ts` assigns each accepted new run the next workspace sequence, stores it durably and orders summaries by descending sequence. Clock reversal and identical timestamps cannot place a new run behind an older new-format run. Pre-existing records have no sequence; they sort after new records, then by descending timestamp/UUID for deterministic fallback. Their original acceptance order cannot be reconstructed when timestamps tie. No old checkpoint is rewritten just to list history.
3. `RunManager.result` checks both ID and room before projecting the record through the existing explicit public view. This avoids accidentally exposing captured stdin or internal identifiers through object spreading.
4. `server/run-http.ts` adds authenticated member GET access to /api/workspaces/:room/run/:UUID. POST to a result route is rejected; owner-only mutation routes retain their existing checks.
5. `src/workspace/RunPanel.tsx` keeps latest run state separate from reviewed output. Selection fetches use AbortController, a timeout and response ID/room checks. Changes, close, clear and unmount invalidate older fetches. Poll failure clears results and controls until a successful fresh poll. A denied member cannot keep a previously selected result visible through this UI after the denial is observed; already delivered source/output cannot be remotely recalled.

## Acceptance and verification

Model tests verify history ordering with a reversed clock, original output and paths, no mutable reference leaks, omitted private/output summary fields, cross-workspace lookups, clear, restart and old checkpoint compatibility. Browser tests run real Node and Python jobs and verify member review/revocation, private responses, method restrictions, latest-control behavior while reviewing, late response cancellation, response identity checks, failed-poll clearing/recovery, current-input/source preservation, reload reset and mobile scrolling. Existing stdin, cancellation, isolation and runtime limits remain covered by the runtime suites.

Run npm run check, npm run build and npm run test:runtime:browser. Runtime browser tests require Docker Desktop and both fixed images prepared by `npm run runtime:setup -- --all`.

This is execution-result history, not source version checkout or an automatic rerun feature. Use source control for committed file comparisons.
