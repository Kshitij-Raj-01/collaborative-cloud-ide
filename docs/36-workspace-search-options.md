# Workspace search matching options

Date: 2026-12-04.

## Requirements and user flow

Open **Search workspace** or press Ctrl+Shift+F. Enter literal text, choose **Aa** for case sensitivity and **Whole word** for identifier-boundary matching, then choose **Search**. Defaults retain exact-case substring search. Local searches include current unsaved buffers and unopened/closed files. Shared searches use server-saved source and existing membership checks.

Changing the query or either option clears results and cancels the previous request; choose Search again to refresh. Closing/reopening the dialog retains its options within the current editor view. A new file view/reload resets them. Workspace and current-file Find options are independent transient state. Opening a result still verifies its full-source fingerprint before selecting its original match range.

| Acceptance criterion | Behavior |
| --- | --- |
| Shared semantics | Use the same literal matcher as current-file Find/Replace |
| Ignore case | Unicode simple folding with original-source UTF-16 ranges |
| Whole word | Check Unicode identifier continuation characters, $, underscore and joiners at boundaries |
| Resource bound | Consume matches incrementally; retain at most 200 results plus truncation indication |
| Input validation | Query contract unchanged; strict boolean options, no regex flag |
| Authorization | Session/member checks before/after request reads and after asynchronous search |
| Response integrity | Echo applied options; reject mismatched/missing option semantics in the client |
| Cancellation | Option changes invalidate sequence, abort pending request and clear visible results |
| Stale source | Retain exact source hash, stable file ID and original offsets |
| Source/history | Searching/opening results creates no source mutation or undo item |

For example, searching foo with case sensitivity off and Whole word on finds Foo/FOO in different files while excluding food and _foo. A returned Foo remains selected as Foo: source is not lowercased. The [current-file matching guide](35-find-match-options.md) defines Unicode folding and identifier-boundary behavior; it is not locale-aware normalization or natural-language word segmentation.

## High-level flow

```mermaid
flowchart TD
  Form[Literal query and explicit matching options] --> Request[Capture current options and request sequence]
  Request --> Scope{Local or shared?}
  Scope -->|Local| Buffers[Copy current tree and source strings]
  Scope -->|Shared| Auth[Authorize member and validate request]
  Auth --> Saved[Capture server-saved source]
  Buffers --> Match[Iterate shared literal matcher over sorted files]
  Saved --> Match
  Match --> Bound[Keep at most 200 results; detect one additional accepted match]
  Bound --> Hash[Retain original-source hashes and match positions]
  Hash --> Echo[Return query and options actually applied]
  Echo --> Sequence{Still current and matching response semantics?}
  Sequence -->|Yes| Results[Display literal text previews]
  Sequence -->|No| Discard[Discard stale results or report incompatible server]
  Results --> Open[Existing hash-verified reveal without editing]
  Form --> Change[Query/option change aborts request and clears results]
```

There is no new route, table, permission or dependency. The existing POST /api/workspaces/:room/search accepts an optional options object. No bulk replacement is introduced.

## Data and compatibility

| Contract | Change |
| --- | --- |
| Request | Existing query plus optional options: caseSensitive and wholeWord booleans |
| Default request | Omitting options retains caseSensitive true / wholeWord false |
| Invalid options | Null, arrays, partial objects, non-booleans and unknown option keys return 400 |
| Response | Existing matches/truncated/fileCount plus query and options actually applied |
| Match | Existing stable file ID, path, full-source hash, start/end, line/column and preview |

Old callers can omit options and ignore the additional response field. The new client requires the echoed query and option values to match its captured request, so an older server that silently ignores the new options fails visibly. Restart the paired server/editor to update that contract. Option validation happens after initial authorization, avoiding disclosure of workspace search behavior to outsiders. Existing body-size, query-length, no-store and Origin rules remain.

## Low-level implementation

1. [commands.ts](../src/editor/commands.ts) exposes iterateLiteralMatches as a generator. The current-file literalMatches wrapper collects that iterator into its normal result array, so its public behavior is preserved. Workspace search consumes it only until the result bound is reached.
2. [search.ts](../src/workspace/search.ts) validates/copies options before asynchronous work and captures all source strings. It sorts files as before, consumes accepted match ranges, hashes files containing results and calculates original UTF-16 line/column positions. Previews use actual matched endpoints. Exactly 200 matches are complete; a further accepted match marks truncation. Rejected whole-word candidates do not count toward the limit.
3. [search-http.ts](../server/search-http.ts) validates optional matching flags before searching an authorized saved snapshot. Session/member rechecks remain around body reads and hashing. It never accepts a regex expression or changes source.
4. [Workbench.tsx](../src/workspace/Workbench.tsx) forwards the same option object to local search or the authenticated HTTP request. [App.tsx](../src/App.tsx) only extends its callback type; result reveal retains the existing current-source hash guard.
5. [WorkspaceSearch.tsx](../src/workspace/WorkspaceSearch.tsx) owns independent toggles. Its reset invalidates the request sequence, aborts outstanding work and removes old results. It publishes a response only when its sequence is current and echoed semantics match. The buttons reuse existing labelled/pressed styles and wrap inside the existing form on mobile.

The result limit is enforced while iterating rather than after allocating every possible match. Query length remains 1–256 characters on one line; source/tree limits remain those of the existing validated snapshot. This keeps search bounded even when a file contains many small matches.

## Verification and learning

- [search.test.ts](../src/workspace/search.test.ts) verifies parity with current-file matching, Unicode original ranges, echoed/captured options, strict validation, filtered-result limits and exact-limit truncation.
- [workspace-search-options.spec.ts](../tests/browser/workspace-search-options.spec.ts) verifies unsaved/unopened local files, mixed-case selection, stale shared results, option-change cancellation, incompatible-server handling and desktop/mobile layouts.
- [access.spec.ts](../tests/auth/access.spec.ts) extends member/outsider tests with options, echoed response semantics and malformed-option rejection. Existing revocation/Origin/query/body protections remain covered.

Run npm run check, npm run build, npm run test:browser and npm run test:auth. CI retains current-file Find/Replace, Git, preview and real Docker runtime regressions. The complete browser suite continues through two fresh server shards.

This slice teaches reusing one matcher across client/server paths, incremental iterators versus unrestricted result arrays, explicit request semantics, asynchronous request invalidation, backward-compatible API defaults and fingerprint-verified navigation. Workspace-wide replacement, regex search, include/exclude path filters and persisted search preferences remain separate work.
