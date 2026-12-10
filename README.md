# Collaborative Cloud IDE

For the invited-team HTTPS ingress and future multi-host design, see the
[Oracle demo deployment path](docs/84-oracle-demo-deployment.md).
For a laptop-hosted public demo at `ide.kshitij-raj.tech`, see the
[Cloudflare Tunnel deployment path](docs/96-laptop-tunnel-demo.md).

A browser development environment for small teams to edit, run, and preview a project together. Built with our own browser editor and IDE shell, with Yjs for collaborative document synchronization.

**Status:** custom editor with JS/TS/JSON/Python syntax colors, collaboration and cursors, files/folders/tabs, workspace sharing, saved-workspace library, accounts and invitations, local persistence, ZIP export, React/Node starters, bounded Docker runners, protected previews, live reload, workspace Git and shared commands implemented. Opt-in writable runtime text captures support explicit conflict-checked import. PostgreSQL network storage, JSON/SQLite migration, durable file-run workers and [dedicated workspace workers](docs/95-workspace-runtime-workers.md) are available for a single primary; horizontal control-plane scaling, state-preserving HMR and long-lived resumable terminal sessions remain future work.

## Confirmed direction

- Owner: Kshitij Raj; solo developer.
- Public GitHub repository: `Kshitij-Raj-01/collaborative-cloud-ide`.
- Our own code editor using native browser APIs; no prebuilt editor engine.
- Yjs for shared text and selective undo; initially a native textarea input/rendering surface.
- Local Docker first. No cloud deployment or paid infrastructure currently required.
- Submission date unknown; delivery uses milestones rather than a fixed deadline.
- Working name only; branding can change without changing the repository.

## Design documents

1. [Discovery and decisions](docs/01-discovery.md)
2. [Software requirements](docs/02-requirements.md)
3. [Architecture, HLD, LLD and flows](docs/03-architecture.md)
4. [Data model and API contract](docs/04-data-and-api.md)
5. [Design system and product flows](DESIGN.md)
6. [Security and trust boundaries](docs/05-security.md)
7. [Delivery plan and acceptance tests](docs/06-delivery.md)
8. [Git and contribution workflow](CONTRIBUTING.md)
9. [Current custom-editor decision](docs/adr/0002-custom-editor-yjs.md)
10. [Files, folders and tabs walkthrough](docs/10-workspace-files.md)
11. [Collaborator cursor implementation and learning guide](docs/09-collaborator-cursors.md)
12. [Superseded foundation decision](docs/adr/0001-ide-foundation.md)
13. [Workspace sharing and local storage walkthrough](docs/11-sharing-and-storage.md)
14. [Saved workspaces and naming walkthrough](docs/12-workspace-library.md)
15. [Accounts, session security and workspace permissions](docs/13-accounts-and-access.md)
16. [Invitation lifecycle, security and acceptance flow](docs/14-workspace-invitations.md)
17. [Workspace ZIP export and code walkthrough](docs/15-workspace-export.md)
18. [Docker file runner, filesystem checkpoints and code walkthrough](docs/16-docker-file-runner.md)
19. [Static HTML/CSS preview and browser isolation walkthrough](docs/17-static-workspace-preview.md)
20. [Local workspace Git workflow](docs/18-workspace-source-control.md)
21. [Workspace runtime lifecycle and recovery](docs/19-workspace-runtime-lifecycle.md)
22. [Workspace commands, shared output and process cleanup](docs/20-workspace-commands.md)
23. [Shared command history and explicit recall](docs/21-command-history.md)
24. [Literal Find and Replace, batch operations and selective undo](docs/22-find-and-replace.md)
25. [Quick Open, file matching and keyboard navigation](docs/23-quick-open.md)
26. [Go to Line, column validation and caret scrolling](docs/24-go-to-line.md)
27. [Workspace text search and verified result navigation](docs/25-workspace-search.md)
28. [Syntax highlighting, lexical scanning and native input layers](docs/26-syntax-highlighting.md)
29. [Line comments, selection mapping and collaborative undo](docs/27-line-comments.md)
30. [Command palette, action registry and guarded execution](docs/28-command-palette.md)
31. [File/folder moves, stable identity and metadata concurrency](docs/29-workspace-moves.md)
32. [ZIP project import, bounded decoding and atomic state changes](docs/30-workspace-import.md)
33. [Duplicate lines, selection mapping and collaborative undo](docs/31-duplicate-lines.md)
34. [Python file execution and fixed multi-language runtime profiles](docs/32-python-file-runner.md)
35. [Python syntax colors, lexical rules and native-input rendering](docs/33-python-syntax.md)
36. [Collaboration-safe indentation, minimal batches and offline undo](docs/34-collaborative-indentation.md)
37. [Find matching options, Unicode boundaries and replacement parity](docs/35-find-match-options.md)
38. [Workspace search options, bounded matching and request semantics](docs/36-workspace-search-options.md)

