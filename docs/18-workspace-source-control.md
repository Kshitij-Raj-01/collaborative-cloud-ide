# Workspace source control: real local Git snapshots

Date: 2026-12-01. Implements the bounded local status, comparison and commit workflow in FR-11.

## Try it

Git must be installed on the collaboration server's PATH. Run `npm run dev`, sign in and open a shared workspace. Choose **Source control** beside Manage access.

1. Review the changed files. Select a path to compare **Last commit** and **Current saved source**.
2. As owner, enter a single-line message and choose **Commit saved changes**.
3. Close the dialog, edit a file, then reopen source control or choose **Refresh changes**.
4. Create another commit and inspect recent history. Reloading or restarting the collaboration server preserves it.

Members can inspect changes and recent history; only owners can create commits. This local Git repository is separate from the GitHub repository used to develop CodeRoom. A committed project can now be published to a chosen GitHub repository through the [GitHub publishing workflow](76-github-publishing.md).

## Requirements and behavior

| Item | Contract |
| --- | --- |
| Inputs | Current server-saved shared files, captured at request time |
| Output | Real Git blobs, trees and a linear main commit history |
| Status | Added, modified or deleted paths relative to HEAD |
| Comparison | Exact prior/current text side by side; no semantic merge or syntax highlighting |
| Commit | All saved live text files; no staging subsets; owner-only |
| Refresh | Explicit; an open view is a snapshot and does not stream other users' edits |
| Retry | UUID request ID in the committed object; same request returns the existing commit |
| Bounds | Existing 64-entry/8-MiB source validator; 64 commits per room; last 10 shown; comparisons at most 256 KiB combined |
| Concurrency | One source-control operation per room, two rooms at once; access probes do not run Git |
| Time | Each Git subprocess has a 10-second timeout; commit preparation has a 20-second deadline checked between subprocesses and before publication |

The commit captures all server-saved files at click time, which can include collaborator edits made after the displayed status was loaded. Refresh first to inspect recent edits. Offline or unsent buffers are not silently merged into the commit. Empty folders are omitted, as Git tracks files. Renames appear as a deletion and an addition. All blobs use mode 100644; executable bits, symlinks, binary uploads and submodules are unsupported.

.gitignore and .gitattributes are stored as ordinary source if present. Ignore rules, filters and line-ending transformations are deliberately not applied. A .git path is rejected. The original UTF-8 bytes, including CRLF and Unicode, determine object IDs. Commit author/committer is the fixed local CodeRoom service identity; this is not an attribution or account-audit feature.

Git metadata is stored under data/workspaces/_git/ROOM. It is excluded from source ZIPs and Docker mounts. No repository is created by an initial status request; the first commit initializes a bare SHA-1-format Git repository. After reaching the retention cap, current files remain editable and exportable. ZIP export preserves source only; operators must back up the private repository directory to retain Git history. UI history deletion/pruning is not implemented.

## Design and trust boundary

```mermaid
flowchart LR
  UI[Source control dialog] --> API[Origin + session + membership]
  API --> Snapshot[Saved shared source snapshot]
  Snapshot --> Validate[Validate paths and byte bounds]
  Validate --> Blobs[hash-object: exact file bytes]
  Blobs --> Index[read-tree + update-index]
  Index --> Tree[write-tree]
  Tree --> Commit[commit-tree + request ID]
  Commit --> Auth[Recheck owner authorization]
  Auth --> Ref[Compare-and-swap update-ref]
  Ref --> Store[Private bare Git repository]
```

[git.ts](../server/git.ts) uses Git's plumbing commands to construct objects directly. It never checks project files out into a host working tree. The index is an intermediate structure rebuilt from empty before every commit. There is no git add invocation, hook execution, attribute filtering, worktree script or network remote.

Commands use literal argument arrays and stdin, with shell disabled. File names containing spaces, commas, semicolons or Unicode are data. Global/system Git configuration and inherited GIT_* overrides are disabled; hooks point to a managed empty directory, fsmonitor and automatic maintenance are disabled. Repositories have no caller-selected paths or remotes. Compare reads a validated blob ID from the stored tree with cat-file; it never interprets a caller's path as a host file or Git revision.

The narrow HTTP API checks identity and membership before loading source. It rechecks access after asynchronous reads and before committing/updating the branch. An update-ref already issued before a concurrent logout can finish; a completed commit is not rolled back. Removing access prevents subsequent reads/commits. A browser dialog probes membership every second and clears displayed data after denial or a failed/two-second-timeout probe. Suspended browsers can delay UI cleanup, and previously delivered content cannot be recalled.

