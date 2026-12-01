# Whole-workspace ZIP export

Date: 2026-12-01. Local source-export slice of TOOLS-001. Docker is now available on the development host; runtime execution and the filesystem bridge remain separate milestones.

## Use it

Click **Download workspace** in the collaboration bar. The archive extracts into a workspace/ directory with the existing file/folder hierarchy, including empty folders and empty files. The active-file **Download** control remains available for exporting just that file.

| Mode | Source captured |
| --- | --- |
| Local editor | The tree and every live file's current text at click time, including unsaved cached buffers and closed tabs; unopened files use the restored local draft |
| Shared workspace | The server's saved Yjs state for every live file at request time, including files not open in this browser |

Deleted entries, browser recovery buffers, undo histories, awareness, invitations, accounts, server credentials and installed dependencies are not platform data included in the export. Files intentionally written in your project are included regardless of their names. Shared offline/unsent edits are not merged into the server export: use individual downloads or recovery downloads to retain them. The shared export button waits for the active file's synchronized state; this is not a durable-save acknowledgement for all cached files.

Export does not save a browser draft, modify source, rename files, clear unsaved indicators or reset undo. Errors leave the workbench available. A local workspace with no active file or with no files can also be exported. Recovered interrupted input remains a separate explicit download.

## Data and authorization

GET /api/workspaces/:room/export requires an authenticated owner or collaborator. Membership is checked before reading the tree or document states. Missing credentials return 401, inaccessible/removed membership returns 404, and unrelated origins are rejected. An export does not create an unknown workspace or grant access to it.

The response uses application/zip, an attachment filename, Content-Length, Cache-Control: no-store, and exposes Content-Disposition to the accepted browser origin. The filename is an ASCII slug prefixed with coderoom-, preventing project titles containing slashes, quotes or control characters from becoming paths or injected headers.

The server snapshots the current in-memory saved tree and encoded documents synchronously. Each Yjs state is loaded into a detached temporary document to read its code text; that document is then destroyed. This avoids attaching providers or modifying the live collaborative document. The export is a source archive, not a copy of the server data directory.

## Archive validation and bounds

- At most 64 logical entries, including tombstones in the input tree.
- Live filenames use the same canonical filename checks as the explorer.
- Missing parents, file-as-parent relationships, folder cycles, duplicate IDs, duplicate sibling names and missing text are rejected.
- Paths are derived from validated tree segments beneath a fixed workspace/ root. Caller-supplied full paths are not accepted.
- The total UTF-8 source and entry-path budget is 8 MiB. This accommodates the normal 64-entry editor bound and can reject larger collaborative merges without changing the project.
- ZIP uses stored entries without compression. This avoids spending compression CPU on the collaboration server or editor thread. Archive metadata adds a small overhead beyond the source/path budget.

The archive uses the pinned [fflate 0.8.3 library](https://github.com/101arrowz/fflate), which supports both browser and Node ZIP creation. Its MIT license remains applicable. Client code loads the ZIP module only when local export is requested.

## Code walkthrough

1. [archive.ts](../src/workspace/archive.ts) validates the tree, constructs full relative paths and encodes text as UTF-8. A fixed top-level folder and a prototype-free entry map also avoid special JavaScript property-name hazards such as a file named __proto__.
2. [workspaces.ts](../server/workspaces.ts) implements exportSnapshot and the authorized HTTP route. A single-process snapshot is built before response headers are committed, so validation failure sends JSON rather than a half-written ZIP.
3. [Workbench.tsx](../src/workspace/Workbench.tsx) captures local models or fetches the protected server archive. It validates the shared response MIME type and download filename, creates a temporary Blob URL, starts a browser download and revokes the URL. Concurrent export clicks are bounded by a workbench-level busy flag.
4. [App.tsx](../src/App.tsx) exposes the download and progress state, prevents export during active composition, and displays the resulting message without changing editor history or saved flags.

## Verification and remaining work

Model tests unpack the generated ZIP and verify UTF-8/CRLF preservation, empty files/folders, deleted-file exclusion, prototype-like names, path validation, bounded size, safe filenames, an empty project and detached reading of unopened Yjs documents. Browser tests inspect downloaded bytes, closed/unsaved local content and preserved undo. Protected browser tests cover renamed/unopened shared files, live edits, owner/collaborator access, anonymous/outsider/origin rejection, removal and network-failure recovery. Desktop/mobile export controls are inspected.

Run npm run check, npm run build, npm run test:browser and npm run test:auth. TOOLS-001 remains in progress because integrated Git workflows are not implemented. ZIP import, runtime source-file materialization, external-change reconciliation and command execution remain future work. The exporter never extracts an archive or executes project code.