## Local checks

Before the React/Node viva demo, run `npm run demo:doctor`. It checks Node.js 24, local project packages, development ports, Docker and the Node/React images without downloading or changing anything. Add `-- --python` if the demo will run Python, or `-- --tests` to check Playwright Chromium for automated browser tests. Follow each failing line's setup command, then rerun the check. See the [demo preflight guide](docs/87-demo-preflight.md).

To create a starter without typing scaffolding commands, choose **New project** in a local or shared workspace and select React + TypeScript or Node.js. In a shared room, all members see the new project immediately. Prepare the local runtime image once with `npm run runtime:setup -- --react` for React or `npm run runtime:setup` for Node. In a shared workspace, open Runtime, choose the project folder and click **Run project**. It selects the runtime, starts the environment, and opens a protected preview. Select **Check project** to check React types or Node entry syntax and share the result. Select **Download project ZIP** to take one project's saved files outside CodeRoom. Add npm registry packages in the saved project manifest; environment startup prepares them automatically. Saved code edits and file-tree changes reload the preview. See the [shared project walkthrough](docs/67-shared-project-starters.md), [one-click walkthrough](docs/66-one-click-project-run.md), [quick check walkthrough](docs/69-project-quick-check.md), [project export walkthrough](docs/70-project-zip-export.md), [starter workflow](docs/60-project-starters-and-week-scope.md), [React guide](docs/61-react-app-preview.md), [Node guide](docs/62-node-web-preview.md), [dependency/live reload guide](docs/63-app-dependencies-and-live-reload.md) and [file-tree sync walkthrough](docs/64-live-app-file-tree.md).

React type-check errors can open their current project file and line directly from shared command output. See the [diagnostic navigation walkthrough](docs/72-react-diagnostic-navigation.md). The [capacity and security review](docs/71-capacity-security-review.md) records measured three-user collaboration and the current local limits. An [account connection cap](docs/88-fair-collaboration-connections.md) keeps one user from occupying all document sync slots.

Protected app previews also have [per-account request and fetch budgets](docs/89-preview-request-budgets.md), so one member's repeated asset requests do not consume unlimited local Docker fetches.

For a code-level explanation and viva demonstration, use the [implemented architecture guide](docs/73-implemented-architecture-and-viva.md). It distinguishes the working local design from the earlier proposal.

Workspace owners can review bounded, metadata-only management activity in **Manage access → Activity**. See the [audit and release measurements guide](docs/74-management-audit-and-release-measurements.md).

Node.js 24 is required. Install pinned dependencies and open the local editor:

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:5173/. `npm run dev` starts the editor and local collaboration server together. Click Share this workspace to copy your current files, or Create shared room for an empty room. Open the room URL in another local browser session. Shared rooms persist under data/workspaces; see [sharing and storage](docs/11-sharing-and-storage.md), [collaboration setup](docs/08-local-collaboration.md) and [local-editor behavior](docs/07-local-editor.md).

For the optional two-process collaboration demo, run `npm run test:cluster` with Docker Desktop available. It verifies cross-node editing and recovery; see [local two-server synchronization](docs/78-local-multi-server-sync.md) for setup and limits.

