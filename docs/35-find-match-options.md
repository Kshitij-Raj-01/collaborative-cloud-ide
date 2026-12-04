# Case and whole-word Find/Replace options

Date: 2026-12-03.

## Requirements and user flow

Open Find with Ctrl+F, or Find and Replace with Ctrl+H. **Aa** toggles **Case sensitive** and **Whole word** toggles identifier-boundary matching. Both are labelled toggle buttons with aria-pressed state. The default retains exact-case substring matching. Controls wrap with the existing Find layout on narrow screens.

Find navigation, counts, Replace next and Replace all share the same matching options. Changing an option updates matches without editing text and clears old replacement feedback. Replacement text is inserted exactly as supplied; case-insensitive matching does not imply preserving or transforming the original match's case. Options remain while closing/reopening Find in the current editor view, then reset with a new file view/reload. They are not shared workspace settings.

| Acceptance criterion | Behavior |
| --- | --- |
| Default | Case-sensitive, literal, non-overlapping substring matches |
| Ignore case | Native Unicode simple case folding; original source offsets retained |
| Whole word | Reject matches adjacent to Unicode identifier continuation characters, $, _ or joiners |
| Combined options | Apply case folding and identifier boundaries together |
| Literal input | Regex operators in the query and replacement tokens such as $& remain literal |
| Navigation | Select actual matched start/end ranges; next/previous wrap |
| Replacement | Recompute against current model text with current options when clicked |
| Undo | Preserve atomic Replace All and independent peer history |
| Native input | Keep composition/access/size guards and source-safe rendering |
| Scope | Current file; [workspace search now supports the same options](36-workspace-search-options.md) in its own dialog |

Example: searching foo in `Foo foo food FOO _foo` with both Ignore case and Whole word enabled matches Foo, foo and FOO. It excludes food and _foo. Replace all with bar yields `bar bar food bar _foo` in one undo step.

## Unicode and boundary policy

Ignore case uses JavaScript's Unicode-aware simple folding through an escaped literal regular expression with the i/u flags. The [ECMAScript canonicalization rules](https://tc39.es/ecma262/multipage/text-processing.html#sec-runtime-semantics-canonicalize-ch) define that behavior. It is not locale-sensitive collation, Unicode normalization or multi-character folding. K/k/Kelvin-sign match; sharp-s does not expand to ss. Composed and decomposed spellings remain distinct.

Whole word is a code-oriented boundary rule rather than natural-language segmentation. Neighboring characters are read as Unicode code points, including supplementary characters. Letters, combining marks, digits and other ID_Continue characters, plus $, underscore and zero-width joiners/non-joiners, prevent a boundary. Punctuation, whitespace, emoji and file boundaries allow one. Only the characters immediately outside the literal match are checked; the query itself can contain punctuation or multiple words. No ASCII-only word-boundary escape is used.

The native editor uses UTF-16 offsets. The matcher returns the actual source range for each result, and rendering/navigation/replacement use those offsets without lowercasing or rewriting source. Unicode-aware matching also avoids selecting one surrogate half from inside a valid supplementary character.

## Design flow

```mermaid
flowchart TD
  Input[Current text, literal query and toggle options] --> Escape[Escape regular-expression operators]
  Escape --> Match[Unicode literal matches with optional case folding]
  Match --> Boundary{Whole word enabled?}
  Boundary -->|Yes| Filter[Check neighboring Unicode identifier characters]
  Boundary -->|No| Ranges[Original source start/end ranges]
  Filter --> Ranges
  Ranges --> Find[Counts and next/previous selection]
  Current[Replace clicked: current model and options] --> Escape
  Ranges --> Batch[Literal replacement ranges]
  Batch --> Validate[Existing atomic UTF-8/range validation]
  Validate --> Transaction[One local Yjs transaction and selective undo]
```

No server API, table, stored preference or dependency is added. Search options belong to the editor view. Shared text mutations still use the existing document origin, Yjs synchronization and per-user UndoManager.

## Low-level contract and code walkthrough

| Data/function | Responsibility |
| --- | --- |
| FindOptions | caseSensitive and wholeWord booleans |
| TextMatch | start/end offsets into unchanged source |
| literalMatches | Single matching/filtering implementation for all current-file search operations |
| matches | Compatibility helper returning only start offsets |
| literalReplacements | Convert actual matched ranges into literal Replacement objects |

1. [commands.ts](../src/editor/commands.ts) handles empty/impossible queries first, escapes query operators, creates a Unicode global literal matcher and collects non-overlapping source ranges. Whole-word checks inspect the final code point before the range and first code point afterward, without splitting valid pairs. Boundary work is skipped when Whole word is off.
2. literalReplacements consumes those same ranges. It does not interpret replacement-template syntax, change matched casing, lowercase the document or use display offsets as mutation offsets.
3. [App.tsx](../src/App.tsx) holds the two option flags. It computes current ranges for counts/navigation and recomputes replacement ranges from model.value on click. The active count requires an exact selected range, so an unselected caret at a matching start is not reported as an already-selected match. Navigation selects actual start/end offsets.
4. Toggle changes clear replacement feedback and repaint results. The replacement row explains the current matching mode. Existing composition, invalid-file/access, readiness and model size guards continue to apply. The controls use the existing theme tokens, with pressed state exposed visually and through aria-pressed.
5. [find-options.test.ts](../src/editor/find-options.test.ts) verifies defaults/operator escaping, Unicode folding/non-normalization, boundary cases, supplementary/unpaired characters, shared replacement ranges, literal dollars, atomic growth rejection and independent peer undo.
6. [find-options.spec.ts](../tests/browser/find-options.spec.ts) verifies actual next/previous selection, toggle counts/feedback, filtered Replace next/all, undo/redo, punctuation, Unicode, shared peer edits and mobile layout/state.

Run npm run check, npm run build, npm run test:browser and npm run test:auth. The two fresh browser shards keep the complete editor suite within the prototype workspace cap; CI retains Git/preview/Node/Python/Docker regression suites.

This feature teaches sharing one matcher across read and write paths, escaping versus enabling regex syntax, Unicode case folding and identifier boundaries, source offsets versus transformed text, and explicit transient UI state. Regex search, locale-aware matching, preserve-case replacement and workspace-wide replacement remain separate work.
