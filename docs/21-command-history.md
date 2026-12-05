# Shared command history and explicit recall

Date: 2026-12-02. Extends the command feature in PR #6 on its existing branch.

## Requirements and behavior

Previously the server retained command records for retries, but the runtime dialog exposed only the latest result. Now authorized members can select any retained command for their room and inspect its original text, stdout, stderr, exit code and source snapshot. Reloading or restarting the server preserves completed results. Reading history never executes a command.

Owners can choose **Copy command to input** to edit or reuse a command. This only fills the input: the owner must still choose **Run command**. A deliberate new run uses a fresh request UUID and the currently ready environment; it can produce new side effects. **Retry command** retains its existing meaning: retry an uncertain submission with the same UUID, without deliberately executing it twice.

The current command's status and **Stop command & environment** control remain independent of the selected historical result. Reviewing an older success while a newer command runs must not redirect cancellation to the older generation. Select **Latest command (live)** to follow current output again.

| Acceptance criterion | Result |
| --- | --- |
| Shared history | Owners and current members can review this room's retained commands |
| Ordering | Newest execution first, using persisted per-room sequence rather than clock ties |
| Details | Earlier output loads on demand, without fetching every saved output on every poll |
| Recall | Owner copies text only; explicit Run creates a new command/request |
| Live work | Historical selection never changes the active command or cancellation target |
| Access | Room membership and Origin checks apply to both summaries and full results |
| Clear | Owner confirmation removes room history and retry protection; files and environment stay intact |
| Stale responses | Switching selection, clearing history or losing access hides obsolete results |

## Design and flow

```mermaid
flowchart TD
  Poll[Poll current command and history summaries] --> Live[Latest command status and cancellation target]
  Poll --> Select[Select retained command]
  Select --> Detail[Authorized GET for this room and command ID]
  Detail --> View[Render original output as text]
  View --> Copy[Owner copies command to input]
  Copy --> Edit[Review or edit command]
  Edit --> Run[Explicit Run with new request UUID]
  Run --> Live
```

There is no new database or duplicate command store. Existing private JSON records under data/workspaces/_commands remain canonical. Summary views use only public command fields and omit stdout, stderr and error; full results use the existing CommandView projection. Neither response includes actor IDs, request IDs, Docker exec/container IDs or cleanup internals.

The existing global cap of 64 retained records and 64-KiB output cap per command still apply. This bounded history needs no pagination yet. A status poll includes one full latest result plus at most 64 lightweight summaries, rather than all retained output. Clearing history still refuses active work or unconfirmed cleanup and preserves environment session guards.

## API contract

| Method and route | Response | Access |
| --- | --- | --- |
| GET /api/workspaces/:room/commands | Existing command/recovery/owner fields plus newest-first history summaries | Current room member |
| GET /api/workspaces/:room/commands/:commandId | Full original command result | Current room member; ID must belong to this room |

Unknown, cleared and cross-room IDs return 404. Knowing a valid command UUID does not grant access. Anonymous access returns 401, invalid Origin returns 403, and writes to a command-detail route return 405 after the ordinary owner check. Reading history never invokes Docker exec.

## Code walkthrough

1. [command.ts](../src/workspace/command.ts) defines CommandSummary as the public CommandView without captured output/error. Types document the smaller polling contract.
2. [commands.ts](../server/commands.ts) filters by room before sorting summaries by sequence. The result method checks both room and ID before returning a full public result. Reload uses the existing durable record recovery.
3. [command-http.ts](../server/command-http.ts) recognizes command UUID detail routes and applies the same session/member check used for current output. It does not add an execution shortcut.
4. [CommandPanel.tsx](../src/workspace/CommandPanel.tsx) keeps the latest command separate from selectedId and reviewed output. Cancellation always uses the latest ID. Historical fetches have a timeout and AbortController; cleanup aborts obsolete reads. A response is displayed only while its ID remains selected and exists in the authorized summary list. Successful clear also empties the local summary list immediately.

This separation matters when a user reviews command A while command B runs. The historical pane may show A, but the live status and cancel request must still refer to B. Copying A back into the form changes neither command until Run is chosen.

## Verification and limits

Run npm run check, npm run build and npm run test:commands. Model tests cover room isolation, omission of private fields and output in summaries, deterministic ordering for equal timestamps, clear behavior and restoration of every retained result without executing history. Browser tests exercise reload, member access, cross-room/outsider/Origin denial, explicit recall with a side-effect counter, access revocation, cancellation while reviewing older output, and a delayed detail response released after history clearing. Desktop and mobile screenshots check the history selector layout.

Existing command tests continue to check execution, byte/time bounds, uncertain retries, source preservation, background-session revocation and cleanup. Full CI also runs the editor, account, Git, preview, environment and real Docker suites.

The UI exposes the existing bounded server history, not an audit log or permanent archive. Clearing ends retry protection for removed requests. Active output still lives in memory until completion; a controller crash can lose partial output. Interactive stdin/PTY, terminal emulation, mutable workspace files, dependency networking and app serving remain future work.
