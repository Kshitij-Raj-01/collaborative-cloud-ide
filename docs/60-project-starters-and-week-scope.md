# React and Node starter projects

Date: 2026-12-07. The immediate goal is a demonstrable React/Node project workflow within a one-week submission window. This first slice creates project files; it does not claim that dependency installation or a live application preview already works in CodeRoom.

## Current workflow

In a local workspace, choose **New project**, select **React + TypeScript** or **Node.js**, enter a folder name, and choose **Create project**. The starter appears under that folder without changing existing files or undo history. Save draft to retain it locally; **Share this workspace** creates the collaborative server copy. A collision or workspace-size limit leaves files unchanged. The picker does not download packages or run commands.

The React starter contains `package.json`, Vite configuration, HTML entry, TypeScript settings, React components and CSS. It uses the same pinned React/Vite versions as CodeRoom's local build. A generated sample was type checked and built with the existing local toolchain. The Node starter is a dependency-free command-line program: select `src/index.js` in the shared workspace and use **Run file** with the existing Docker runner. HTTP servers cannot yet be previewed through CodeRoom.

## One-week priority order

1. Add a safe, bounded dependency preparation path for the fixed React starter. Cache installed packages rather than downloading on every start. Keep untrusted project scripts out of the control process.
2. Run the project process in its Docker environment and provide an authenticated, separate-origin app preview. Verify member access, outsider denial and revocation.
3. Make project creation, dependency preparation, run, stop and preview available as explicit buttons with clear progress and errors. Preserve terminal access for custom commands.
4. Run a two-account React/Node acceptance demo, failure/recovery checks and full CI. Finish setup and report evidence.

Arbitrary npm packages, Next.js, unrestricted network access, VS Code extensions and production hosting are outside this one-week target. The starter may be exported and built with a normal local Node installation in the meantime. Do not mark FR-07/FR-08 complete until dependency installation and the protected preview pass real end-to-end tests.

## Code walkthrough

- `project-templates.ts` declares bounded text files and pinned React dependencies.
- `ProjectTemplate.tsx` collects the project type and destination folder.
- `Workbench.tsx` reuses the atomic ZIP import planner, so new files are validated together and existing editor buffers remain untouched.
- `project-templates.test.ts` checks integration with the workspace tree; the browser test checks creation, sharing and persistence across navigation.
