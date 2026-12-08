# Declared packages in writable environments

Date: 2026-12-07. Writable Node and React command environments can now import npm packages declared in project `package.json`. Package preparation still occurs in a short-lived setup container; the running environment remains offline. App previews still use read-only environments.

## Try it

1. In a shared Node or React project, add a supported npm registry dependency to `package.json` and save it.
2. In Runtime, select Node.js or React, enable **Writable runtime files**, and start the environment. CodeRoom prepares and caches declared packages automatically.
3. Run a command that imports the package. Files you write under `/workspace` can be captured on Stop and reviewed for import into the shared editor. The package cache is excluded from that capture.

## Mount and capture design

```mermaid
flowchart LR
  A[Saved package.json] --> B[Validated cached package volume]
  B --> C[Read-only mount at /dependencies]
  D[Saved project text] --> E[Writable /workspace tmpfs]
  C --> F[Internal node_modules symlink]
  E --> G[Node or React command]
  F --> G
  G --> H[Stop and capture project text]
```

`server/environment-docker.ts` mounts the package volume read-only at `/dependencies`. Its fixed startup command copies saved source into the 16 MiB writable working copy, then creates `/workspace/node_modules` as a link to that mount. This lets Node resolve project imports without copying package data into the small tmpfs. The container retains its no-network, unprivileged, read-only-root and resource limits.

`server/environments.ts` stores the validated dependency volume name in the environment record so recovery and capture know which generation used the internal link. `server/runtime-export.ts` skips only the root `node_modules` link when it points exactly to `/dependencies` for such a generation. Other symlinks and special files still fail capture. The package volume is never imported into the editor; stopped environments retain only bounded text for review.

The real Docker test starts a writable Node project with a declared package, confirms it imports offline, edits a project file, stops the environment, and checks that capture contains the text edit without `node_modules`. React uses the same mount path; its base tools remain in the runtime image.
