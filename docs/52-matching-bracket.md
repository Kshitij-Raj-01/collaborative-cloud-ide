# Go to matching bracket

Date: 2026-12-05.

## Requirements and use

In a ready .js, .ts, .json or .py file, place the caret immediately before or after a code bracket and choose Commands, Go to matching bracket. The command supports parentheses, square brackets and braces. It collapses the selection onto the paired bracket, returns focus and scrolls the caret into view. Invoking it again at the destination returns to the original bracket.

If a bracket is at the caret, it takes precedence over one immediately before it. For a nonempty selection, the active endpoint is used: start for backward selections and end otherwise. The destination is the position before the paired character. Navigation does not edit text, mark the file dirty or add undo history; it breaks the current edit history group just like Go to line.

Strings, JSON property strings and comments are excluded using the existing lexical scanner. JavaScript template strings and Python interpolated strings are skipped as whole strings, including interpolation bodies. This is lexical navigation, not parsing. The scanner cannot distinguish JavaScript regex literals from division, so any script slash outside strings/comments produces an unsupported-syntax error instead of a potentially incorrect jump. Python division does not have that ambiguity and remains supported. Angle brackets, JSX/template syntax and grammar-complete interpolation navigation are outside this command's scope.

The active file must have balanced, consistently nested code brackets. A mismatch or unclosed bracket anywhere in the file reports an error without moving the caret. A caret away from a recognized pair also reports an error. Unsupported file types and composition disable the action. Input remains bounded to 100 KiB of UTF-8.

## Design

```mermaid
flowchart TD
  A[Palette: Go to matching bracket] --> B[Check language, readiness and composition]
  B --> C[Read current text and active selection endpoint]
  C --> D[Complete bounded lexical scan]
  D --> E[Skip strings and comments]
  E --> F[Build typed bracket stack and bidirectional pair map]
  F --> G{Balanced and safely supported?}
  G -->|No| H[Report error; keep text and selection]
  G -->|Yes| I[Find pair at caret, otherwise immediately before caret]
  I --> J[Collapse caret at destination and reveal]
```

## Code walkthrough

1. src/editor/matching-bracket.ts validates the current position and UTF-8 size. It calls syntaxTokens with the complete bounded scan limit rather than the display-token limit, ensuring the uncolored tail is not interpreted as ordinary code.
2. syntaxTokens now accepts an optional bounded token budget. Its default remains 4000, so highlighting keeps the existing cost/behavior. Navigation can request up to the 100 KiB text limit. A lexical token consumes at least one code unit, so this budget permits complete scanning of accepted text. Python uses the same requested budget.
3. The matcher skips string/comment/property tokens. An opening bracket pushes its type and position. A closing bracket must match the stack top; a valid pair is stored in both directions. An unmatched closer, mismatched type or leftover opener prevents navigation. Script slash expressions are rejected because this scanner does not parse regex/division context.
4. The pair at the caret is preferred, then the pair immediately before it. The function returns only an offset and performs no mutation.
5. App.goToBracket uses the current model and selection at invocation time, repeats readiness/access/composition guards, breaks the history group and restores a collapsed selection with the existing caret reveal/gutter synchronization. Existing selection state updates also feed collaborator awareness. No server route, persistence format or dependency is added.

## Verification

Model coverage checks typed mixed nesting, both directions, caret precedence, strings/comments/templates, JSON property strings, Python prefixes/triple strings, mismatches, unclosed pairs, no bracket, slash ambiguity, input bounds, invalid offsets and complete scanning past the rendering token limit.

Browser coverage checks distant mobile navigation and return, unchanged text/fresh undo history, error positions, unsupported filenames, composition guards, live peer edits and independent peer undo. Full editor browser checks retain highlighting and palette regressions.

Run npm run check, npm run build and npm run test:browser. Focused browser command: npx playwright test tests/browser/matching-bracket.spec.ts. Full CI also retains account/Git/preview, Docker, environment and command tests.

## Remaining work

Parser-aware regex/division handling, interpolation expression navigation, bracket highlights, a dedicated keyboard shortcut and angle/JSX pairs remain open. This feature deliberately reports unsupported ambiguous script slash syntax.

The shared matcher also supports [selecting bracket contents](54-select-bracket-contents.md).
