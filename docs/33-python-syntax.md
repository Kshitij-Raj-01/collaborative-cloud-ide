# Python syntax colors on native input

Date: 2026-12-03.

## Requirements and scope

Opening or renaming a file to .py enables Python lexical colors, including an uppercase .PY suffix. The existing editor retains ownership of text, selection, clipboard, composition, scrolling and collaborative undo. No highlighter package, prebuilt editor or language server is introduced. Python execution continues through the existing file runner.

| Acceptance criterion | Behavior |
| --- | --- |
| Keywords | Color Python hard keywords and True/False/None literals |
| Comments | Hash comments extend to the next LF outside scanned strings |
| Strings | Single/double, triple-quoted, escaped and supported prefixed literals |
| Numbers | Base-prefixed integers, underscores, decimal/fraction/exponent and imaginary forms |
| Native input | Preserve text/selection/clipboard; colors create no document transactions |
| Composition | Hide colors during composition, then repaint from committed text |
| Accessibility | Existing forced-color fallback and assistive-technology/native-input ownership |
| Resource bounds | Existing text/token budgets with a plain remainder rather than rejected edits |
| Shared files | Repaint remote text and filename changes while retaining independent undo |

The [Python lexical reference](https://docs.python.org/3.14/reference/lexical_analysis.html) supplies the basic comment, string, prefix and number conventions. The supported string prefix set includes case-insensitive r/u/b/f/t and valid r combinations. Triple quotes can span physical lines. Backslash scanning prevents an escaped quote from ending a string prematurely. These are rendering rules; no escape sequence is evaluated and no source is executed.

This is intentionally a lexical scanner. Soft keywords such as match/case/type and builtins such as print/self remain plain because their context is not parsed. F/t strings are painted as opaque strings; replacement expressions and nested/same-delimiter quotes inside those expressions are not parsed accurately. Unterminated strings retain their source with approximate coloring: a short string stops at an unescaped LF, while a triple string can extend to EOF. Invalid syntax may still receive colors. The Python runner reports real syntax errors separately.

## Design flow

```mermaid
flowchart TD
  Source[Current model text and filename] --> Mode{Filename suffix}
  Mode -->|py| Bounds[Apply existing syntax text budget]
  Mode -->|other| Existing[Existing JS, TS, JSON or plain mode]
  Bounds --> Scan[Python rendering-only lexer]
  Scan --> Ranges[Contiguous original UTF-16 ranges and token kinds]
  Scan --> Cap[At token limit: one plain remainder]
  Ranges --> Paint[Existing aria-hidden SyntaxLayer beneath native input]
  Cap --> Paint
  Paint --> Fallback[Composition and forced colors show native text]
  Remote[Peer edit or shared rename] --> Source
```

No server route, data table, permission or stored preference changes. A filename change chooses a renderer; it never converts source or resets the file's Yjs model. The existing syntax layer still renders text through React string children, so source that resembles HTML stays literal text rather than becoming DOM elements.

## Low-level algorithm

| Data | Fields/purpose |
| --- | --- |
| SyntaxLanguage | Extend the existing mode union with python |
| SyntaxToken | Reuse start/end UTF-16 offsets and existing token kinds |
| Python scan state | Current offset, bounded output list and local sticky numeric matcher |
| Limits | At most 4,000 segments plus a possible plain remainder; over 102,400 UTF-16 units returns one plain segment |

1. syntaxLanguage selects the Python mode from the filename. syntaxTokens applies the shared whole-text budget before dispatching to the Python lexer with the shared segment limit.
2. The lexer advances left to right. It detects a hash comment first, then quoted strings, identifiers/keywords, numbers and plain characters. It recognizes string prefixes only when immediately adjacent to a quote, preventing normal identifier prefixes from becoming string tokens.
3. String scanning distinguishes one-quote and triple-quote delimiters. It skips escaped characters, permits triple-string newlines and leaves source bytes untouched. Unicode code-point iteration avoids splitting valid supplementary characters between plain token boundaries.
4. Identifier scanning keeps Unicode identifiers whole. Exact hard-keyword/literal sets avoid coloring names that merely contain a keyword or decimal digit. Soft/context-sensitive names remain plain.
5. A local sticky numeric expression matches only at the current offset. It handles Python's common base/float/imaginary forms without swallowing surrounding operators. It supplies visual categories rather than validity diagnostics.
6. Adjacent tokens of the same kind coalesce. Each branch advances the offset. Once the segment cap is reached, the rest of the source is retained as plain text. Output ranges partition the original string with no gaps, overlaps or rewriting.

The Python lexer imports only types from syntax.ts. The syntax dispatcher imports the lexer at runtime, so there is no runtime dependency cycle. The scanner is independent of React, storage and Yjs. It cannot create undo items because its output is just offsets and categories.

## Code walkthrough and verification

- [python-syntax.ts](../src/editor/python-syntax.ts) implements bounded Python scanning and owns Python-specific keyword/string/number decisions.
- [syntax.ts](../src/editor/syntax.ts) extends filename-mode selection and routes through the existing bounds. JavaScript/TypeScript and JSON keep their original scanners.
- [SyntaxLayer.tsx](../src/editor/SyntaxLayer.tsx) needs no Python-specific markup or layout code. It already handles source-safe rendering, native font metrics, scroll offsets, resize and accessibility fallbacks.
- [python-syntax.test.ts](../src/editor/python-syntax.test.ts) checks token partitioning, hard/soft keyword policy, prefixed/triple/unfinished strings, number forms, Unicode, escaped newlines, adversarial input and resource limits. Existing JS/JSON lexer tests remain.
- [python-syntax.spec.ts](../tests/browser/python-syntax.spec.ts) verifies actual token DOM, native text selection, source safety, undo/redo, desktop/mobile layout, scroll alignment, composition/forced colors, filename switches, shared renames and independent peer undo.

Run npm run check, npm run build, npm run test:browser and npm run test:auth. Existing Git/preview/runtime/environment/command suites remain in CI, including Python execution. New screenshots show the colored Python source on desktop/mobile.

This slice teaches rendering-only tokenization, language-mode dispatch, string delimiter state, code-point iteration versus native UTF-16 offsets, sticky matching and bounded rendering. Grammar-complete interpolation, semantic tokens, diagnostics and completion remain separate work.
