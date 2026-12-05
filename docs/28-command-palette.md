# Editor command palette

Date: 2026-12-02.

## Requirements and user flow

Press Ctrl+Shift+P (Command+Shift+P on macOS), or choose **Commands**. Type a command name or keyword, use arrow keys to choose, and press Enter or click to run. Escape closes without executing. Ctrl+P remains Quick Open; the new Shift variant does not open both pickers.

The first registry includes Go to file, Go to line, Search workspace, Find in current file, Find and replace, Save draft, Undo, Redo, Toggle line comment and Show keyboard shortcuts. These actions call the existing editor handlers and retain their source/history/access behavior. The palette itself does not edit source or execute shell commands.

| Acceptance criterion | Behavior |
| --- | --- |
| Matching | Case-insensitive literal matching of label/keywords, with NFC normalization |
| Ranking | Exact label, label prefix, label substring, then keyword match; registry order breaks ties |
| Empty query | Show registry order |
| Disabled action | Keep it visible with an explanation; Enter/click cannot run it |
| Keyboard | Arrow keys wrap through enabled results, skipping disabled entries |
| No match/available action | Show the state and leave Enter harmless |
| Execution | Close the palette, then recheck the latest enabled action before invoking |
| Navigation | Transfer focus into the requested tool once; do not replay a closed request |
| Composition/access | Suppress IME actions; close/disable on rejected access |

The registry is a fixed set of application-owned callbacks. It is not a plugin API, an arbitrary-code evaluator or a terminal command prompt. Runtime, Git and access-management commands are not registered in this slice. Fuzzy matching, recent commands, configurable shortcuts and global cross-file action history remain future work.

## Design

```mermaid
flowchart TD
  Context[Current file, readiness, history and access] --> Registry[Action ID, label, keywords, shortcut, enabled and callback]
  Query[Palette query] --> Rank[Read-only literal ranking]
  Registry --> Rank
  Rank --> Results[Combobox/listbox with disabled explanations]
  Results --> Choose[Choose enabled action]
  Choose --> Close[Close native dialog]
  Close --> Recheck[Next frame: latest context/action and modal state]
  Recheck --> Edit[Existing edit/save/find handler]
  Recheck --> Request[Unique request to navigation dialog]
  Request --> Consume[Consume once, even if no longer available]
```

Action identity and presentation are separate from execution. Searching/filtering must never call an action. Each render derives the registry from current model.canUndo/canRedo, active file, readiness, comment support, workspace metadata, composition and access state. Source changes and remote state updates therefore update availability without a separate stale permission cache.

## Execution and focus

The native palette dialog traps focus while open. Its input remains focused, and aria-activedescendant identifies the selected enabled option. Disabled entries remain readable, with a short explanation. The selected result scrolls into view, and paths to source tools remain keyboard operable on mobile/desktop layouts.

Choosing an action closes the dialog synchronously, then schedules execution for the next animation frame. This lets native focus restoration finish before Find or another dialog claims focus. The callback looks up the action again through the latest registry, checks global and action availability, and yields if another dialog has taken control. Unmount and access-disable paths cancel the queued frame.

This matters for actions such as Toggle line comment: the textarea keeps its saved native selection while the user searches in the palette. Once chosen, the existing handler reads the current model and current textarea selection and applies its ordinary validated batch. Canceling or typing in the palette creates no source transaction or undo item.

## One-shot navigation requests

Quick Open, Go to Line and workspace search own their own dialogs. Rather than simulate button clicks or keyboard events, App passes an explicit request ID to the selected component. The shared useCommandRequest hook consumes each ID once. An unavailable target consumes and ignores it; later reconnect/composition/readiness changes cannot replay an old request. A new deliberate action receives a fresh ID.

The original toolbar and keyboard paths remain available. Quick Open now rejects the Shift variant of Ctrl/Command+P so the palette can own that shortcut. Other open dialogs keep control of their own focus/shortcuts; composition in either the editor or palette suppresses action execution and native Escape cancellation until composition ends.

## Code walkthrough

1. [palette.ts](../src/editor/palette.ts) defines EditorAction and the pure ranking helper. Results preserve original action identity without mutating metadata or invoking callbacks.
2. [CommandPalette.tsx](../src/editor/CommandPalette.tsx) owns the dialog, query, available selection, keyboard behavior and deferred guarded execution. A ref supplies the latest registry to a queued action.
3. [App.tsx](../src/App.tsx) builds the current registry from existing handlers. It adds no alternate save/undo/comment implementation, and dispatches fresh navigation request IDs. Find uses a focus-request counter and layout effect so its conditional input is focused only after React commits it, including actions invoked outside a discrete input event.
4. [use-command-request.ts](../src/editor/use-command-request.ts) consumes a target request once. [QuickOpen.tsx](../src/workspace/QuickOpen.tsx), [GoToLine.tsx](../src/editor/GoToLine.tsx) and [WorkspaceSearch.tsx](../src/workspace/WorkspaceSearch.tsx) use the hook to retain ownership of their dialogs.
5. [styles.css](../src/styles.css) reuses the existing picker layout, adds shortcut labels and readable disabled states, and wraps rows on narrow screens.

No server route, dependency, storage schema or permission is added. Save draft still means the existing browser snapshot; shared search still uses authorized saved source; Undo/Redo still affect local actions only. Session rejection closes the palette and prevents new actions. Existing server/document guards continue to enforce actual workspace access.

## Verification and learning

Run npm run check, npm run build, npm run test:browser and npm run test:auth. Model tests verify literal ranking/normalization, stable tie order, retained disabled commands, input immutability and no execution during filtering. Browser cases cover shortcut ownership, no matches, arrow wrapping/skipping, edit/undo/redo/save forwarding, dialog focus transfer, consumed requests across composition, no active file, canceled/IME input and desktop/mobile layout. The account suite opens the palette before logout and verifies closure and disabled reopening.

Full editor regressions retain Quick Open, Go to Line, workspace search, syntax colors, composition, presence and independent undo. Browser suites should run sequentially or with distinct output directories so their trace artifacts do not collide. Synthetic IME checks do not close the existing real OS input-method acceptance backlog.

This teaches a context-sensitive action registry, separation of command discovery from execution, focus handoff between native dialogs and explicit one-shot requests between React components.
