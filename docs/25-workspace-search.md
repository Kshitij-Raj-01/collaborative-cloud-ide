# Workspace-wide literal text search

Date: 2026-12-02.

## Requirements and user flow

Choose **Search workspace** or press Ctrl+Shift+F (Command+Shift+F on macOS). Enter literal, case-sensitive text and choose Search. Results show the full path, one-based line/column and a bounded preview. Choose a result to open its file and select the exact match.

Local searches capture current buffers, including unsaved closed files and unopened files from the restored workspace. Shared searches capture the server-saved workspace; pending/offline browser edits and recovered composition buffers are excluded. Search does not save or replace text, reset cached history or open every document connection.

| Acceptance criterion | Contract |
| --- | --- |
| Scope | Every live file in the current workspace, including nested/unopened files |
| Matching | Literal, case-sensitive, non-overlapping, single-line queries of 1–256 UTF-16 units |
| Results | Path order, then source offset; at most 200 matches with an explicit +/narrow-query message |
| Preview | At most 200 source characters around the match, plus optional ellipses; rendered as text |
| Navigation | Open by stable file ID; verify the full source fingerprint before selecting offsets |
| Stale result | Keep current text unchanged and ask for a new search; do not apply an old range |
| Async UI | Aborted, closed, superseded and unauthorized results cannot restore an obsolete result list |
| Access | Shared search requires current membership and a valid editor Origin |

Spaces and regex metacharacters are literal. Empty queries, NUL and newline characters are rejected. Positions use the editor's existing UTF-16 offsets. Regex, whole-word/case-insensitive modes, persistent indexes and workspace-wide replacement remain future work.

## High-level flow

```mermaid
flowchart TD
  Query[Query in workspace dialog] --> Scope{Local or shared?}
  Scope -->|Local| Buffers[Capture current tree and cached/restored text]
  Scope -->|Shared| API[Origin + session + member checks]
  API --> Saved[Capture saved workspace snapshot]
  Buffers --> Engine[Validate bounded source and scan literal matches]
  Saved --> Engine
  Engine --> Results[Bounded results with source fingerprints]
  Results --> Open[Open selected stable file ID]
  Open --> Hash[Hash current initialized editor text]
  Hash -->|same source| Selection[Select match, scroll and publish caret]
  Hash -->|changed source| Stale[Ask for a refreshed search]
```

The shared route validates membership before reading the body and again after asynchronous hashing, before responding. It uses exportSnapshot without creating unknown rooms. In legacy test mode the route follows the existing test-only workspace access policy; normal paired development enables accounts.

## API and data

POST /api/workspaces/:room/search accepts JSON containing query. Although POST carries the query body, the operation is read-only and available to members, not only owners. Query text is not placed in the URL. Existing no-store/CORS headers and exact Origin checks apply. The request body is limited to 4 KiB.

The response contains query, matches, truncated and fileCount. Each match has fileId, path, sourceHash, start, end, line, column and preview. It does not return whole source files, Yjs updates, user/session IDs or runtime metadata. There is no new database table, on-disk index or dependency.

Status codes: anonymous 401; outsider/revoked member or unknown workspace 404; invalid Origin 403; invalid query/JSON 400; oversized body 413; unsupported method 405. Source validation reuses the existing maximum 64 entries, safe paths and 8-MiB workspace source bound.

## Search algorithm and consistency

[search.ts](../src/workspace/search.ts) validates the snapshot through workspaceSources, captures all source strings before asynchronous work, sorts files by path and scans with indexOf. It advances by query length to avoid overlapping results. Line/column tracking advances through intervening source once rather than repeatedly slicing every prefix. Once a 201st match is found, only the first 200 are returned and truncated becomes true; exactly 200 matches do not claim truncation.

Only matching files need a SHA-256 fingerprint. [sourceDigest](../src/workspace/search.ts) uses Web Crypto in Node and the browser so both sides compare the same UTF-8 representation. Fingerprints identify exact source content for navigation; they are not access tokens. All snippets are React text, never innerHTML.

The UI captures query results rather than silently refreshing a visible list as collaborators type. When a result opens, the active editor waits until its document initializes, hashes current text, then checks both the fingerprint and that the text has not changed during hashing. A mismatch refuses selection and asks for another search. A matching result moves the normal textarea selection and reuses caret scrolling and collaborator presence. Successful navigation clears an earlier stale-result message.

## Code walkthrough

1. [search.ts](../src/workspace/search.ts): query validation, snapshot bounds, deterministic matching, previews and source fingerprints shared by local/server paths.
2. [search-http.ts](../server/search-http.ts): room/member authorization, bounded JSON body, saved snapshot capture and reauthorization after async work. [collaboration.ts](../server/collaboration.ts) connects the route after the shared Origin/header gate.
3. [Workbench.tsx](../src/workspace/Workbench.tsx): captures local buffers or calls the shared endpoint; validates a result's stable file ID and passes a uniquely identified reveal request to the selected EditorView. It preserves existing file models and selective undo.
4. [WorkspaceSearch.tsx](../src/workspace/WorkspaceSearch.tsx): modal/form/results, request timeout, AbortController and sequence counter. Query changes, closure and unmount abort requests; sequence checks reject late results even when transport cancellation races completion. Composition/access guards match the other navigation dialogs.
5. [App.tsx](../src/App.tsx): verifies source before revealing the result, discards obsolete async work on file/lifecycle changes, and acknowledges only the reveal request it handled. Ctrl+Shift+F does not also open current-file Find.

## Verification and limits

Run npm run check, npm run build, npm run test:browser and npm run test:auth. Model tests cover nested/live files, deterministic order, UTF-16 ranges, fingerprints, literal/case/non-overlap behavior, preview/result caps, exact-limit truncation, invalid inputs, source immutability and snapshot capture across asynchronous hashing.

Browser cases search unopened and unsaved closed files, select exact matches without losing undo, reject stale positions after a remote edit, clear stale warnings after a refreshed search, and reject late responses after query changes/closure. Account cases verify member access, outsider/anonymous/Origin rejection, body/query/method limits, no-store responses, literal HTML rendering and picker closure on membership removal. Desktop/mobile screenshots inspect results and form layout. Full CI retains the existing editor, Git, preview, runtime, environment and command regressions.

This implementation favors bounded scans over an index at the current small-workspace limit. It does not promise an always-current search result or erase data already delivered to a former member. Real OS IME and additional browser acceptance remain in the existing editor backlog.

## Matching options extension

[Case and whole-word workspace matching](36-workspace-search-options.md) extends this search with strict optional boolean flags, echoed applied options and an incremental matcher shared with current-file Find. Default exact-case literal matching, 200-result bounds, access checks and full-source stale-result validation remain.
