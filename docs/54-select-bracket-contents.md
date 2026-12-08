# Select bracket contents

Date: 2026-12-05.

## Requirements and use

In a ready JS/TS/JSON/Python file, place the caret immediately before or after a recognized code bracket and run Select bracket contents from Commands. The command selects the interior of its matching pair, excluding both delimiter characters. Empty pairs produce an empty selection between them. It does not search for an enclosing block from an arbitrary interior caret.

The matcher prefers a bracket at the caret over one immediately before it. For a nonempty selection, the active endpoint is used (start when backward, end otherwise). Starting from an opening bracket produces a forward interior selection; starting from a closing bracket produces a backward one. Focus returns to native input, and the active end is revealed with the existing scrolling/gutter logic.

Selection alone leaves text, dirty state and undo history unchanged. It breaks the current typing history group like other navigation. Subsequent typing, copying or deletion uses ordinary native selection behavior. Replacing the whole selected block is a regular content replacement: undo restores it, but arbitrary independent undo of a peer's text that was itself deleted and restored inside that block is not guaranteed by the existing Yjs history model. Retained peer text outside the replacement keeps its ordinary independent undo behavior.

The existing lexical matching limits apply: strings/comments/property strings are skipped, interpolation strings are treated as whole strings, code brackets must be consistently balanced throughout the file, and script slash expressions outside strings/comments are explicitly unsupported. Angle/JSX pairs and parser-level semantics remain outside scope. The command is disabled for unsupported file types and during composition, with the handler repeating readiness/access checks.

## Design

```mermaid
flowchart TD
  A[Select bracket contents command] --> B[Read live model and active endpoint]
  B --> C[Shared bounded lexical bracket-pair scan]
  C --> D{Pair found safely?}
  D -->|No| E[Error; preserve source and selection]
  D -->|Yes| F[Range: lower bracket plus one to upper bracket]
  F --> G[Direction toward paired side]
  G --> H[Break edit group, restore native selection and reveal]
  H --> I[Optional ordinary native copy or replacement]
```

## Code walkthrough

1. src/editor/matching-bracket.ts extracts the existing complete scanner into private bracketPair, returning the origin bracket position and its paired position. The existing matchingBracket API continues to return the destination offset, preserving its previous behavior.
2. bracketContents calls the same pair resolver and returns a Selection whose start is min(origin,pair)+1 and end is max(origin,pair). Direction is forward from an opening bracket and backward from a closing one. Since delimiter characters are ASCII, the resulting boundaries do not cut a Unicode surrogate pair.
3. App.goToBracket takes a selectContents flag. It calculates either the original collapsed navigation target or the new interior range from the current model text. The command palette supplies separate actions that call this handler with the appropriate flag.
4. The handler keeps the original readiness, access and composition checks. It breaks history, restores focus/selection, reveals the active endpoint and syncs gutter scrolling. It does not issue a Yjs text transaction. Existing native selection updates publish awareness through the usual path.

## Verification

Model tests check nested/Unicode interiors, both directions, after-bracket positions, empty pairs, lexical exclusions and error behavior, alongside the existing matching-bracket suite.

Browser tests check mobile long-block selection, delimiter exclusion, direction, focus, no new undo history, empty pairs, mismatch/file/composition guards and current-source selection after a peer inserts a prefix. Native replacement retains delimiters; local undo restores the interior and peer undo removes retained prefix text independently. Whole-block replacement follows the existing overlapping-history limitation described above; selection does not change those history semantics.

Run npm run check, npm run build and npm run test:browser. Focused browser command: npx playwright test tests/browser/matching-bracket.spec.ts. Full CI retains account/Git/preview, Docker, environment and command regressions.

## Remaining work

Enclosing-block expansion and delimiter selection are now available through [Expand selection to brackets](55-expand-bracket-selection.md). Parser-aware regex/interpolation handling and custom keyboard bindings remain open.