CodeRoom now offers local 24-user test coverage, encrypted offline backup commands, longer interactive terminals, and TypeScript/JavaScript LSP-backed autocomplete. See [team capacity, backup, and language assistance](docs/90-team-scale-backup-language.md) for commands and limits.

Automatic declaration-level merge proposals, richer runtime comparisons, an opt-in transactional SQLite mode, and one-click saved package scripts are described in [semantic merge, database mode, and package scripts](docs/91-semantic-merge-database-scripts.md).

An opt-in [PostgreSQL network database mode and migration](docs/92-postgresql-network-database.md) now stores primary account/workspace/document state outside the local data directory. It remains a single-primary mode.

An opt-in [durable file-run queue and separate worker](docs/93-runtime-worker-queue.md) execute bounded Node/Python file jobs outside the API process in PostgreSQL mode. Long-lived environments, commands and app previews still run on the primary.

```sh
npm run check
```

This checks design documents, TypeScript and model tests. Run `npm run build` for production output and `npm run test:browser` for Chromium interaction tests (install its browser first with `npx playwright install chromium`). The browser runner uses two sequential shards with fresh services/data and separate artifact directories, keeping each run within the prototype workspace cap. Filters are forwarded to both shards; an explicit --shard is passed through as one invocation.

Create your first local account after starting the server; it becomes owner of pre-account saved rooms. Invite collaborators through Manage access → Invitations, or add registered emails under Members. Run npm run test:auth for the separate authentication/authorization browser suite. See the [upgrade and permissions guide](docs/13-accounts-and-access.md) and [invitation flow](docs/14-workspace-invitations.md).

## First implementation milestone

Build a reliable single-user editor first: typing, replacement, selection, paste, composition and grouped undo/redo. Then add Yjs network synchronization, projects/files, persistence and runtime execution in that order. See M1 in the delivery plan. Local editing and the first collaboration slice are available. Remote-caret/selection overlays are implemented; real OS input-method and broader browser validation remain open. The Docker file runner, static HTML/CSS preview and bounded React/Node development servers are available.

## Repository boundaries

Keep source, migrations, tests, and safe example configuration in Git. Keep real environment files, credentials, databases, workspace source volumes, installed tools, dependencies, and logs out of Git. Public source does not mean public workspace access.

## Attribution

Supporting libraries, including Yjs, retain their own licenses and notices. Our editor engine and shell are original code. No license for our original code has been selected yet; a public repository alone does not grant an open-source license.

## Run code locally

Start Docker Desktop and run `npm run runtime:setup` for Node.js, or `npm run runtime:setup -- --python` when you need Python. Installed images are reused without downloading them again. Open an owned shared workspace, select a JavaScript/TypeScript/Python file and click Run file. Owners can stop runs; members can view output. See the [runner guide](docs/16-docker-file-runner.md) and [download policy](docs/59-runtime-download-policy.md).

## Preview HTML locally

Open an HTML file in a shared workspace and choose Preview HTML. Local CSS links are supported; Refresh preview captures saved edits. Scripts and external resources are disabled. See the [preview guide](docs/17-static-workspace-preview.md). Run npm run test:preview for the isolated browser checks.

## Workspace source control

With Git installed on the server, open Source control in a shared workspace to review changes, compare saved files and create owner-only local commits. After one-time GitHub App setup, workspace owners can choose **Connect with GitHub**, select a repository, and publish a committed project to a dedicated GitHub branch. See the [source-control walkthrough](docs/18-workspace-source-control.md) and [GitHub publishing guide](docs/76-github-publishing.md). Run npm run test:git for isolated browser verification.

## Ask ChatGPT about a file

