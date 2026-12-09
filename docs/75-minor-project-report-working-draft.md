# CodeRoom: Collaborative Browser IDE for Small Development Teams

**Working report content, 2026-12-08.** This is a content draft for the BTech CSE minor-project report. Its final chapter order, cover page, certificate, declarations and formatting will follow the student's previous report when supplied. Replace measured-result placeholders only with observed values from completed tests.

## Abstract

CodeRoom is a browser-based development environment in which invited users edit the same project, observe peer cursors, run selected code and view a protected application preview. It uses an original editor built around native browser input rather than embedding an existing editor engine. Yjs supplies the conflict-free replicated text model; a Node/Hocuspocus server validates access, relays updates and persists document state. A versioned file tree, local account and invitation system, owner-controlled Docker runtime, Git controls and project export complete the small-team workflow. The project is designed and measured as a local minor-project demonstration, not a public hosted IDE. Tests cover overlapping edits, independent undo, reconnect, revocation, restart recovery and bounded execution. A three-browser, 100-edit local check passed; its p95 browser-visible latency was 76 ms in isolation and 358 ms under concurrent test load. A continuous three-browser run then completed 180 edits over 911 seconds with a successful reload and a p95 of 95 ms on the same local host.

## 1. Introduction and problem

Collaborative development often requires a team to coordinate editing, project setup, execution and review across several tools. Commercial collaborative IDEs already exist; CodeRoom's aim is to learn and demonstrate the mechanisms behind a small one. The central problem is to let multiple people edit and run a shared project without silently overwriting peer work or granting every participant host-level execution rights.

## 2. Objectives and scope

1. Build a usable browser editor with files, tabs, search, syntax colors, native input and selective undo.
2. Synchronize concurrent text changes and presence between independent browsers.
3. Persist projects and enforce account, invitation, membership and owner-only runtime controls.
4. Provide bounded React and Node starter workflows with dependency preparation, Docker execution and member-checked preview.
5. Verify recovery, revocation, security boundaries and measured local capacity.

The accepted scope is a loopback single-server demo for a small invited team. VS Code extensions, language servers, shared debugging, arbitrary runtime images and internet-scale multi-tenancy are outside it.

## 3. Existing systems and contribution

VS Code Live Share supports host-led collaborative editing and debugging. Replit offers cloud-based collaborative coding and execution. CodeSandbox offers shared development environments. CodeRoom does not claim to invent collaborative coding or the Yjs CRDT. Its original contribution is the custom editor integration and the end-to-end joining of document sync, selective undo, versioned workspace files, local access control, restricted execution, protected preview and measured failure behavior in one inspectable codebase. Product comparison details should be checked against the vendors' current documentation before submission.

## 4. Requirements

The [software requirements specification](02-requirements.md) defines 16 functional requirements and seven nonfunctional targets. The core acceptance scenarios are account isolation, two or three independent editors, overlap convergence, one-user undo, persistence across restart, owner-controlled execution, member preview, access revocation and source export. The local target for edit visibility is p95 at or below 300 ms; the initial measurement shows this target is not consistently met when six browser workers share the host.

## 5. System design

The [implemented architecture](73-implemented-architecture-and-viva.md) contains the high-level diagram, edit/save sequence, logical data records and run/preview flow. Two important boundaries are:

- **Live document boundary:** The custom browser editor converts native input into range operations on `Y.Text`. Hocuspocus distributes Yjs updates. Each stable file ID has its own document; tree renames do not rename document identity. `Y.UndoManager` tracks the local editor origin, so undo is an operation rather than a whole-file rollback.
- **Execution boundary:** The server materializes a saved project snapshot for Docker. The owner starts environments or commands; members can see authorized status/output and app previews. Containers run without a project network, with restricted capabilities and bounded CPU, memory, processes, time and output. Preview requests pass through a separate local origin and current membership check.

Workspace trees and encoded Yjs documents are kept in per-room JSON records. The identity record holds password hashes, hashed session tokens, access membership, invitations and bounded metadata-only management events. This is a single-process storage design rather than PostgreSQL. Writes replace a flushed temporary record; a sudden crash can still lose edits that were never durably acknowledged.

## 6. Modules implemented

