# React and Node starter projects

Date: 2026-12-07. The immediate goal is a demonstrable React/Node project workflow within a one-week submission window. This document records the starter-file slice. The subsequent fixed React runtime and protected preview are documented in [the React app guide](61-react-app-preview.md).

## Current workflow

In a local workspace, choose **New project**, select **React + TypeScript** or **Node.js**, enter a folder name, and choose **Create project**. The starter appears under that folder without changing existing files or undo history. Save draft to retain it locally; **Share this workspace** creates the collaborative server copy. A collision or workspace-size limit leaves files unchanged. The picker does not download packages or run commands.

The React starter contains `package.json`, Vite configuration, HTML entry, TypeScript settings, React components and CSS. It uses the same pinned React/Vite versions as CodeRoom's local build. A generated sample was type checked and built with the existing local toolchain. The Node starter is a dependency-free command-line program: select `src/index.js` in the shared workspace and use **Run file** with the existing Docker runner. React now has a protected live app preview; arbitrary HTTP servers do not.

## One-week priority order

1. Added a safe, bounded dependency preparation path for the fixed React starter. The image is cached rather than downloading on every start. Untrusted project scripts run in Docker.
2. The React app process now runs in its Docker environment with an authenticated, separate-origin preview. Member access, outsider denial and revocation are covered by the app browser suite.
3. Make project creation, dependency preparation, run, stop and preview available as explicit buttons with clear progress and errors. Preserve terminal access for custom commands.
4. Run a two-account React/Node acceptance demo, failure/recovery checks and full CI. Finish setup and report evidence.

Arbitrary npm packages, Next.js, unrestricted network access, VS Code extensions and production hosting are outside this one-week target. The starter may also be exported and built with a normal local Node installation. The fixed React preview has an end-to-end test; full FR-07/FR-08 still require broader dependency and app-process support plus HMR.

## Code walkthrough

- `project-templates.ts` declares bounded text files and pinned React dependencies.
- `ProjectTemplate.tsx` collects the project type and destination folder.
- `Workbench.tsx` reuses the atomic ZIP import planner, so new files are validated together and existing editor buffers remain untouched.
- `project-templates.test.ts` checks integration with the workspace tree; the browser test checks creation, sharing and persistence across navigation.