In a signed-in shared workspace, open a file and choose **AI agents → Continue with ChatGPT**. Sign in through OpenAI, select an available model, optionally check up to three related files, then choose **Edit open file**, **Create file beside open file**, or **Explain open file**. Edits and new files show a line-by-line review before approval; explanations leave the code untouched. You can [cancel a long request](docs/84-ai-request-cancellation.md). CodeRoom [blocks common credential files and recognizable secrets](docs/85-ai-secret-guard.md) before sending source to the model. This local flow requires an eligible ChatGPT plan and has [CodeRoom request limits](docs/83-ai-usage-limits.md). See the [ChatGPT guide](docs/78-chatgpt-in-app.md), [related-file guide](docs/82-ai-related-file-context.md) and [AI review guide](docs/81-ai-proposal-line-review.md).

## Connect an external AI agent

In a signed-in shared workspace, choose **AI agents → Advanced: connect Codex or Claude Code on this computer → Create connection**, then copy the setup command for your own Codex or Claude Code app. The local MCP connection lets that app read workspace files and propose edits or new files/folders. CodeRoom applies a proposal only after you review it and approve; a concurrent file or tree change rejects it. Provider accounts stay in their own apps. See the [external AI agent guide](docs/77-external-ai-agents.md).

## Start a workspace environment

With Docker Desktop running and npm run runtime:setup completed, open Runtime in a shared workspace. Owners start/stop a health-checked Node, Python or fixed React environment; members see status. Bounded commands and terminal sessions run in the environment. React starters and direct-script Node HTTP apps have protected previews, cached declared npm packages and live reload for saved code and file-tree changes. Writable Node/React command environments can also import declared packages; see the [lifecycle guide](docs/19-workspace-runtime-lifecycle.md), [React guide](docs/61-react-app-preview.md), [Node guide](docs/62-node-web-preview.md), [dependency/live reload guide](docs/63-app-dependencies-and-live-reload.md) and [writable packages walkthrough](docs/65-writable-runtime-packages.md).

## Run workspace commands

Open Runtime, start the environment and enter a command such as node main.ts. Members share output and can review retained command history; owners execute/cancel or copy earlier commands back into the input. Copying never executes a command. The source snapshot is read-only, /tmp lasts until environment stop, and cancel/time/output limits stop that generation. See the [command walkthrough](docs/20-workspace-commands.md) and [history guide](docs/21-command-history.md). npm run dev prints the selected backend port and handles OS-reserved default ports without changing Windows network settings.

## Find and replace

Use Ctrl+F and Show replace, or Ctrl+H, to replace literal text in the current file. Replace all is one undo step; empty replacement deletes matches. See the [Find and Replace walkthrough](docs/22-find-and-replace.md) for batch validation, collaborative undo and limits.

## Go to a file

Press Ctrl+P (Command+P on macOS) or choose Quick open file in the toolbar. Search by file name or full path, then use arrows and Enter or click a result. Closed files reopen with their cached text and undo. See the [Quick Open walkthrough](docs/23-quick-open.md).

## Go to a line

Press Ctrl+G (Command+G on macOS), or click the status bar's Ln / Col position. Enter line or line:column, such as 12:5. The editor validates against current text and scrolls to the caret without editing source or creating undo entries. See the [Go to Line walkthrough](docs/24-go-to-line.md).

## Search across files

Choose Search workspace or press Ctrl+Shift+F. Local search includes unsaved buffers; shared search uses server-saved files. Open a result to select its match; changed source requires a refreshed search. See the [workspace-search walkthrough](docs/25-workspace-search.md).

## Syntax colors

JavaScript, TypeScript, JSON and Python files now have lexical syntax colors. Native text handles selection, clipboard, IME and undo; unsupported files and forced-color mode use plain native text. See the [syntax-highlighting walkthrough](docs/26-syntax-highlighting.md) for tokenization, rendering bounds and grammar limits.

## Toggle line comments

Use Ctrl+/ (Command+/ on macOS), or the toolbar comment button, to toggle the current/selected lines. Script files use // and Python uses #; JSON and unsupported formats remain unchanged. The batch is one undo step and preserves indentation. See the [line-comment walkthrough](docs/27-line-comments.md).

## Command palette

Press Ctrl+Shift+P (Command+Shift+P on macOS), or choose Commands, to search editor actions. Arrow keys skip unavailable commands; Enter runs the selected action through its existing handler. Ctrl+P still opens files. See the [command-palette walkthrough](docs/28-command-palette.md).

