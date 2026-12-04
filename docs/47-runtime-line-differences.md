# Runtime conflict line comparisons

Date: 2026-12-04.

## Requirements and use

An owner reviewing captured runtime changes can choose Compare for a path, then Show line differences. The comparison adds two views: Original to editor differences and Original to runtime differences. Removed lines carry a minus sign, added lines a plus sign, and each row shows original/version line numbers. Color is supplementary. Full original/editor/runtime text remains above the differences.

This is a read-only aid to the existing version choices and manual merged-text draft. Opening, hiding or switching comparisons does not edit files, change a choice, populate a draft or alter undo history. Refreshing the review resets the visibility toggle. Existing authenticated owner-only comparison requests and generation/revision checks still apply. The view compares the fetched snapshot; later editor changes require refreshing review, and stale imports remain rejected by the server.

Long unchanged sections retain three lines at each edge and show the omitted line count. Each difference view displays at most 400 rows. When truncated, an explicit message directs the owner to the full versions above. For very large changed blocks, a labelled replacement view shows removed original lines followed by added version lines; some matching interior lines can consequently appear in both groups.

An absent path is different from an empty file. Creating an empty file therefore has one added empty logical line. A final empty logical line represents a trailing newline. Folder versions have a folder-change message instead of a text diff. This is exact line comparison, including whitespace; it is not syntax-aware or a semantic merge suggestion.

## Design

```mermaid
flowchart TD
  A[Existing authorized three-version snapshot] --> B[Owner enables differences]
  B --> C[Compare original with editor and runtime independently]
  C --> D[Validate 100 KiB text bounds]
  D --> E[Trim common prefix and suffix lines]
  E --> F{Changed middle fits 250000 DP cells?}
  F -->|Yes| G[Deterministic longest common subsequence]
  F -->|No| H[Labelled replacement block]
  G --> I[Number context, removed and added lines]
  H --> I
  I --> J[Collapse unchanged runs; cap display at 400 rows]
  J --> K[Render source as React text]
```

## Code walkthrough

1. src/workspace/line-diff.ts implements the pure comparison. null becomes zero lines; a present string splits on LF, preserving empty final lines. Both inputs are bounded before splitting or allocating a table. Equal prefix/suffix lines are removed from the expensive middle calculation.
2. The longest common subsequence table records the best remaining matching-line count at each pair of positions. Walking it emits an unchanged line for equality, otherwise removes or adds according to which direction retains the longer match. Ties remove first, making output deterministic. At most 250000 Uint32 cells are allocated (about 1 MB). Empty-sided changes avoid the table entirely.
3. If the middle exceeds the cell budget, all original middle lines are removed and all new middle lines are added. This reconstructs both inputs exactly but does not claim a minimal edit sequence. Common edges remain intact. Runtime is bounded by the input and fixed table limit rather than an unbounded quadratic calculation.
4. diffExcerpt collapses context runs longer than six lines to three leading/trailing lines and an omission marker. It then limits output rows independently of the model calculation. The model's complete line sequence remains useful for reconstruction tests; the UI renders only the bounded excerpt.
5. src/workspace/RuntimeLineDiff.tsx memoizes the calculation, handles folders and unchanged versions, and renders labelled sections with explicit signs and numbers. Source is passed as React text inside code elements, so HTML-looking source is displayed literally. No HTML injection or command execution is involved.
6. RuntimeFileReview mounts the difference views only when enabled and a matching comparison is loaded. Existing comparison cancellation, path checks and revision guards remain. The API, persistent schema, import algorithm and editor model are unchanged.

## Verification

Model tests cover deterministic numbering, repeated lines, empty/absent files, final newlines, exact whitespace/BOM/Unicode, 150 reproducible sequence pairs reconstructing both inputs, large-block fallback, bounded rendering, context collapse, common-edge optimization and UTF-8 input limits. Browser tests compare divergent peer/runtime changes, check source-safe HTML-looking text, line numbers, mobile width, unchanged editor/choice state, refresh reset, large replacement warnings, the 400-row cap and created-file differences.

Run npm run check, npm run build and npm run test:environment. Full CI retains editor/account/Git/preview, real Docker, file execution and command regressions.

## Remaining work

Intraline highlights, word/semantic diff, synchronized side-by-side scrolling, expanding collapsed context and automatic merge suggestions remain open. Use full versions and the manual merged draft to author the result.

Comparison rows are now pageable and unchanged context can be expanded; see the [navigation extension](48-runtime-diff-navigation.md).
