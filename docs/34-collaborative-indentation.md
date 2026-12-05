# Collaboration-safe indentation

Date: 2026-12-03.

## Problem and requirements

Tab/Shift+Tab previously rebuilt the selected block and replaced it as one text range. Even though only indentation appeared to change, the operation deleted and recreated the line bodies and their CRDT identities. A peer editing those original characters while offline could merge against the deleted originals rather than the newly copied body. The same replacement also created history for an outdent that changed no text.

Indentation now edits only whitespace prefixes. Use **Tab** or **Shift+Tab** with the editor focused, or choose **Indent** / **Outdent** in Commands. Palette actions work on mobile without requiring a physical Tab key. Escape then Tab continues to leave the editor.

| Acceptance criterion | Behavior |
| --- | --- |
| Collapsed Tab | Insert two spaces at the caret, including inline positions |
| Selected Tab | Insert two spaces at the start of each touched logical line |
| Shift+Tab | Remove up to two leading spaces or one leading tab from touched lines |
| Caret outdent | Operate on its logical line even at column one; clamp a caret inside removed whitespace |
| Boundaries | Exclude a next line reached only by ending a range at column one |
| Selection | Preserve direction and map endpoints through only the actual whitespace edits |
| Original source | Preserve line bodies/newlines and their Yjs identities |
| Undo | One batch per command; no transaction or undo item when outdent changes nothing |
| Growth | Reject the entire command if the final UTF-8 text exceeds 100 KiB |
| Availability | Require an open ready file and block composition, sharing, invalid/rejected views |
| Mobile | Reuse the current native selection through explicit palette actions |

This retains the editor's fixed two-space policy. A leading tab counts as one removable indentation unit; a mixed space/tab prefix removes its leading one/two spaces first. It does not expand tabs, infer project style, reformat source or move lines. Selected blank lines receive indentation too. A range ending after a newline excludes the next empty line, while a caret on a final empty line can indent it.

## High-level flow

```mermaid
flowchart TD
  Action[Editor Tab or Commands Indent/Outdent] --> Guard[Current editor/readiness/composition checks]
  Guard --> Capture[Current model and native selection]
  Capture --> Plan[Plan sorted prefix-only insertions/deletions]
  Plan --> Map[Map endpoints; preserve selection direction]
  Map --> Model[Existing replaceMany validates full UTF-8 result]
  Model -->|No edits| Noop[Keep text and history unchanged]
  Model -->|Too large| Error[Show error before mutation]
  Model -->|Valid| Apply[One local-origin Yjs transaction]
  Apply --> Restore[Restore native selection and focus]
  Apply --> Peer[Existing document transport and selective undo]
```

No server endpoint, stored table, metadata operation or permission is added. The existing per-file Y.Text, undo manager, shared transport and saved-source persistence carry these edits. The fix is in how the editor expresses an operation, not in conflict resolution at the server.

## Low-level contract and selection mapping

| Data | Meaning |
| --- | --- |
| Selection | UTF-16 start/end and native direction |
| Indentation command | Sorted Replacement[] plus resulting Selection |
| Prefix insertion | Empty range at a line start, text containing two spaces |
| Prefix deletion | Range containing only one/two leading spaces or one leading tab, empty text |
| Inline Tab | Single empty range at a collapsed caret, text containing two spaces |

The planner rejects invalid/inverted/out-of-range offsets and split surrogate pairs. A selected block is enumerated by logical newline positions. Each affected prefix becomes a separate edit; an outdent omits lines with nothing to remove.

Both selection endpoints are mapped through the ordered edits. Insertions at an endpoint move it past the inserted spaces, preserving the original command's boundary policy. A position inside deleted whitespace clamps to its line start after preceding deltas. Other positions shift by the total insertion/deletion length before them. Direction stays unchanged. For example, backward [0,4] in `a\nb\nc` becomes backward [2,8] in `  a\n  b\nc`; the third line is excluded.

