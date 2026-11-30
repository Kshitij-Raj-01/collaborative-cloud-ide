# Local browser-to-browser collaboration

Date: 2026-11-30. Initial M2 slice; [cursor overlays](09-collaborator-cursors.md) extend this behavior. not a public collaborative IDE or durable project service.

## Try it

```sh
npm ci
npm run dev
```

This starts Vite at http://127.0.0.1:5173/ and the Hocuspocus server at ws://127.0.0.1:1234. Both bind to loopback. Open the editor, click Create shared room, and open the resulting URL in a second browser window/profile. Shared documents start empty. Alternatively, both browsers can join the same 3-48 character lowercase room name.

Type Hello World in A. In A, replace World with Earth. In B, insert Team at the beginning. Undo in A: B's prefix remains. Undo in B: its prefix is removed. The Undo button and Ctrl/Cmd+Z use the same local history.

Save or download work before deliberately navigating away. Local draft mode still restores its own saved text; joining a room never imports that draft. A shared-room browser snapshot is separate from server state and is not automatically imported on refresh, which would risk duplicating old text. Download is the user-facing file backup. Undo history still resets on refresh.

## What was added

| File | Responsibility |
| --- | --- |
| [collaboration.ts](../server/collaboration.ts) | Loopback relay, accepted origins, room validation, local storage hooks and shutdown. |
| [session.ts](../src/collaboration/session.ts) | Browser provider, WebSocket lifecycle, connection/sync state and advisory presence. |
| [document.ts](../src/editor/document.ts) | Relative selection/history anchors and merging a composition draft with local origin. |
| [composition.ts](../src/editor/composition.ts) | Snapshot a composing document and merge only its new operations. |
| [App.tsx](../src/App.tsx) | Create/join controls, independent room initialization, native input binding and participant locations. |
| [collaboration.spec.ts](../tests/browser/collaboration.spec.ts) | Independent browser contexts, undo, overlap, isolation, reconnect and composition scenarios. |

## Learning walkthrough

### 1. Same document identity, different clients

Each browser owns its own Y.Doc and UndoManager. The provider connects that document to a room name on the WebSocket server. Same room name means shared state; different room names have independent state. There is no permanent host browser.

```text
Native input -> local-origin Yjs transaction -> provider -> relay -> other Y.Doc
                                                              -> textarea update
```

A browser joins with an empty Y.Doc and waits for initial synchronization before enabling editing. This prevents every client from inserting its own copy of a sample document. The room does not borrow localStorage contents.

### 2. Attach the provider to its socket

We explicitly construct a HocuspocusProviderWebsocket, attach the document provider, then connect. Passing a separately managed socket does not automatically attach the document provider in the installed package. Destroy both when the component unmounts so sockets, awareness and listeners do not accumulate.

### 3. Anchor positions to document items

Numeric position 6 changes meaning when another developer inserts before it. Yjs relative positions refer to shared text items instead. Before a remote text transaction, capture the current native selection as relative anchors; afterward resolve them back to offsets and restore the textarea selection.

Undo entries now also store relative selection metadata. Model tests verify an undo caret moves with a remote prefix insertion. Never reuse a cursor anchor captured by a previous empty synchronization transaction for a new local keystroke: doing that caused a caret jump during testing and is explicitly avoided.

### 4. Keep undo local

Only transactions with this editor's origin enter its UndoManager. Incoming provider transactions remain remote. Undo creates another synchronized operation; it is not a rewind of the entire shared document. Concurrent replacements converge, but may produce combined text that humans still need to edit.

### 5. Protect composing text from remote replacement

During IME composition the native textarea temporarily differs from the shared model. Replacing its value on every incoming update would disrupt composition. Comparing its final value to the now-changed live document could also erase remote edits.

CompositionDraft snapshots the Yjs document at composition start. Final native input is applied to that snapshot. We encode only its new operations and merge them into the current live document with the local origin. The merged result retains remote item identities. A candidate merged document is size-checked before applying. The model's composing state and the native textarea are reconciled after commit. Cancelled composition leaves no local edit history.

### 6. Treat presence and durability separately

Awareness advertises a generated session display name and relative selection. The UI shows other participants' line/column and selection size; the [subsequent cursor update](09-collaborator-cursors.md) also draws remote caret/selection overlays. Names and awareness are advisory data, not identity or access permissions.

Synced means the WebSocket handshake completed and pending client updates were acknowledged by the server. It is not a separate disk acknowledgement. The [local storage update](11-sharing-and-storage.md) now writes shared state to disk. Reconnecting goes through synchronization again. Browser offline/online events disconnect/reconnect explicitly; an offline tab can retain edits until reconnect, but refreshing or closing it can lose unsent work.

## Validation recorded

- TypeScript and production build passed.
- 15 model/command tests passed, including anchored undo caret, composition with remote insertion, and composition cancellation.
- 18 Chromium tests passed: original editor tests plus two-browser sync/undo, room isolation/refresh, selection/presence movement, remote edits during synthetic composition, offline edits/reconnect, overlapping replacements, participant departure, room controls and an origin-rejected WebSocket upgrade.
- Browser composition remains synthetic; real OS IME behavior and other desktop browsers still need manual validation.

```sh
npm run check
npm run build
npm run test:browser
```

The test runner starts both services. Use npm run dev:web and npm run dev:sync separately when diagnosing one service. Stop services with Ctrl+C. If the server cannot start because port 1234 is occupied, stop the previous owned instance before retrying.

## Limits and next steps

Local [accounts and authorization](13-accounts-and-access.md) and [file-backed persistence](11-sharing-and-storage.md) are now implemented. Encrypted transport, a production room database, executable server source files, terminals and code execution remain future work. The prototype remains loopback-only. Origin checks complement session/membership verification; non-browser processes can set Origin headers.

Retained state is bounded by 32 room slots and a basic 16-active-connection check; these are prototype guards, not hardened quotas. Each incoming WebSocket payload is capped at 2 MiB. Local editor replacements are capped at 100 KiB, but concurrent remote merges can collectively exceed that UI limit; robust server-side document quotas are deferred. Long editing histories also consume memory and storage. Rooms now survive a process restart through the [local persistence adapter](11-sharing-and-storage.md).

Next: broader native-input validation, then project/file management, authenticated persistence and filesystem reconciliation. Remote-caret rendering is now implemented. M1 and M2 remain in progress until their remaining acceptance gates pass.
