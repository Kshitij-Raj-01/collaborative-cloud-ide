# Duplicate lines and collaborative undo

Date: 2026-12-03.

## Requirements and user flow

With the editor focused, press **Alt+Shift+ArrowDown** to duplicate lines below, or **Alt+Shift+ArrowUp** to duplicate above. The command palette exposes **Duplicate lines above** and **Duplicate lines below** on desktop and mobile. The shortcut guide lists both directions.

The command copies whole logical lines. With a caret, it copies the current line. With a range, it copies every touched line, excluding a final line reached only at column one. Afterward, the same relative caret/range is placed in the new copy. A backward selection stays backward. This behavior is independent of file language.

| Acceptance criterion | Behavior |
| --- | --- |
| Caret | Copy the entire current line, retaining the relative column in the new copy |
| Range | Copy touched lines, retaining relative endpoints and selection direction |
| Boundary | A range ending just after a newline excludes the next line |
| Final line | Add a separator when the original last line has no newline |
| Empty line/document | Produce one additional blank line |
| History | One command is one undo item; repeats are separate items |
| Collaboration | Insert the copy without deleting/replacing original text identities |
| Limits | Validate the resulting UTF-8 file size before mutation |
| Availability | Require an open ready file; block composition, sharing, invalid rooms and rejected access |
| Navigation | Focus the editor and reveal the copied range's active endpoint |

Example: selecting `aa\nbb\n` before `cc` and duplicating below produces `aa\nbb\naa\nbb\ncc`. The selection moves to the copied first two lines; `cc` is not copied. Duplicating a final `last` line produces `last\nlast` without adding a final newline. Duplicating above selects the new upper copy at the original numeric offsets.

## High-level flow

```mermaid
flowchart TD
  Input[Editor shortcut or command palette] --> Guard{Open, ready and outside composition?}
  Guard -->|No| Skip[Leave source unchanged]
  Guard -->|Yes| Capture[Read current model and native selection]
  Capture --> Plan[Compute logical line block and one insertion]
  Plan --> Validate[Existing model checks resulting UTF-8 size]
  Validate -->|Too large| Error[Show error without text or history mutation]
  Validate -->|Valid| Apply[One local-origin Yjs transaction]
  Apply --> Selection[Map selection into the new copy and reveal its active endpoint]
  Apply --> Peers[Existing document transport shares insertion]
  Apply --> Undo[One selective undo item]
```

No API, data table or dependency is added. The existing document transport, per-file undo manager, browser draft and shared persistence retain responsibility for source state.

## Low-level algorithm and data

The pure duplicateLines function accepts normalized text, a UTF-16 Selection and an above/below direction. It returns one Replacement plus the resulting Selection. Invalid offsets, reversed/out-of-range ranges, split surrogate pairs and invalid directions are rejected.

1. Find the beginning of the line containing selection.start. If the selected range ends immediately after a newline, use its preceding newline as the final touched position.
2. Find the newline ending the last touched line, or use EOF. The copied body excludes that final separator while preserving all internal newlines, indentation, tabs, Unicode and empty lines.
3. Above: insert body plus newline at the first line start. The new copy occupies the old offsets, so the copied selection retains its original offsets.
4. Below a newline-terminated block: insert body plus newline immediately after its separator. Below an unterminated final block: insert newline plus body at EOF.
5. Below: shift both selection endpoints by body.length + 1 UTF-16 units. Preserve direction. Above: use no endpoint shift.

The model's existing replace method checks the complete result against the 100-KiB UTF-8 limit before entering its Yjs transaction. Explicit history boundaries prevent repeated commands from grouping together or merging with earlier typing. Anchored before/after selections provide the usual undo/redo restoration. The UI uses the current textarea range and model text when the action actually runs, including palette dispatch after its modal closes.

The existing revealCaret layout mirror measures the copied active endpoint; the gutter follows the textarea's resulting scroll. This avoids assuming that a logical column equals a fixed pixel width for tabs or Unicode.

## Why collaboration identity matters

The original lines retain their CRDT identities. The copied lines receive new identities. If one developer copies `first` while another edits the original into `fiREMOTErst`, both updates survive; the copy contains the text captured at duplication time. Undoing the copy leaves `fiREMOTErst` intact. The other developer can independently undo their REMOTE insertion.

A peer can also edit inside the newly inserted copy. If its creator then undoes duplication, the peer's inserted characters remain, even if the surrounding copied characters/newline disappear. For example, duplicating `one` below, inserting PEER into its copy, then undoing duplication leaves `onePEER`. This is selective text undo, not an atomic rollback of everybody's later work. Owner review is not introduced for ordinary collaborative text operations.

## Code walkthrough and verification

- [duplicate-lines.ts](../src/editor/duplicate-lines.ts) owns line boundaries, separator placement and selection mapping without UI/model mutation.
- [App.tsx](../src/App.tsx) registers two palette commands, handles the textarea-only shortcut, checks availability/composition and forwards one insertion through the existing model. Palette actions also use its existing execution-time guard.
- [duplicate-lines.test.ts](../src/editor/duplicate-lines.test.ts) verifies boundaries, missing final separators, blank/Unicode/tab lines, backward ranges, separate repeated undo items, atomic size rejection, offline concurrent edits and peer text inside the copy.
- [duplicate-lines.spec.ts](../tests/browser/duplicate-lines.spec.ts) verifies native range restoration, keyboard/palette parity, save/reload history reset, composition guards, empty views, two-user independent undo, mobile palette usability and caret reveal.

Run npm run check, npm run build, npm run test:browser and npm run test:auth. CI also retains Git, preview and real-Docker regressions. The four new browser scenarios capture desktop/mobile screenshots for inspection.

This feature teaches logical-line boundary rules, UTF-16 versus UTF-8 limits, position mapping, CRDT identity and the difference between selective undo and snapshot rollback. Moving lines, multiple cursors and arbitrary selected-character duplication remain separate commands.