The existing replaceMany method validates all ranges and the final UTF-8 size, then applies edits right to left in one Yjs transaction. This avoids shifting later offsets while mutating and retains identities between the whitespace edits. Explicit history boundaries make a repeated command a separate undo step. An empty batch returns before history or document mutation.

Outdent at a caret in column one now removes the logical line's prefix. The earlier block reconstruction considered only the substring up to that caret, so it could miss indentation entirely. Carets inside a removed prefix are clamped instead of becoming negative or selecting a different body character.

## Collaboration example

Two browsers start with `alpha\nbeta`. One goes offline and indents both lines; the other replaces the l in alpha with REMOTE. On reconnect, both see `  aREMOTEpha\n  beta`. Undoing the indentation leaves `aREMOTEpha\nbeta`. The peer can independently undo their replacement to restore `alpha\nbeta`.

The line bodies are never deleted by indentation. Relative positions anchored inside them move past the new prefix and return when that prefix is undone. The equivalent offline outdent case is tested too. Concurrent edits to indentation itself still follow the ordinary CRDT merge/undo rules; this does not impose a global formatting lock or overwrite a peer's whitespace snapshot.

## Code walkthrough and checks

1. [commands.ts](../src/editor/commands.ts) changes indent from one reconstructed replacement to a pure prefix-edit batch and endpoint mapping. Newline remains a separate single-replacement command.
2. [App.tsx](../src/App.tsx) forwards indentation batches to replaceMany while retaining newline's existing replace path. The shared command application checks current editor availability, and palette actions call the same indentation handler as keyboard input.
3. [indentation.test.ts](../src/editor/indentation.test.ts) verifies exact whitespace-only ranges, backward/end-boundary mapping, inline/caret/blank/Unicode cases, no-op history, atomic growth rejection, repeated undo groups, offline indent/outdent merges and original-body relative anchors.
4. [indentation.spec.ts](../tests/browser/indentation.spec.ts) verifies native selection restoration, keyboard/palette parity, no-op/column-one outdent, composition and size guards, empty-view disabling, Escape/Tab navigation, actual offline browser convergence and mobile actions.

Run npm run check, npm run build, npm run test:browser and npm run test:auth. CI retains Git, preview and real-Docker/Node/Python regression suites. Desktop/mobile screenshots show the block selection and palette actions.

The expanded browser suite reached the product's 32-workspace cap when all scenarios shared one test server. [test-browser.mjs](../scripts/test-browser.mjs) now runs two sequential [Playwright shards](https://playwright.dev/docs/test-sharding), each starting the existing isolated servers with a fresh data directory. Fully-parallel test selection distributes scenarios between the invocations. The real workspace cap is unchanged. Each shard writes into its own editor-shard-1/editor-shard-2 output directory under work/editor-browser-results by default, or under a supplied --output path. The default is outside other suites' test-results cleanup. A failed child stops the runner with its failure code. Test filters are forwarded, and an explicitly supplied --shard bypasses automatic splitting. Direct targeted npx playwright test commands remain available for small acceptance checks.

CI also exposed a real, existing runtime cleanup race: cancelling a job can finish its attach stream before Docker's removal request returns. The completion path then tried another removal, received an already-in-progress error and blocked later jobs as unconfirmed cleanup. [runs.ts](../server/runs.ts) now shares one in-flight removal promise per job across cancellation, completion and recovery. The promise is cleared after completion/failure so later genuine cleanup attempts remain possible. Cleanup ownership checks and failure blocking remain in the Engine. A held-removal regression in [runner.test.ts](../src/workspace/runner.test.ts) deterministically releases attach while removal is pending, verifies only one removal is invoked, and proves a later job can run.

This teaches why an operation's visual result is insufficient for collaboration correctness: minimal edits preserve shared character identity. It also demonstrates right-to-left batches, position mapping, selective undo and offline concurrency tests. Configurable tab width, automatic style inference and full-document formatting remain separate work.
