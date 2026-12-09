# App dependencies and live reload

Date: 2026-12-07. React and Node projects can use additional npm registry packages declared in their saved `package.json`. Saved edits to existing code files update a running app preview without restarting its environment.

## Use it

1. Prepare the base runtime image once: `npm run runtime:setup -- --react` for React, or `npm run runtime:setup` for Node.
2. Edit the project's `package.json` in the shared editor. Add package names and exact, `^`, or `~` semantic versions under `dependencies` or `devDependencies`, for example `"is-number": "7.0.0"`. Save the edit, then start a read-only environment. No `npm install` command is needed in the IDE.
3. The first start for that dependency set downloads packages in a short-lived setup container. The packages are cached in a content-addressed Docker volume. Later starts with the same declared dependencies reuse the volume without downloading again. The running app container has no network access.
4. Run the app. When a collaborator edits and saves an existing code file, the editor syncs that file into the read-only app source mount and reloads the protected preview. React uses a full page reload; Node restarts only its app process inside the existing environment. The environment generation and preview origin remain the same.
5. Use **Restart with saved edits** after changing `package.json` or Vite configuration. New, renamed and deleted source files and folders now sync live; see [file-tree sync](64-live-app-file-tree.md). A new environment generation prepares any new dependency set.

The stock React starter still uses its fixed, checked-in image and requires no project dependency preparation. The Node starter uses only built-in modules until the project declares additional packages.

## Boundaries and data flow

```mermaid
flowchart LR
  A[Saved package.json] --> B[Validate registry names and semver]
  B --> C[Hash dependency manifest]
  C --> D{Cached volume ready?}
  D -->|No| E[Short-lived networked npm setup container]
  D -->|Yes| F[Offline app environment]
  E --> F
  G[Saved code edit] --> H[Validate same file tree and manifest]
  H --> I[Update read-only source bind from host]
  I --> J[React dev server or Node supervisor]
  J --> K[Revision changes; browser reloads iframe]
```

`server/app-dependencies.ts` checks up to 24 direct package names and version specs, rejects local paths and Git/URL specifications, merges the dependency sets of projects in one workspace, and caps the local cache at 32 volumes. The installer writes the validated manifest into its temporary directory, runs `npm install --ignore-scripts`, and verifies that every direct package exists before marking the volume ready. Its CPU, memory, process count, duration, and installed size are bounded (256 MiB installed limit). It downloads only during setup. The project runtime mounts that volume read-only at `/workspace/node_modules`, where Node's package resolver can find it, while the baked React tools remain available in the image. The runtime retains its existing network, memory and process isolation. Package lifecycle scripts and native builds that require them are unsupported. A project `package-lock.json` is not currently used by this preparation path; the manifest hash makes repeat starts reuse the same installed set, while a deleted cache may resolve newer transitive versions.

`server/environments.ts` compares the current saved source tree to the generation's tree. It updates contents and applies safe file-tree changes; package and Vite config changes still need a restart. It writes each changed file through a checked temporary path and advances the source hash after the write. `server/app-manager.ts` polls saved state, clears its bounded asset cache, and publishes a new revision. Node projects load the iframe with that revision in the URL; React projects with HMR enabled keep a stable URL and use the protected Vite WebSocket path described in [React HMR](75-react-hmr.md). React's Vite watcher polls the bind mount; Node's in-container supervisor hashes the small project and restarts its child process after changes.

The app browser suite checks a real npm import in both Node and React, two-user React live reload, Node live reload without a new environment, and the explicit restart path. The model suite checks rejected dependency specifications, source-tree changes, package edits, and read-only volume mounting. Existing member authorization and preview isolation tests remain in the same suite.

## Limits

The feature is for local development. Declared packages now also work in writable Node/React command environments; see [writable package mounts and capture](65-writable-runtime-packages.md). App preview still needs a read-only environment. It does not host public apps, install arbitrary Git or local-file dependencies, run npm lifecycle scripts, or preserve React state through a reload. The workspace remains bounded by its existing 8 MiB text source limit, and the app environment still expires after 15 minutes.