## Publication, retry and recovery

A commit message is one line of 1–200 characters with control characters rejected. The server appends a CodeRoom-Request UUID in the commit body. A retry searches committed history before checking for new changes, so it still returns the same commit if files changed or the server restarted after the first response was lost.

Only update-ref publishes HEAD, with its expected previous value. Readers and writers are serialized in this process. A failed authorization, command or timeout before publication leaves HEAD intact. Incomplete index preparation is replaced on the next attempt. Git may retain unreachable objects from failed preparation; the history cap does not constitute a total disk quota under arbitrary repeated failures. Local storage remains an operator-managed alpha.

Graceful server shutdown rejects new Git work and waits for active Git operations before exiting; this is tested with an in-progress commit. A process crash can leave an index.lock file. The app reports the failure rather than deleting a potentially active lock. Stop the server, verify no Git process is using that private repository, and inspect the server log/storage before repairing it. History and sources are separate; Git failure does not overwrite canonical Yjs files. Power-loss/filesystem durability guarantees depend on Git and the local filesystem; no stronger acknowledged-save contract is claimed here.

Client retries retain the same message and request ID after an uncertain response. A confirmed rejection clears that pending attempt. Closing/reopening reconstructs the current view from the server; an already-started commit may finish after the dialog closes. Editor undo stays independent: committing records a snapshot and does not clear, replay or restore editing history.

## API and code walkthrough

| Method | Route | Access/result |
| --- | --- | --- |
| GET | /api/workspaces/:room/git | Member: status, last ten commits and owner capability |
| GET | /api/workspaces/:room/git/comparison?path=PATH | Member: changed file's prior/current text |
| GET | /api/workspaces/:room/git/access | Member: lightweight access probe |
| POST | /api/workspaces/:room/git/commit | Owner: message + UUID requestId; returns real commit |

The existing no-store JSON headers, exact-Origin gate and HttpOnly session cookie apply. Anonymous requests return 401; outsiders and unauthorized member commits return 404 per the existing workspace permission contract. Busy/no-change/stale-comparison requests return 409, concurrency/history caps 429, oversized comparisons/bodies 413 and Git/storage failures an actionable 503.

- [git.ts](../server/git.ts) validates source, calculates Git blob hashes, compares trees, creates commits and updates the ref.
- [git-http.ts](../server/git-http.ts) provides authorization, body limits and error handling.
- [SourceControl.tsx](../src/workspace/SourceControl.tsx) provides the native modal, comparisons, retry state and access probes. It renders code and messages as plain text.
- [git.test.ts](../src/workspace/git.test.ts) uses actual temporary Git repositories. [git.spec.ts](../tests/git-browser/git.spec.ts) exercises the complete browser workflow.

This teaches Git's blob/tree/commit model, content-addressed storage, atomic reference updates, authorization across asynchronous work, idempotency and the distinction between editor undo and committed history. Primary references: [hash-object](https://git-scm.com/docs/git-hash-object), [update-index](https://git-scm.com/docs/git-update-index), [commit-tree](https://git-scm.com/docs/git-commit-tree) and [update-ref](https://git-scm.com/docs/git-update-ref).

## Verification and remaining scope

Run `npm run check`, `npm run build` and `npm run test:git`. The Git browser suite starts fresh authenticated servers on ports 5182/23142 and does not reuse the normal development server.

Model tests cover real object bytes, commit parents, restart-safe retries, deleted/renamed paths, attributes as data, literal filenames, concurrency rejection, lost authorization, unchanged commits, graceful shutdown and comparison bounds. Browser tests cover owner commits, member read-only capability, denied reads/writes, comparisons, preserved editor undo, uncertain-response retry without duplication, reload, Escape/focus-compatible dialogs, mobile/desktop layout, membership removal, logout and connection failure. CI runs the same suite.

Staging subsets, history browsing beyond the latest ten entries, local checkout/reset, merges, remotes, GitHub import/pull and mutable filesystem reconciliation remain future work. GitHub publishing uses a separate GitHub commit based on the destination repository's history; it does not add a remote to the local bare repository. The supplied local status/comparison/commit scope and source ZIP export complete TOOLS-001; broader workflows require new acceptance criteria.
