# Write merged runtime file versions

Date: 2026-12-04.

## Requirements and use

An owner can combine editor and captured runtime text in one file instead of choosing only one version. After a writable environment stops, open Runtime, choose Review runtime changes, and select Use merged text for a file. Compare shows the original snapshot, current editor and captured runtime. Copy editor to merged draft or Copy runtime to merged draft explicitly replaces the draft with that version; then edit the result and choose Import reviewed changes.

For eligible JavaScript and TypeScript files, CodeRoom can now also propose a conservative [automatic declaration-level merge](91-semantic-merge-database-scripts.md). The owner reviews its proposed text before importing.

Import asks for confirmation for every merged path, including a safe runtime change manually overridden with merged text. Cancelling preserves the draft. Empty text is valid and creates an empty file, including when the runtime deleted the original. The operation uses the existing atomic import and updates connected collaborators. Existing file paths retain their IDs. Imported changes do not become local editor undo entries; the existing Yjs selective undo behavior still applies to users' earlier edits.

Drafts exist only in component memory. Refreshing review, closing Runtime, changing the active editor view or reloading discards them. They are not collaborative or autosaved drafts. A failed import keeps them visible for correction, but refreshing a stale review clears them. Download runtime ZIP retains the captured runtime version; it does not include an unimported merged draft.

## Design and API

```mermaid
flowchart TD
  A[Review changed paths] --> B[Select merged text for a file]
  B --> C[Compare and optionally copy a version]
  C --> D[Edit draft]
  D --> E[Validate normalized text and confirm]
  E --> F[Owner API: generation and revision checks]
  F --> G[Validate all choices and final directory tree]
  G --> H[Persist complete snapshot atomically]
  H --> I[Publish Yjs deltas to connected editors]
  I --> J[Finish capture review]
```

The existing POST environment/import body accepts choices containing path, version: merged, and text. Editor/runtime choices still accept only path and version. The server rejects unknown/duplicate paths, extra fields, missing or non-string merged text, NUL bytes, more than 100 KiB of normalized UTF-8 text per file, and attempts to merge any path with a folder version. Newline normalization converts CRLF and CR to LF. Unicode and literal HTML remain text. At most 64 choices, 64 final file/folder entries, the existing 2 MiB workspace snapshot limit, and the HTTP body bound still apply.

A merged choice may resolve a file content conflict, keep a runtime-deleted file, or override a safe runtime file change. It cannot resolve an invalid parent/folder or case collision by hiding it. Folder paths retain the existing editor/runtime choices. The generation and review revision prevent applying a draft against a newer runtime or server-saved editor state. A concurrent unsynchronized/offline edit still follows the existing CRDT delivery behavior; this is not a semantic code merge or an offline lock.

## Code walkthrough

1. src/workspace/runtime-sync.ts extends RuntimeChoice with a discriminated merged variant carrying text. mergedRuntimeText validates and normalizes the payload on both client and server. A changed path is mergeable only when its present versions are files. The planner overlays validated merged text onto the result before running the existing structural conflict checks.
2. src/workspace/RuntimeFileReview.tsx keeps drafts separate from version choices in maps without inherited keys. Selecting merged reveals a labelled textarea and UTF-8 byte count. Compare offers explicit copy buttons only when a matching file version exists. Drafts are validated again before submission; validation errors retain review state.
3. server/environments.ts keeps generation/revision validation before planning. Final runtimeSnapshot validation errors now return 400 rather than a generic server error. No editor mutation occurs on failed validation.
4. The unchanged WorkspaceStore.importRuntime persists the resulting file tree and text together before publishing changes to live Yjs documents. Completing import clears the capture, including skipped versions, as before.

## Verification

Model coverage checks normalized Unicode, empty text, stable identity, publication to a live document, exclusion from local undo, missing/type/NUL/size errors, folder rejection, case collisions and retaining a runtime-deleted file. Browser coverage exercises owner/member access, comparison-to-draft copying, server and client size checks, a peer edit invalidating the review, refresh clearing drafts, cancelled confirmation, mobile layout, publication to both users and persistence across reload.

Run npm run check, npm run build and npm run test:environment. Full CI also runs Docker, editor, account, Git, preview and command regressions.

## Remaining work

Automatic line/semantic merge suggestions, collaborative or durable merge drafts and a dedicated side-by-side diff editor remain open. This feature lets the owner author the complete replacement text explicitly.

For numbered additions and deletions while comparing versions, see the [line comparison extension](47-runtime-line-differences.md).

Merged drafts can now be downloaded before leaving review; see the [draft download extension](49-download-merge-draft.md).