| Module | Responsibility | Main files |
| --- | --- | --- |
| Editor | Native input, range changes, selections and selective history | `src/editor/document.ts`, `src/workspace/Workbench.tsx` |
| Collaboration | Authorized WebSocket document sync and revocation | `server/collaboration.ts` |
| Workspace | Versioned file tree, snapshots, durable local room record | `server/workspaces.ts`, `server/storage.ts` |
| Identity and access | Accounts, sessions, membership, invitations, audit | `server/identity.ts`, `server/identity-http.ts` |
| Runtime | Environment and command lifecycle, Docker limits | `server/environments.ts`, `server/commands.ts`, `server/environment-docker.ts` |
| Preview | Separate local origin, membership and fixed container target | `server/app-manager.ts`, `server/app-docker.ts` |
| Project workflow | React/Node starters, check command, diagnostics and export | `src/workspace/project-templates.ts`, `src/workspace/project-check.ts`, `src/workspace/diagnostics.ts` |

## 7. Verification and results

The project uses unit/model tests, Chromium browser tests, account and authorization tests, Docker runtime tests, app tests and GitHub Actions. With the audit feature, 242 unit/model tests, all 13 account and authorization browser tests, focused React/Node app tests, a Docker file-run test and a production build passed locally. The audit checks verify owner-only retrieval and the absence of raw invitation tokens, command text and source code. Management events are metadata only and bounded to 512 in the local identity record.

The three-browser, 100-edit test passed on a Windows x64 host with 12 logical CPUs and approximately 16 GiB RAM. Isolated p50/p95/max browser-visible latency was 57/76/101 ms; with six browser workers sharing the host it was 152/358/980 ms. The test includes Playwright input and UI polling, and rotates writers sequentially; it is not a simultaneous flood test. Five warm Node environment starts took 6,022, 5,993, 5,994, 5,994 and 5,993 ms from request to health-ready, all below the 15-second target on this host. The prepared image and its download were excluded.

The opt-in 15-minute endurance test passed with three browsers and 180 sequential rotating edits over 911 seconds. Every edit appeared in both peer browsers, and a final reload restored the last value. Browser-visible p50/p95/max was 72/95/138 ms. The test host had 12 logical CPUs, 15.7 GiB RAM, a minimum observed free memory of 1.6 GiB and approximately 21% whole-host CPU busy time. An earlier attempt was invalidated by a Windows host suspend after 54 edits; its long elapsed wall time is not counted. The passing test used an explicit 180-cycle requirement and a host-pause guard.

The [capacity and security review](71-capacity-security-review.md) gives the measured setup and inspected controls. It is a focused review, not a penetration test.

## 8. Capacity and security limits

The single server caps document WebSocket connections at 16 and signed-in accounts at eight established connections each. These are not person-count guarantees because one user may open several documents or tabs. It also caps active environments, commands and file runners. Requests beyond those limits fail. Larger deployments would need shared durable storage, cross-node document messaging, coordinated quotas, WebSocket routing, a runtime queue and representative load tests.

Authentication and membership are checked for HTTP, live documents and preview; active access is revoked. Passwords use scrypt and sessions/invitations are stored by hash. Docker and preview restrictions, account connection limits and preview request/fetch limits reduce risk for invited local use. The implementation does not provide HTTPS/WSS, distributed rate limits, untrusted-tenant isolation or public-hosting guarantees. The local activity log is neither immutable nor a complete history of code edits.

## 9. Conclusion and future work

CodeRoom demonstrates a working collaborative browser IDE for a bounded local team. The strongest learning outcomes are conflict-free text synchronization, selective undo, authentication across HTTP and WebSocket boundaries, durable state, process lifecycle and restricted code execution. The measurements show both useful behavior and real limits: three browsers converge in tested workflows, warm Node starts meet the local target, and edit latency under shared test load can miss the stated p95 goal. Future work would first improve operational robustness and scaling; advanced language services, debugging and production hosting are separate projects.

## References to verify in final format

- [Yjs documentation](https://docs.yjs.dev/)
- [Hocuspocus documentation](https://tiptap.dev/docs/hocuspocus/)
- [Docker security overview](https://docs.docker.com/engine/security/)
- [OWASP WebSocket Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html)
- [VS Code Live Share FAQ](https://learn.microsoft.com/en-us/visualstudio/liveshare/faq)
- [Replit collaboration](https://replit.com/collaboration)
- [CodeSandbox collaboration](https://codesandbox.stream/docs/learn/repositories/collaborate-share?tab=repositories)

## Demonstration sequence

Follow the five-step [viva demonstration](73-implemented-architecture-and-viva.md#demonstration-script). Prepare two signed-in browser contexts, a React starter, one intentional TypeScript error, a second member account and the owner Activity tab. Keep the Docker image prepared before the demo. Show the failing check and clickable diagnostic, peer edits and selective undo, preview access, member removal and resulting denial, and persistence after restart. Quote the measured limits accurately.
