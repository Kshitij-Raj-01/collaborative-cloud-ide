# Expand and page runtime differences

Date: 2026-12-04.

## Requirements and use

Runtime review previously showed only the first 400 comparison rows, with collapsed unchanged context. Owners can now review every comparison row in place. Choose Compare, Show line differences, then use Previous difference page and Next difference page for a large comparison. The page indicator reports the current page and displayed row interval. Each page still renders at most 400 rows per original/editor or original/runtime comparison.

Show all unchanged lines reveals every context line, including previously hidden lines. Collapse unchanged lines restores three lines at each edge of a long unchanged run. Changing context mode returns to the first page and resets the list scroll. Paging resets the list scroll while leaving keyboard focus on the navigation control. The first/last page controls are disabled at their boundaries.

Editor and runtime comparisons have independent context and page state. Changing the compared file, refreshing the review, hiding differences or closing the comparison resets navigation. This state is temporary; it does not change file choices, merged drafts, editor text or undo history. Full file versions remain above, and stale imports remain guarded by the existing revision/generation checks.

## Design

```mermaid
flowchart TD
  A[Existing bounded line diff] --> B{Context expanded?}
  B -->|Yes| C[Keep every original diff row]
  B -->|No| D[Collapse long context runs]
  C --> E[Count rows and pages]
  D --> E
  E --> F[Clamp requested page to valid range]
  F --> G[Slice at most 400 rows]
  G --> H[Render rows, range and navigation]
  H -->|Next or previous| F
  H -->|Toggle context| B
```

## Code walkthrough

1. src/workspace/line-diff.ts extends diffExcerpt with requestedPage and expanded arguments. It builds the selected context representation from the already bounded input diff, computes the page count, clamps a safe integer page and slices the requested 400-row window. Expanded rows retain the original DiffLine objects and their exact line numbers. No diff row is split or duplicated between consecutive pages.
2. The line matching algorithm and its 250000-cell LCS budget are unchanged. Navigation slices an existing diff rather than recalculating LCS. Expanded context can increase page count but never the DOM row budget. The helper may hold a reference array for the full representation; the existing 100 KiB per-input bounds still limit it.
3. RuntimeLineDiff keeps independent page and expansion state, memoizes the representation, resets scroll on navigation and exposes a labelled navigation landmark with native buttons and a live page status. aria-pressed communicates the context toggle. Pagination is absent when one page suffices.
4. RuntimeFileReview keys each comparison by file path and review revision. A new comparison snapshot therefore cannot inherit an unrelated file's page or expansion state. Existing comparison loading also unmounts the prior line views. No API or persisted storage changes are required.
5. Styles let navigation controls wrap on mobile while retaining the existing bounded scrolling list. Source remains rendered as React text; no HTML or commands are evaluated by navigation.

## Verification

Model tests concatenate every page of a large replacement and verify exact equality to the complete diff. They cover final partial pages, negative/excessive/fractional/non-finite page requests, empty results, expanded context reconstruction, preserved line numbers, collapse clamping and the 400-row limit.

The real Docker browser scenario traverses all three pages, checks the final changed line and first/last button states, expands hidden context, returns through previous navigation, collapses again, inspects a mobile screenshot and changes files to verify navigation reset. Existing owner/member, stale import, merge draft and shared-text tests remain in the environment suite.

Run npm run check, npm run build and npm run test:environment. Full CI retains editor/account/Git/preview, Docker, file execution and command regressions.

## Remaining work

Individual hunk expansion, direct page jumps, intraline highlights, synchronized side-by-side scrolling and semantic merge suggestions remain open. The large-block replacement fallback is still labelled and does not claim a minimal diff.
