# Live app file-tree sync

Date: 2026-12-07. A running read-only React or Node app now receives saved source-file and folder additions, renames, moves and deletions. Collaborators can add a React component or Node module and see the preview update without restarting the environment.

## Try it

1. Open an owned shared workspace, create a React or Node starter, start its environment and run the app.
2. Add a source file under the project folder. Write and save its code, then import it from the existing app entry. The protected preview reloads automatically for both owner and member.
3. Rename or delete that file and update its imports. During the intermediate edit the app may show an import error; once the saved files are consistent, the preview recovers. Package manifest or Vite configuration changes still require **Restart with saved edits**.

## How it works

```mermaid
flowchart LR
  A[Saved collaborative tree] --> B[Compare with running generation]
  B --> C{Package or Vite config changed?}
  C -->|Yes| D[Show restart guidance]
  C -->|No| E[Create folders and write changed files]
  E --> F[Remove deleted files and folders]
  F --> G[Advance source revision]
  G --> H[Node restarts child or React reloads]
```

`server/environments.ts` compares paths and file bytes against the generation's last synced snapshot. Type replacements at the same path need a restart. Otherwise it creates new folders in parent-first order, writes new and changed files through unique temporary files, removes deleted files, then removes empty folders in child-first order. Every existing path and parent is checked against the known source root before mutation. A filesystem failure stops the environment so an incomplete sync cannot continue silently. The source hash advances only after the whole update succeeds.

`server/app-manager.ts` already polls saved workspace state and invalidates its bounded asset cache when the source hash changes. The Node supervisor sees the changed project fingerprint and restarts the app child. Vite polls the React source mount. The browser receives the new revision and reloads its protected iframe, so all connected members see the same result.

The model test covers add, rename and removal plus package/config rejection. The Docker browser suite covers a new React component appearing in two accounts and a new Node module imported by a running app. Full page reload remains; component state is not preserved. This applies to read-only app environments, within the existing 64-entry and 8 MiB workspace bounds.
