# Go to Line and Column

Date: 2026-12-02. Extends the navigation feature in PR #8 on its existing branch.

## Requirements and user flow

Press Ctrl+G (Command+G on macOS), or click the current **Ln / Col** position in the status bar. Enter a positive line number, optionally followed by :column, then press Enter or choose **Go**. For example, 12 goes to the start of line 12 and 12:5 goes to column 5 of that line.

The input starts with the current line selected for easy replacement. Escape closes without moving the caret. Successful navigation focuses the editor, collapses its selection at the target, and scrolls vertically and horizontally to show that caret. Existing collaborator presence publishes the new selection; document text and undo/redo content remain unchanged.

| Input/condition | Behavior |
| --- | --- |
| line | Jump to column 1 of that line |
| line:column | Jump to the requested one-based location |
| Column beyond line end | Use the end of that line |
| Empty source or trailing empty line | Valid line with column 1 |
| Zero/negative/fractional/unsafe numbers, malformed input | Show an error and keep the current selection |
| Line beyond current line count | Report the actual line count, with no navigation |
| Position inside an emoji surrogate pair | Move back to the pair's start |
| Code-editor IME composition, loading, no file or rejected access | Disable opening |
| Composition in the location field | Ignore Enter and prevent Escape cancellation until composition ends |

Numbers have no leading zeros. Surrounding input whitespace is ignored. Columns use UTF-16 code units, matching the textarea, Y.Text and existing status bar; a tab counts as one unit. They are not visual tab stops or grapheme-cluster positions. Relative line jumps and line navigation through Quick Open are deferred.

## Design

```mermaid
flowchart LR
  Input[Line or line:column] --> Read[Read current model text at submit]
  Read --> Validate[Parse positive safe integers and actual line count]
  Validate -->|invalid| Error[Keep dialog and selection unchanged]
  Validate -->|valid| Position[Clamp column and protect surrogate boundaries]
  Position --> Selection[Focus and collapse textarea selection]
  Selection --> Mirror[Measure caret in temporary text mirror]
  Mirror --> Scroll[Scroll editor and synchronize line-number gutter]
  Selection --> Presence[Existing relative selection publication]
```

The dialog reads model.value at submission time. A collaborator may have deleted lines while it was open; stale line counts from the opening render cannot authorize a now-invalid target. Validation and applying the selection happen synchronously, so a received update cannot interleave between them.

Opening/canceling does not change the source or selection. Submitting breaks adjacent typing capture, as other navigation actions do, but creates no undo item. Typing before and after the jump can therefore be undone as separate editing groups. Navigation itself is not an edit to undo.

## Code walkthrough

1. [navigation.ts](../src/editor/navigation.ts) is a pure parser/position mapper. It collects LF line starts, validates the requested line, clamps the column before that line's newline and returns offset, actual line and actual column. A surrogate-pair check prevents splitting the two UTF-16 units of an emoji.
2. [GoToLine.tsx](../src/editor/GoToLine.tsx) owns the native dialog, keyboard shortcut, field/error state and composition guards. It leaves other open dialogs in control of focus. A layout effect selects the initial field value after React commits it. Its getText callback supplies the current model at submit.
3. [App.tsx](../src/App.tsx) exposes the status position as the trigger. The accepted offset is passed through the existing restoreSelection function, preserving normal selection state and collaborator presence. Revoked/loading/composing state disables the trigger and closes the dialog.
4. [reveal-caret.ts](../src/editor/reveal-caret.ts) creates a temporary hidden mirror with the textarea's font, spacing, tabs, direction and padding. A DOM Range locates the selected character, including the sentinel for an empty final line. Scroll offsets center that location within browser-imposed bounds. A finally block removes the mirror. Source enters the mirror only through textContent, so markup is never interpreted.

A browser-measured mirror handles long lines, tabs and Unicode more accurately than estimating horizontal position from column times a fixed character width. The vertical line-number gutter is synchronized after scrolling. This reuses the same layout approach as collaborator overlays, without changing those overlays' implementation.

No server route, storage schema, dependency or Docker policy changes are required. Current-file selection remains local UI state and uses the existing authorized collaboration path for presence.

## Verification and limits

Run npm run check, npm run build, npm run test:browser and npm run test:auth. Model tests cover line/column offsets, empty and trailing lines, column clamping, tabs, surrogate boundaries, invalid/unsafe numbers and line-range errors. Browser cases cover shortcuts, selected default input, status-button activation, caret/scroll/gutter position, preserved text and undo/redo, desktop/mobile layouts, validation/errors, dialog composition and focus isolation. A two-client scenario removes lines while the dialog is open, checks fresh validation, then confirms the accepted position updates collaborator presence without giving the navigating client an undo item. Account checks open the dialog before session logout and verify closure/disable afterward.

Synthetic IME checks validate event guards; real OS input-method and broader browser acceptance remain in the editor backlog. Columns retain the editor's existing UTF-16 behavior rather than introducing a different position model.
