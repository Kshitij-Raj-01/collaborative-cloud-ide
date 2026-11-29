# ADR 0002: Build our editor and use Yjs for collaboration

Date: 2026-11-29. Status: accepted by product owner. Supersedes [ADR 0001](0001-ide-foundation.md).

## Decision

Implement our editor and IDE shell in React/TypeScript using native browser input APIs. No Monaco, Theia, CodeMirror, Ace, Code OSS or other prebuilt editor engine. Reuse Yjs for shared document state and selective undo; do not implement a new CRDT. Begin with a native textarea for input, selection and rendering; custom rendering is a later milestone, not a prerequisite.

React/Vite, Express, PostgreSQL/Prisma and Docker remain proposed supporting components. Hocuspocus is the candidate authenticated Yjs transport/persistence service; pin and validate package versions during implementation. xterm.js may provide terminal emulation later: it is not the code-editing engine.

## Why

The owner wants deeper learning in text editing, input handling, undo, real-time synchronization and IDE systems. A custom engine increases implementation and accessibility work, so milestones begin with single-user correctness rather than full runtime integration. Full VS Code parity is not a release promise.

## Implementation boundaries

- Use one Y.Doc with one Y.Text per text file, addressed by stable file ID rather than path. Rename preserves identity; delete tombstones it and closes access.
- Expose a document adapter with read, replace-range, observe, undo and redo operations. First local implementation uses Yjs in one browser; network collaboration is added only after local input tests pass. This avoids two competing text authorities and two undo stacks.
- Each editor instance has its own local transaction origin and UndoManager. Track local-origin edits, not incoming updates or filesystem imports. Group typing intentionally; split groups at paste, selection moves and explicit commands.
- Browser native history and application undo must not both apply the same action. Route keyboard shortcuts and supported history input events through one controller; test platform/browser variations.
- Preserve IME composition. Initial local editor commits a composition as a coherent action. Collaborative composition requires rebasing local intent through incoming edits; do not overwrite composing input or replace the entire shared string. A passing composition/remote-edit scenario is a release gate for that feature.
- Store shared selections as Yjs relative positions. JavaScript/textarea offsets use UTF-16; user-facing delete and movement must respect character boundaries. Test emoji and non-Latin input.
- Synchronization does not establish semantic correctness. Overlap warnings are a later enhancement; no mandatory owner approval per keystroke.

## Acceptance gates

1. Local insert, delete, replacement, paste, selection and grouped undo/redo; no duplicate edits during composition.
2. Two independent Yjs clients converge on concurrent edits and retain separate undo histories.
3. Browser input binding preserves selection and local history under remote updates and composition.
4. Persistence, reconnect and filesystem reconciliation preserve state or expose an explicit recoverable conflict.
5. Only then add authenticated projects and Docker execution. Unauthenticated local editor experiments bind to loopback and do not execute user code.

## Consequences

We own input binding, editing commands, accessibility, selection mapping, file state and later rendering. Syntax highlighting, diagnostics, multi-cursor editing, custom virtualization and language servers are separate features. Native textarea is an intentional initial implementation, not a claim that custom text layout has been built.

## References

- [Yjs selective undo and tracked origins](https://docs.yjs.dev/api/undo-manager)
- [Browser composition events](https://developer.mozilla.org/en-US/docs/Web/API/Element/compositionstart_event)
