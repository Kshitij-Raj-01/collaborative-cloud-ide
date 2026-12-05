# Syntax colors on the native editor

Date: 2026-12-02.

## Requirements and scope

JavaScript (.js), TypeScript (.ts) and JSON (.json) files now show lexical syntax colors in our own editor. The native textarea still owns text input, selection, clipboard behavior, caret, scrolling, accessibility and IME composition. A read-only layer paints colored source beneath it. [Python lexical colors](33-python-syntax.md) were added as a later mode using this same layer. No prebuilt editor, highlighting package or language server is added.

| Item | Behavior |
| --- | --- |
| Script tokens | Keywords/type words, literals, numbers, quoted/template strings and line/block comments |
| JSON tokens | Double-quoted keys/values, numbers and true/false/null |
| Python tokens | See the [Python lexer guide](33-python-syntax.md) for keywords, strings, comments and numbers |
| Other filenames | Ordinary native text, including JSX/TSX and unsupported languages |
| Source fidelity | Token ranges partition the original text exactly; rendering never changes source |
| Interaction | Native selection/clipboard/caret; token layer ignores pointers and is hidden from assistive technology |
| Composition | Hide colors and show native text until the code composition commits/cancels |
| Forced colors | Hide the color layer and restore system-colored native text |
| Bounds | At most 4,000 token segments plus a possible plain remainder; over 102,400 UTF-16 units falls back entirely to plain |
| Collaboration | Local/remote model updates repaint colors without creating transactions or undo entries |

This is a lexical highlighter, not a validating parser. Templates are colored as whole strings; interpolation does not receive its own nested tokenization. Regex literals, JSX/TSX, semantic distinctions, nested templates and full TypeScript grammar are not accurately parsed. Incomplete source is retained and may have approximate colors. JSON colors do not prove the JSON is valid. These limits do not block typing or execution.

## Design

```mermaid
flowchart TD
  Input[Native textarea input] --> Model[Existing EditorDocument and Yjs]
  Remote[Authorized remote updates] --> Model
  Model --> Snapshot[Current text state]
  Snapshot --> Lexer[Bounded lexical scanner]
  Lexer --> Tokens[Ordered token ranges]
  Tokens --> Color[React spans with text children]
  Color --> Viewport[Clipped noninteractive layer]
  Scroll[Textarea scroll and resize/font events] --> Viewport
  IME[Composition or forced colors] --> Native[Visible native text fallback]
```

The layers share a viewport. The textarea is above the syntax layer and below collaborator presence. Its normal glyphs are transparent only while supported syntax colors are enabled; the caret stays native and visible. Selected native text gets the normal foreground over its selection background. Token styles change color only, preserving font metrics.

No source enters innerHTML. React renders each original slice as a text child. The color layer is aria-hidden and cannot intercept pointer/selection events; screen readers use the labeled native input once.

## Tokenizer walkthrough

[syntax.ts](../src/editor/syntax.ts) maps the filename suffix to a language and scans from left to right. Each branch advances the current offset:

1. Script line/block comments consume until newline or closing marker; unfinished comments consume to EOF.
2. Strings consume escaped characters and closing quotes; regular quoted strings stop at an unescaped newline, while backticks may span lines.
3. Numeric forms consume common decimal/exponent, base-prefixed and bigint-looking forms. This colors lexical forms without claiming numeric validity.
4. Unicode identifiers are consumed with ID_Start/ID_Continue character classes. Complete words are classified through keyword/literal sets; arbitrary identifier substrings are not recolored as keywords.
5. Other characters remain plain. Adjacent same-kind ranges coalesce.

After a JSON string, whitespace/colon lookahead distinguishes key-looking strings from values. Script comments and keyword tables are disabled in JSON mode. The source is never normalized or rewritten. Every token records start/end UTF-16 offsets, and concatenating those slices reconstructs the exact input.

When the token budget is reached, the remaining source is one plain segment rather than thousands of extra DOM nodes. A larger-than-supported text snapshot returns one plain segment immediately. The normal document-size limit still belongs to EditorDocument; highlighting adds its own rendering bounds and never rejects an edit.

## Rendering and layout walkthrough

[SyntaxLayer.tsx](../src/editor/SyntaxLayer.tsx) memoizes tokens for text/language changes, renders spans and copies the textarea's computed typography, tabs, direction and padding onto its preformatted content. It clips to input.clientWidth/clientHeight so native scrollbars remain visible. The content translates by negative scrollLeft/scrollTop. ResizeObserver, window resize and font readiness/loading events refresh layout; the scroll listener updates position directly.

[App.tsx](../src/App.tsx) enables transparent native glyphs only for a supported filename outside composition. The SyntaxLayer is mounted after the textarea in the component tree, so its layout effect can access the already-assigned input ref. Its z-index still places it visually behind the input. This order was verified after an alignment test exposed the earlier ref-order issue.

[styles.css](../src/styles.css) defines light/dark token colors and input/presence stacking. There are no bold/italic token styles that could shift glyph widths. Forced-color media rules restore CanvasText and native caret behavior and hide the syntax layer. Unsupported filenames use the existing native foreground.

No server route, persisted metadata, schema or container behavior changes. Colors are derived from the existing local view state and do not become collaborative content. Renaming an open stable file ID between supported/unsupported suffixes changes rendering without resetting the buffer or its history.

## Verification and limits

Run npm run check, npm run build and npm run test:browser. Model tests cover language selection, exact source reconstruction, contiguous/nonempty ranges, Unicode, numeric/literal/keyword forms, escaped and unfinished strings/comments, templates, JSON keys/values and bounded plain fallbacks.

Browser tests cover light/dark/mobile screenshots, original native values and selections, safe HTML-looking source, undo, computed font/tab/scroll alignment, viewport clipping after resize, composition fallback, forced-color fallback, JSON/plain rename changes and remote edits with independent undo. The complete editor regression suite retains existing search, cursor, composition, presence and navigation cases. CI also runs the account/runtime/Git/preview suites.

This teaches lexical scanning, lossless presentation, DOM/layout coordination, native-input accessibility and bounded rendering. Incremental parsing, syntax diagnostics, semantic tokens, grammar-complete regex/JSX/templates, additional languages and virtualization remain future work. Synthetic IME guards do not close the existing real OS input-method acceptance work.
