# Importing existing source projects

Date: 2026-12-03.

## Requirements and flow

In a local workspace, open the explorer and choose **Import ZIP**. Choose an archive, review its paths, enter a **New folder name**, then choose **Import into folder**. Nothing changes during file selection or validation. Existing files stay in place; a destination-name collision requires a different name. Save draft persists the combined workspace in this browser. Share this workspace creates its shared copy through the existing authenticated sharing flow.

The import preserves every archive path under the new folder, including an enclosing project directory already in the ZIP. For example, importing `src/app.ts` into `robot` creates `robot/src/app.ts`. Importing an existing CodeRoom export creates `robot/workspace/...`; no directory is silently stripped. File/folder moves can reorganize the result afterward.

| Acceptance criterion | Behavior |
| --- | --- |
| Existing work | Preserve open/closed buffers, text undo, active tab and existing folder expansion |
| New documents | Allocate fresh file IDs and seed fresh models without undoable initial insertion |
| Hierarchy | Infer missing parent directories; preserve explicit empty directories |
| Atomicity | Validate the complete combined candidate before publishing metadata or buffers |
| Conflicts | Reject existing destination names, file/folder conflicts and case-colliding paths |
| Cancellation | Escape/Cancel leaves source intact; late reads cannot repopulate a later dialog |
| Persistence | Mark metadata unsaved until Save draft; refreshing after saving starts fresh undo history |
| Collaboration | Import locally first, then share; no bulk write into an existing shared room |
| Accessibility | Labelled modal, explicit Tab wrap, Escape, focus return and composition guards |

Imports are workspace structure changes, so text Undo does not remove the imported folder. Undo in an existing document still affects that user's previous text edits. Imported initial text has no history until a user edits it. This is the same distinction as file moves versus text undo.

## Supported input and limits

This prototype supports single-disk stored or Deflate ZIPs with UTF-8 text. ASCII filenames work with or without the UTF-8 flag; non-ASCII filenames require that flag. Streaming ZIP data descriptors are supported and checked. UTF-8 content is decoded strictly and CRLF/CR is normalized to LF, matching the native editor. BOM bytes are preserved as text. Empty files and directories are valid.

| Bound | Enforcement |
| --- | --- |
| ZIP upload | 2 MiB, checked before reading the File and again in the decoder |
| Expanded content | 2 MiB total declared bytes; every decoded file must match its declared size |
| Individual file | 100 KiB before decoding; binary control bytes and malformed UTF-8 are rejected |
| Archive records | At most 64 |
| Combined workspace | 64 entries including inferred/new enclosing folders and retained deleted entries |
| Shared snapshot budget | Combined live metadata/text must fit the existing 2 MiB snapshot contract |

Encrypted archives, split disks, ZIP64, unsupported methods, symlinks and other special Unix file types are rejected. Dependencies and binary assets should be omitted when preparing the archive. No entries are silently skipped: a bad entry rejects the import. Source files are data; imports do not install packages or run scripts.

## High-level design

```mermaid
flowchart TD
  File[Choose ZIP File] --> Cap[Check upload size before arrayBuffer]
  Cap --> Decode[Read records, validate paths and bounded decompression]
  Decode --> Review[Review source paths and choose a new folder]
  Review --> Plan[Build a candidate against the current local tree and buffers]
  Plan --> Limits{Valid names, paths, entry count and combined snapshot?}
  Limits -->|No| Error[Show error; retain current workspace and selection]
  Limits -->|Yes| Models[Construct all new EditorDocuments]
  Models --> Commit[Publish one metadata version and new buffers]
  Commit --> Save[Save draft or share through existing flows]
  File --> Cancel[Cancel invalidates the read request sequence]
```

There is no new server endpoint, database table or permission. The existing file tree, browser draft, export and sharing contracts carry imported content. Existing shared workspaces keep their member/version-controlled single-file operations; importing locally avoids a partially applied multi-file upload to a live room.

## Low-level data and validation

ZIP layout follows [PKWARE's ZIP format specification](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT). The decoder intentionally implements a narrow input profile using the existing fflate Inflate primitive rather than extracting paths onto the host filesystem.

| Data | Fields / purpose |
| --- | --- |
| ProjectEntry | path, kind, text; reviewed source, without trusted workspace IDs |
| Decoding record | compressed range, size, original size, method, checksum; bounded by archive directory |
| Candidate plan | copied tree, combined contents, newly imported contents and folder IDs |
| Stored state | existing FileTree/contents browser draft; no archive metadata persisted |

1. Locate the end record, check its bounds and reject split/large directory layouts. Walk at most 64 central records.
2. Validate normalized path segments with the existing validateName rules. Absolute/traversal/backslash/empty segments, reserved names, duplicate paths and Unicode-normalized collisions fail. Validate local headers against central names, methods, flags and non-streaming sizes. Reject overlapping records; check streaming descriptors.
3. Check declared output sizes before allocation. Stored data must have matching lengths. Deflate input is fed in 256-byte chunks, checking each output chunk against the declared size before copying into a bounded buffer. Forged sizes cannot trigger unbounded retained output. Validate final lengths and CRC32 over decoded bytes, then decode UTF-8 and reject binary controls.
4. Plan the import against the latest local tree and current unsaved buffer values. Apply existing create validation to a new root and inferred ancestors. Track canonical paths separately from generated IDs. A file cannot become a parent; differently cased parent spellings are rejected.
5. Validate the complete live snapshot and its combined sharing budget, retaining deleted metadata in the candidate tree. Return one metadata-version increment and the imported contents. An error returns no partial candidate and changes no input.
6. Construct every new EditorDocument before publishing any buffer/tree state. Existing models stay cached, so active selections and undo managers remain. Expand only imported directories; keep the active document selected. The metadata version triggers the existing unsaved-work navigation guard.

## Code walkthrough and checks

- [import.ts](../src/workspace/import.ts) owns ZIP validation, bounded inflation, CRC checking and pure candidate planning. These are independent of React and storage.
- [ImportProject.tsx](../src/workspace/ImportProject.tsx) owns selection/review, request sequence numbers, modal focus and explicit confirmation. It checks that a read still belongs to the currently open dialog before publishing its result.
- [Workbench.tsx](../src/workspace/Workbench.tsx) supplies current source, constructs fresh buffers and commits the plan in the local workspace. Existing Save draft, ZIP export and Share behavior then apply.
- [import.test.ts](../src/workspace/import.test.ts) exercises real stored/Deflate and streaming archives, traversal/collision rejection, corrupt/forged records, bounds, unchanged inputs, hierarchy inference and combined snapshot limits.
- [import.spec.ts](../tests/browser/import.spec.ts) verifies local undo, fresh imported history, save/reload, actual ZIP export contents, corrected retry, shared editing/undo, mobile layout/focus and cancellation of a delayed File read.

Run npm run check, npm run build, npm run test:browser and npm run test:auth. The existing CI also runs Git, preview and real-Docker regression suites.

This slice teaches file-format trust boundaries, actual versus declared resource limits, all-or-nothing state publication, stable identity allocation and cancellation of asynchronous UI work. Direct folder selection, binary assets, shared-room bulk merge, Git remote cloning and larger project limits remain separate work.
