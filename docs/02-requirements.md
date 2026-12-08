# Software requirements specification

Status: proposed acceptance baseline. Product direction is confirmed; local editing is validated in M1, collaboration in M2, and runtime/capacity targets in M3-M5.

## Functional requirements

| ID | Priority | Requirement | Acceptance evidence |
| --- | --- | --- | --- |
| FR-01 | Must | Users authenticate before any project access. | Unauthenticated REST, IDE, WebSocket and preview requests are denied. |
| FR-02 | Must | An owner creates and lists persistent projects. | Refresh retains project; another user cannot list it. |
| FR-03 | Must | Owner starts/stops a workspace and sees real lifecycle state. | Start is idempotent; stop retains files; failed startup reports an actionable error. |
| FR-04 | Must | Our custom IDE provides basic editing, files/folders, tabs and literal search. | Type, select, paste, create, rename, save and reopen a multi-file sample; advanced language tooling is deferred. |
| FR-05 | Must | Invited members collaborate on the same project. | Two separate accounts join separate IDE sessions and see edits and cursors. |
| FR-06 | Must | Concurrent edits converge without silently replacing another user's buffer. | Concurrent same-file scenario converges; tests include reconnect. |
| FR-07 | Must | Supported users can install dependencies and run commands in the runtime. | Run a React/Node sample; Ctrl+C stops it; terminal permissions for collaborators are enforced. |
| FR-08 | Must | Authenticated members can access an allowlisted application preview. | App loads with its assets and HMR; outsider access fails. |
| FR-09 | Must | Saved project files survive stop/start. | Save, stop, restart, inspect file hashes and content. |
| FR-10 | Must | Owner invites/removes collaborators. | Expired/revoked invite fails; removal terminates active project access. |
| FR-11 | Should | Supported Git tooling handles diff, status and commit. | Local sample repository supports changes and commits without storing credentials in platform DB. |
| FR-12 | Must | External file changes are handled without silent editor data loss. | Terminal write, formatter, rename/delete and Git checkout scenarios have explicit outcomes. |
| FR-13 | Should | Owner exports project source. | Export excludes platform secrets and dependencies by documented policy. |
| FR-14 | Must | Important lifecycle and access-management actions are auditable. | Actor, target, action, time and correlation ID recorded without code or tokens. |
| FR-15 | Must | Undo/redo reverses local editing actions without treating remote edits as local history. | Two-user independent undo plus overlapping replacements; typing grouping and selection restoration tested. |
| FR-16 | Must | Native browser input supports selection, composition and Unicode without duplicate edits or cursor corruption. | Paste, emoji, multiline replacement, IME commit/cancel and remote edit during composition are tested on supported desktop browsers. |
| FR-17 | Should | A member can connect an external AI agent to an authorized workspace without sharing provider credentials with CodeRoom. | MCP reads require a scoped token and current membership; proposed edits require same-session review and reject stale file changes. |

## Nonfunctional targets

These are test targets, not measured capabilities.

| ID | Target | Measurement |
| --- | --- | --- |
| NFR-01 | Three active collaborators on one sample project. | Record host CPU/RAM and test for 15 minutes. |
| NFR-02 | Remote edit visibility p95 <= 300 ms on the local test setup. | Timestamp instrumented update sends/applies over at least 100 edits; document clock limitations. |
| NFR-03 | Warm workspace launch <= 15 s; image download excluded. | Measure start request to health-verified ready across five launches. |
| NFR-04 | Membership removal closes active routes within 5 s. | Existing HTTP, WebSocket, terminal and preview sessions tested. |
| NFR-05 | No silent loss of acknowledged saved files on graceful restart. | Reopen and verify files; verify the revision/checkpoint save contract in M3/M4. |
| NFR-06 | Keyboard-operable portal and readable connection/error states. | Keyboard walkthrough; contrast and focus checks. |
| NFR-07 | Project processes cannot access the control-plane DB or host orchestration socket. | Network and filesystem negative tests. |

## Use cases

UC1: Owner signs in, creates project, starts runtime, opens IDE, creates files, runs app, opens preview, stops runtime.

UC2: Owner generates invitation. Collaborator signs in and redeems it. Both open independent IDE sessions and collaborate.

UC3: Owner removes collaborator. Membership changes persist and all affected active access closes; surviving sessions remain usable.

UC4: Runtime or collaboration service fails. UI reports failure, stored files remain, reconciliation avoids duplicate runtimes, and reconnect behavior is explicit.

## Deferred

Public anonymous execution, billing, arbitrary runtime images, Kubernetes, multi-region hosting, embedded AI chat and hosted AI agents, voice/video, full VS Code extension parity, arbitrary language support, custom CRDT implementation, custom text layout/virtualization, advanced syntax highlighting, language servers, debugging, multi-cursor commands and semantic overlap-review UI. Viewer role is deferred until enforceable across the runtime surface.

## Definition of done

A feature meets its acceptance criteria, relevant checks pass, documentation reflects actual behavior, secrets/runtime data are excluded, a focused commit exists, and that commit is pushed to the authorized GitHub remote. Record blocked checks honestly; never call an untested feature verified.
