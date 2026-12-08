# React and Node starter projects

Date: 2026-12-07. The immediate goal is a demonstrable React/Node project workflow within a one-week submission window. This document records the starter-file slice. Direct creation in a team room is explained in the [shared starter walkthrough](67-shared-project-starters.md). Runtime and preview details are in the [React guide](61-react-app-preview.md) and [Node guide](62-node-web-preview.md).

## Current workflow

Choose **New project** in a local or shared workspace, select **React + TypeScript** or **Node.js**, enter a folder name, and choose **Create project**. A local starter appears without changing existing files or undo history; save the draft or share the workspace to collaborate. In a shared workspace, the server creates the whole starter atomically and all members see it without a separate share step. A collision, stale file-list version, or workspace-size limit leaves files unchanged. The picker does not download packages or run commands. Open Runtime and choose **Run project** to start a shared app.

The React starter contains `package.json`, Vite configuration, HTML entry, TypeScript settings, React components and CSS. It uses the same pinned React/Vite versions as CodeRoom's local build. A generated sample was type checked and built with the existing local toolchain. The Node starter includes a dependency-free HTTP server at `src/server.js` and a CLI example at `src/index.js`. Select the CLI file and use **Run file**, or run the HTTP server in a read-only Node environment with its protected app preview.

## One-week priority order

1. Added a safe, bounded dependency preparation path for the fixed React starter and additional declared npm registry packages. The image and package volumes are cached rather than downloading on every start. Untrusted project scripts run in offline Docker environments.
2. React and Node app processes now run in their Docker environments with an authenticated, separate-origin preview. Member access, outsider denial and revocation are covered by the app browser suite.
3. Project creation, automatic dependency preparation on environment start, run, stop, live reload of saved code and file-tree changes, and preview are available with clear status and errors. Terminal access remains for custom commands.
4. The app browser suite covers two-account React edits, new component files, Node module creation, access revocation and restart. Finish setup and report full CI evidence.

Git and local-file npm dependencies, package lifecycle scripts, Next.js, unrestricted app network access, VS Code extensions and production hosting are outside this one-week target. The starter may also be exported and built with a normal local Node installation. React and direct-script Node previews, extra registry packages and live reload of saved code and file-tree changes have end-to-end tests; full FR-07/FR-08 still require broader process support and state-preserving HMR. See [dependency and reload details](63-app-dependencies-and-live-reload.md) and [file-tree sync](64-live-app-file-tree.md).

## Code walkthrough

- `project-templates.ts` declares bounded text files and pinned React dependencies.
- `ProjectTemplate.tsx` collects the project type and destination folder.
- `Workbench.tsx` reuses the atomic ZIP import planner, so new files are validated together and existing editor buffers remain untouched.
- `server/workspaces.ts` uses the same planner for shared rooms, persists all new Yjs documents and tree metadata in one record, and rejects stale versions. Workspace membership is checked before and after the HTTP request body is read.
- `project-templates.test.ts` checks integration with the workspace tree; the browser test checks creation, sharing and persistence across navigation.