## Move files and folders

Use Move to folder on an explorer row, choose a destination and confirm Move. Files and nonempty folders keep their IDs, open buffers and text undo. Collisions and folder cycles are rejected. See the [workspace-moves walkthrough](docs/29-workspace-moves.md).

## Import an existing project

In a local workspace, choose Import ZIP in the explorer, select a text-source ZIP, review the paths and choose a new folder name. Import preserves your current files; Save draft keeps the result after refresh, and Share this workspace makes its shared copy. See the [import guide](docs/30-workspace-import.md) for formats and size limits.

## Duplicate lines

Press Alt+Shift+ArrowUp/ArrowDown in the editor, or choose Duplicate lines above/below in Commands. The current or selected logical lines are copied in one undo step; the selection follows the new copy. See the [duplicate-lines walkthrough](docs/31-duplicate-lines.md) for boundary rules and collaborative undo behavior.

## Run Python

Run `npm run runtime:setup -- --python` to prepare the Python image only when needed, open a .py file in an owned shared workspace, then choose Run file. Standard-library and sibling source imports work; output is shared with members. See the [Python runtime guide](docs/32-python-file-runner.md) for limits and the code walkthrough.

## Python syntax colors

Open a .py file to color Python keywords, strings, comments and numbers. Native editing, composition, selection and shared undo keep their existing behavior. See the [Python syntax walkthrough](docs/33-python-syntax.md) for the lexer, bounds and grammar limits.

## Indent and outdent

Use Tab/Shift+Tab in the editor or choose Indent/Outdent in Commands, including on mobile. Selected lines change only their whitespace prefixes, preserving peer edits to the body and one-step undo. See the [indentation walkthrough](docs/34-collaborative-indentation.md) for caret/boundary rules and offline merge tests.

## Find matching options

In Find/Replace, toggle Aa for case sensitivity and Whole word for identifier-boundary matches. Navigation and replacement use the same options; Replace all stays one undo step. See the [matching-options walkthrough](docs/35-find-match-options.md) for Unicode rules and code details.

## Workspace search options

Search workspace supports Aa and Whole word too. Choose options, then Search; changing an option clears old results. Local search includes current buffers, while shared search uses saved source with membership checks. See the [workspace options walkthrough](docs/36-workspace-search-options.md).

## Supply program input

In an owned shared workspace, enter Standard input before choosing Run file. Python input() and Node stdin reads receive up to 2048 UTF-8 bytes followed by EOF. See the [input guide and code walkthrough](docs/37-run-standard-input.md).

## Review file runs

Choose Show output and select an earlier Run history entry to inspect its original Node/Python output. Latest run (live) returns to current output; Stop run always targets the current job. See the [run-history guide and code walkthrough](docs/38-file-run-history.md).

## Clean line endings

Choose Trim trailing whitespace in Commands to remove line-end spaces and tabs from the active file in one undoable action. Cleanup is explicit; Save draft does not trim automatically. See the [cleanup guide and code walkthrough](docs/39-trim-trailing-whitespace.md).

## Choose a workspace runtime

In Runtime, choose Node.js 24, Python 3.14 or React + Vite before Start environment. Python environments support standard-library and local-source commands such as python -E -s -B -u main.py. Stop before switching profiles. See the [Python environment guide](docs/40-python-workspace-environments.md) and [React app guide](docs/61-react-app-preview.md).

## Import command-created files

Enable Writable runtime files before starting an environment. After commands finish, stop it and choose Review runtime changes. Import is explicit and blocked on editor conflicts or a changed review revision. Captured text survives restart until imported/discarded; the working copy is limited to 16 MiB. See the [runtime file synchronization guide](docs/41-runtime-file-sync.md).

## Resolve runtime conflicts

Runtime file review now supports Compare plus Keep editor/Use runtime per changed path. Import combines your choices atomically and still rejects stale reviews or inconsistent folder choices. See the [conflict-resolution guide and walkthrough](docs/42-runtime-conflict-resolution.md).

