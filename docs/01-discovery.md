# Discovery and decision register

Baseline date: 2026-11-28. Direction revised: 2026-11-29. Status: draft requirements, confirmed product direction.

## Problem

Small teams need a complete browser development environment where they can collaborate on a multi-file project, execute its tools, and inspect the running result. Sharing a repository does not provide live editing; sharing a filesystem does not safely merge concurrent editor buffers.

## Confirmed by the product owner

| Decision | Value |
| --- | --- |
| Product | Full browser IDE with multi-user features |
| Build strategy | Our own editor and IDE shell; Yjs collaboration |
| Developer | Solo |
| Environment | Local Docker first |
| Repository | Kshitij-Raj-01/collaborative-cloud-ide, public |
| Delivery date | Unknown; earlier 10-11 day estimate is no longer the schedule baseline |

## Working assumptions

These let design proceed and are not presented as confirmed requirements.

- First supported application stack: TypeScript/JavaScript, Node.js and React.
- Small trusted-team alpha; target three collaborators on one project initially.
- Local operator controls who may register; no anonymous public execution.
- Persistent projects survive workspace stop/restart.
- Initial roles: owner and collaborator. Viewer is deferred until terminal, filesystem, Git and preview restrictions can all be enforced.
- Confirmed editor strategy: native browser textarea first, custom input binding and commands, Yjs document state/undo; no existing editor engine.
- Control platform: React/Vite, Express/TypeScript, PostgreSQL/Prisma.
- Git operations inside the IDE are distinct from commits to this platform repository.

## Open questions

| ID | Question | When needed |
| --- | --- | --- |
| Q1 | What RAM/CPU can Docker use on this machine? | Runtime sizing before M4 |
| Q2 | Is collaboration on this PC sufficient first, or must other LAN machines connect? | Before routing and TLS setup |
| Q3 | What original contribution and demonstration does the college require? | Before final project/report scope |
| Q4 | Should every collaborator run commands, or only the owner? | Before runtime permissions in M4 |
| Q5 | Which original-code license should be used? | Before third-party reuse is invited |
| Q6 | Which desktop browsers and input methods must be supported first? | Before editor acceptance in M1/M2 |
| Q7 | Is server-side backup/export required in the first demo? | Before M4 |

## Vocabulary

- Project: persistent identity, membership, source files and configuration.
- Workspace: one runnable environment associated with a project.
- IDE session: one user's browser/editor connection; not interchangeable with a project.
- Collaboration session: authenticated Yjs synchronization connection to a stable file ID; no browser host is required.
- Preview: a browser route to an application running inside a workspace.
- Control plane: accounts, permissions, orchestration and lifecycle metadata.
- Runtime plane: editors, language servers, files, terminals and application processes.

## Environment observed

Git 2.43.0, Node 24.13.0 and npm 11.1.0 are available. Git author identity is configured. Docker client is installed but its Linux engine was unreachable during discovery. GitHub CLI was not initially on PATH. No existing application files or ancestor AGENTS.md were found in the inspected project paths.
