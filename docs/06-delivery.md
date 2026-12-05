# Delivery and verification plan

Revised 2026-11-29 for our own editor plus Yjs. No submission date is confirmed. Work in milestone order; no full VS Code parity promise. Track work in [backlog.json](../planning/backlog.json).

| Milestone | Outcome | Exit evidence |
| --- | --- | --- |
| M0 | Requirements, design and Git baseline | Baseline pushed; updated decisions tracked. |
| M1 | Reliable single-user custom editor | Native input, range operations, selections, paste, composition, Unicode and grouped undo/redo. |
| M2 | Collaborative editor | Two independent browsers, scoped undo, relative selections, reconnect and composition under remote edits. |
| M3 | Identity, projects, files and persistence | Authorized files/tabs/tree, invitations, checkpoints, saved-state recovery and external-change resolution. |
| M4 | Runtime and integrated IDE | Idempotent Docker lifecycle, terminals, protected previews, Git/export and complete access revocation. |
| M5 | Measured release and report | Failure tests, performance evidence, accessibility, reproducible setup and attribution. |

## M1 implementation checklist

- Scaffold React/TypeScript and a testable framework-independent document adapter.
- Use native textarea and Yjs locally; do not add an editor-engine dependency.
- Translate input into range operations without a full-document reset.
- Handle insertion, selection replacement, deletion, paste, line breaks and literal search.
- Capture only local-origin history; split undo groups at paste/commands/selection moves.
- Verify focus, selection direction, Unicode, IME commit/cancel and browser history events.
- Keep size limits explicit; begin with 100 KiB text files as a provisional test bound.
- Document supported desktop browser results. No runtime or public networking needed for this milestone.

## M2 integration checklist

- Pin Yjs and candidate Hocuspocus versions; verify authentication extension points before M3.
- Two independent clients edit overlapping text and converge after all updates arrive.
- Each client undoes its own action without treating remote transactions as local history.
- Test the Hello World overlapping replacement example and record outcomes, not a promised sentence.
- Rebase selections with relative positions; clear departed presence.
- Verify remote edit during IME, reconnect during unsent edits and listener disposal.
- Keep experiments loopback-only until authentication and authorization are implemented.

## Runtime/recovery gates in M3/M4

Verify Docker engine and host capacity. Test formatter writes, rename/delete and Git checkout while files are open. Retain recoverable alternatives on ambiguous changes. Check revisions and materialization after crash. Verify application assets/HMR and removal of active editor, terminal and preview access. Run sample project stop/start and compare saved file hashes.

## Acceptance mapping

| Scenario | Requirements |
| --- | --- |
| Local input and selective history | FR-04, FR-15, FR-16 |
| Two users edit, reconnect and undo | FR-05, FR-06, FR-15, FR-16 |
| Owner creates and reopens project | FR-01, FR-02, FR-03, FR-09 |
| Run and preview sample app | FR-07, FR-08 |
| Invite expires / member removed | FR-01, FR-10, FR-14 |
| External changes, Git and export | FR-09, FR-11, FR-12, FR-13 |

## Validation layers

- Unit/model: range operations, origin-scoped history, relative selection conversion and lifecycle policy.
- Browser: actual selection, native history, composition and multi-user input; synthetic IME events alone do not validate real input methods.
- Integration: persistence constraints, invitation races, document authorization, revision writes and crash reconciliation.
- System: Docker limits, negative filesystem/network access, PTY cancellation and protected previews.

CI advertises only checks that exist. Initial CI checks planning/documents; runtime checks arrive with implementation. Do not mark unexecuted scenarios passed. Custom rendering/virtualization, language servers and semantic conflict-review UI follow the working core.

## Original contribution

Our input binding, editing commands, document adapter, IDE shell, filesystem bridge, orchestration and access integration are original work. Yjs supplies the CRDT and selective history mechanism; browser APIs supply native input/rendering initially. Attribute those boundaries accurately in the report.

## Current environment lifecycle slice

Owner-controlled Node startup, real health readiness, stop, retained source, bounded operation IDs, session leases and recovery are implemented and tested; see [runtime lifecycle](19-workspace-runtime-lifecycle.md). The container is currently an idle Node environment. Terminal/app processes, mutable filesystem integration and protected app-server routing still gate complete M4 delivery.
