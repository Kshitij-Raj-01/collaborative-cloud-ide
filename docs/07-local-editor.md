# Local editor implementation

Date: 2026-11-29. First M1 slice implemented; complete M1 acceptance remains open for real input-method and additional desktop-browser validation.

## Run

Node.js 24 and npm are required. From the repository root:

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:5173/. Vite binds to loopback only. No Docker, database, account or external API is needed for this slice.

## Implemented behavior

- Original React/TypeScript shell and native textarea editing; no prebuilt editor engine.
- Line numbers, selection/line/column status, two-space indentation/outdent, matching indentation on Enter and literal search with next/previous selection. Indentation now uses [prefix-only collaborative batches](34-collaborative-indentation.md) and is also available through Commands.
- Y.Text document adapter with range edits, Unicode-safe replacement boundaries and a 100 KiB UTF-8 text limit.
- Per-instance transaction origin and selective Y.UndoManager history; typing capture, command boundaries, undo/redo selection restoration and interception of supported native history events.
- Composition buffering: intermediate input remains native; commit is one model operation. Subsequent duplicate final input is a no-op.
- Explicit Save draft to this browser's localStorage and main.ts download. Drafts restore as initial content, with a fresh undo stack. Browser storage may be unavailable; download remains independent.
- Unsaved-change warning, keyboard navigation escape (Escape then Tab), theme adaptation and a narrow layout.

Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redoes, Ctrl/Cmd+F finds, Ctrl/Cmd+S saves the browser draft. Native textarea retains selection, navigation and character deletion behavior. The original slice used numeric history selections. The [collaboration update](08-local-collaboration.md) now uses relative-position history/selection anchors.

## Checks executed locally

- TypeScript typecheck passed.
- 12 model/command tests passed, including concurrent Yjs-client convergence and independent undo at the model level.
- 10 Chromium browser tests passed: typing/replacement/history, indentation, search, draft restore, synthetic composition, native history event, size rejection, download/narrow layout, emoji input/deletion and runtime-error/layout screenshots.
- Production build passed.
- Dark/light desktop and narrow screenshots inspected; corrected light-theme contrast and encoding artifacts.

Run checks with:

```sh
npm run check
npm run build
npx playwright install chromium
npm run test:browser
```

CI installs its own Chromium browser and runs the same suite. Local results do not establish that the remote workflow has finished.

## Important limits

Historical M1 scope described below; see the [collaboration update](08-local-collaboration.md) for current networking behavior. One main.ts buffer. TypeScript is a filename/language label, not a connected language server. No syntax highlighting, file management, network collaboration, authentication, runtime execution, terminal or project filesystem yet. Draft save is local plain-text browser storage, not collaborative persistence or backup. No claim that undo survives refresh.

Synthetic composition events check our event lifecycle but cannot prove real OS input-method behavior. Before closing M1: manually test Hindi/non-Latin IME composition commit/cancel, paste/drag/drop with real inputs, and keyboard shortcuts on the selected desktop browsers. M2 must test remote edits during composition and relative cursor mapping before collaboration is considered complete.
