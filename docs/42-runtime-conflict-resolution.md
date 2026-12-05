# Per-path runtime conflict resolution

Date: 2026-12-04. Extends the stopped text-capture workflow in [runtime file synchronization](41-runtime-file-sync.md).

## Requirements and user flow

After stopping a writable environment, choose Review runtime changes. Every changed path has a version selector. Safe changes default to runtime; conflicts require an explicit Keep editor or Use runtime choice. You can also skip a safe runtime change by choosing Keep editor. Compare opens the original snapshot, current editor and captured runtime text for that path; absent paths and folders have explicit labels.

Choose Import reviewed changes when every conflict has a choice. Choosing runtime for a conflicting path prompts for confirmation because it may replace or delete editor content. Cancel keeps the review and files unchanged. Import publishes the combined selection atomically and finishes the capture review. Download the runtime ZIP first if you want to retain skipped versions. There is no partial file-by-file publication.

Refreshing review clears choices and comparison. Any editor update after review still causes a stale-revision rejection. Comparing against a stale review also fails and asks for refresh. Choices cannot bypass generation, owner access, entry/size, path collision or folder hierarchy checks. A combination such as deleting a folder while retaining a child is rejected without importing anything; choose consistent versions or resolve the editor hierarchy before refreshing.

## Design and data contract

```mermaid
sequenceDiagram
  participant Owner
  participant UI as RuntimeFileReview
  participant API
  participant Manager as EnvironmentManager
  participant Store as WorkspaceStore
  Owner->>UI: Review paths and compare versions
  UI->>API: GET environment/file with entry index, generation, revision
  API->>Manager: Recheck owner, generation and current editor revision
  Manager-->>UI: Original/editor/runtime text for selected changed path
  Owner->>UI: Choose editor/runtime per path
  UI->>Owner: Confirm replacing conflicting editor versions
  UI->>API: POST import with generation, revision and choices
  API->>Manager: Validate choices and recompute merged tree
  Manager->>Manager: Reject unresolved/structural conflicts
  API->>Store: Existing atomic checkpoint and live Yjs publication
  API-->>UI: Resolve capture after successful publication
```

| Contract | Behavior |
| --- | --- |
| choices | Optional array of up to 64 objects containing only path and version |
| version | Exactly editor or runtime |
| path | Must identify a changed path in this exact capture review |
| Validation | Reject unknown/duplicate paths, extra fields, invalid values and nonarrays |
| Omitted choice | Safe runtime change remains automatic; conflict remains unresolved |
| Comparison | Owner-only GET environment/file with entry index, generation and revision query values (explicit path is also accepted by the API) |
| Comparison response | Path, revision and baseline/editor/runtime version objects or null |
| Version object | Kind and exact text; folders have empty text, null means absent |
| Body bound | Import request capped at 2 MiB to accommodate validated long path choices; other lifecycle POST limits remain 4096 bytes |
| Publication | Existing atomic import and external-origin Yjs delta protocol |

The UI sends the index within the revision-bound sorted review rather than a percent-encoded full path, so long Unicode filenames do not exceed URL header limits. The server resolves the index only after checking the revision. Comparison returns only one changed path at a time, bounded by the existing 100-KiB text-file limit per version. It renders plain text, with wrapping and scroll limits. The public environment polling response remains source-free. Captured source and comparisons remain owner-only; ordinary editor source permissions are unchanged.

## Code walkthrough

1. `src/workspace/runtime-sync.ts` extends the pure three-way planner with RuntimeChoice. It first computes the ordinary changes, validates the complete choice set, then overlays each explicitly selected version on the candidate tree. Original content conflicts can be resolved explicitly; the final candidate still passes folder and case-collision checks. No decision modifies the inputs.
2. `server/environments.ts` checks the existing generation and current editor revision before considering choices. Invalid choice syntax becomes HTTP 400; remaining conflicts are HTTP 409. compare verifies the same revision and requires a changed path before projecting exact text from the three snapshots.
3. `server/environment-http.ts` adds the owner-only file comparison GET and forwards bounded import choices. Existing post-body session rechecks and generation guards remain. Import limits are increased only for the structured choice request, not general lifecycle requests.
4. `src/workspace/RuntimeFileReview.tsx` stores choices in a null-prototype map so filenames such as constructor or __proto__ are ordinary keys. Choices and comparison are transient state, cleared on a refreshed review. Comparison requests have timeouts, abort on change/unmount and verify response path/revision. Selecting the same path can retry a failed comparison. The import button stays disabled until original conflicts are explicitly selected; the server independently checks consistency.
5. The existing WorkspaceStore import path persists the complete result before notifying live documents. Same-path IDs, external update origin and local selective undo behavior remain unchanged. This feature does not introduce a new source store or automatically execute commands.

## Verification

Model tests cover mixed editor/runtime resolutions, skipping safe changes, unresolved conflicts, invalid and duplicate choices, and retained hierarchy checks after explicit decisions. Browser tests create two conflicting text files, compare all three versions, reject member comparison and stale queries, validate bad API choices, reset selections on refresh, cancel/confirm replacement, inspect mobile controls and verify that the owner-selected result reaches a peer. Existing conflict blocking, stale review, capture/ZIP/discard, undo, runtime isolation and recovery suites remain required.

Run npm run check, npm run build and npm run test:environment. The full CI also runs Docker and all editor/account/Git/preview/runtime/command regressions.

## Scope

This is explicit selection between complete path versions. It is not a line-level merge editor, automatic semantic merge, continuous file watcher, rename identity detector or dependency persistence. Offline browser edits unknown to the server retain the existing Yjs merge limitations documented in the original synchronization guide.

Merged file text can now be authored during review; see the [manual merge extension](46-manual-runtime-merge.md).