## Supply input to workspace commands

In Runtime, enter Command standard input before Run command. Shell, Node and Python commands receive up to 2048 normalized UTF-8 bytes followed by EOF. Raw input is omitted from shared history. See the [command-input guide and walkthrough](docs/43-workspace-command-input.md).

## Interactive terminal

In Runtime, enable Interactive terminal mode before Run command. Use /bin/sh -i for a shell or python -u main.py for live prompts. The starting session can type, resize, interrupt and send EOF; members see output. Sessions are bounded to 60 seconds. See the [terminal design and code walkthrough](docs/44-interactive-terminal.md).

## Resume captured runtime files

After stopping a writable environment, choose Resume captured runtime to continue from its retained text without importing it. Later conflict review keeps the original editor baseline. Processes and /tmp are not resumed; declared npm packages are remounted from the cache. See the [resume guide and code walkthrough](docs/45-resume-runtime-capture.md).

## Write merged runtime files

In runtime file review, choose Use merged text to combine changes yourself. Compare offers buttons to copy either version into the draft. Import validates and publishes the combined result to collaborators. Drafts are temporary and refreshing review clears them. See the [manual merge guide and code walkthrough](docs/46-manual-runtime-merge.md).

## Compare runtime changes by line

In runtime file review, choose Compare, then Show line differences to see numbered additions and deletions from the original to each version. Large comparisons show explicit bounds and retain the full versions. See the [line comparison design and walkthrough](docs/47-runtime-line-differences.md).

## Review every difference row

Line comparisons now offer Show all unchanged lines and previous/next pages for large results. Every page stays bounded to 400 rows; file changes reset navigation. See the [comparison navigation guide and walkthrough](docs/48-runtime-diff-navigation.md).

## Keep a merged draft before leaving

Choose Download merged draft beside a merged-text field to save a UTF-8 .merged.txt copy before refreshing or closing review. This leaves editor/runtime files unchanged. See the [draft download guide and walkthrough](docs/49-download-merge-draft.md).

## Load a saved merged draft

Use Load merged draft beside a merged-text field to bring a UTF-8 draft back into the current review. Existing drafts require replacement confirmation; shared files still change only through explicit guarded import. See the [draft loading guide and walkthrough](docs/50-load-merge-draft.md).

## Format JSON without rewriting values

Open a .json file and run Format JSON from Commands. It changes only whitespace, preserves token text and uses one selective undo step. Invalid or oversized results are rejected. See the [JSON formatting design and walkthrough](docs/51-format-json.md).

## Jump between paired brackets

In JS/TS/JSON/Python, place the caret beside a bracket and run Go to matching bracket from Commands. Strings/comments are skipped; unbalanced or ambiguous script slash syntax reports an error. See the [navigation design and walkthrough](docs/52-matching-bracket.md).

## Check JSON syntax

Run Validate JSON from Commands in a .json file to see the first syntax issue with line/column and Go to JSON error. Diagnostics clear when local or peer edits change the source. See the [JSON validation design and walkthrough](docs/53-json-validation.md).

## Select a paired block interior

Place the caret beside a code bracket and run Select bracket contents from Commands to select its interior without changing text. See the [selection design and walkthrough](docs/54-select-bracket-contents.md).

## Expand selection outward

Place the caret inside a code bracket pair and run Expand selection to brackets from Commands. Each repeat grows the selection to the next outer pair, including delimiters. See the [expansion design and walkthrough](docs/55-expand-bracket-selection.md).

## Wrap selected text

Run Wrap selection in parentheses, brackets or braces from Commands. It keeps selected text inside the new pair; with just a caret, it inserts an empty pair. See the [wrapping design and walkthrough](docs/56-wrap-selection.md).

With text selected, typing `(`, `[` or `{` also wraps the selection. At a code gap, typing an opening bracket inserts a pair and the matching closing key skips its generated closer. See the [keyboard wrapping walkthrough](docs/57-type-to-wrap-selection.md) and [caret pairing walkthrough](docs/58-auto-pair-brackets.md).
