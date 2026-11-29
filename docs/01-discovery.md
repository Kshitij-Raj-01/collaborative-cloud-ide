# Discovery and decision register

Baseline date: 2026-11-28. Status: draft requirements, confirmed product direction.

## Problem

Small teams need a complete browser development environment where they can collaborate on a multi-file project, execute its tools, and inspect the running result. Sharing a repository does not provide live editing; sharing a filesystem does not safely merge concurrent editor buffers.

## Confirmed by the product owner

| Decision | Value |
| --- | --- |
| Product | Full browser IDE with multi-user features |
| Build strategy | Existing IDE foundation plus our platform |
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
- Candidate foundation: Eclipse Theia and Open Collaboration Tools (OCT).
- Control platform: React/Vite, Express/TypeScript, PostgreSQL/Prisma.
- Git operations inside the IDE are distinct from commits to this platform repository.

## Open questions

| ID | Question | When needed |
| --- | --- | --- |
| Q1 | What RAM/CPU can Docker use on this machine? | Runtime sizing before M1 |
| Q2 | Is collaboration on this PC sufficient first, or must other LAN machines connect? | Before routing and TLS setup |
| Q3 | Does the college permit an existing IDE foundation? What original contribution must be demonstrated? | Before final project/report scope |
| Q4 | Should every collaborator run commands, or only the host/owner? | During M1 capability evaluation |
| Q5 | Which original-code license should be used? | Before third-party reuse is invited |
| Q6 | Is a permanent host session acceptable for the alpha? | Before finalizing workspace topology |
| Q7 | Is server-side backup/export required in the first demo? | Before M4 |

## Vocabulary

- Project: persistent identity, membership, source files and configuration.
- Workspace: one runnable environment associated with a project.
- IDE session: one user's browser/editor connection; not interchangeable with a project.
- Collaboration session: host/guest live-sharing lifecycle provided by the selected integration.
- Preview: a browser route to an application running inside a workspace.
- Control plane: accounts, permissions, orchestration and lifecycle metadata.
- Runtime plane: editors, language servers, files, terminals and application processes.

## Environment observed

Git 2.43.0, Node 24.13.0 and npm 11.1.0 are available. Git author identity is configured. Docker client is installed but its Linux engine was unreachable during discovery. GitHub CLI was not initially on PATH. No existing application files or ancestor AGENTS.md were found in the inspected project paths.
