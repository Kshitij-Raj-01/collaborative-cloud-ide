# Download a merged review draft

Date: 2026-12-04.

## Requirements and use

In Runtime file review, select Use merged text for a file and edit the draft. Download merged draft for that path saves the current draft as a UTF-8 plain-text download, named with the file basename followed by .merged.txt. For example, src/main.ts downloads as main.ts.merged.txt. The appended text extension identifies it as a draft copy; download does not install it into the workspace.

This gives the owner a copy before refreshing review, closing Runtime or changing the active editor view, all of which still clear temporary drafts. Download remains available after a stale import error so the owner can rescue the draft before refreshing review. It does not bypass the stale-review guard: importing still requires the existing current revision and generation.

Empty text produces an empty file. The same validation used for merged imports normalizes CRLF/CR to LF, rejects NUL bytes and enforces 100 KiB of normalized UTF-8 text. A validation failure leaves the draft intact and reports the error. HTML-looking text is downloaded literally. The notice reports only that downloading started; the browser/user controls whether the file is ultimately saved.

The downloaded file contains only the selected draft text, not the other file versions, path hierarchy, choices or review metadata. The separate runtime ZIP still contains captured runtime files and does not contain these drafts. Downloading a draft neither completes nor refreshes the review. It does not auto-import files or provide a draft restore action; copy the downloaded text into a newly reviewed merged draft if needed.

## Design and code walkthrough

```mermaid
sequenceDiagram
  participant Owner
  participant Review as RuntimeFileReview
  participant Browser
  Owner->>Review: Download merged draft for path
  Review->>Review: Validate and normalize current draft
  Review->>Browser: UTF-8 text Blob + temporary object URL
  Review->>Browser: Download basename.merged.txt
  Review-->>Owner: Download started notice
  Review->>Browser: Revoke temporary URL after handoff
```

RuntimeFileReview.downloadDraft reads the current draft map without mutating it, reuses mergedRuntimeText, constructs a text/plain;charset=utf-8 Blob and asks the browser to download it using a temporary anchor. A finally block schedules object URL revocation, including when an error occurs after allocation. The state notice resets when review refreshes. The per-path button is present only for merged choices and disabled while an existing runtime operation is busy.

No server endpoint, disk store, account permission, collaboration update or import request is added. The controls remain inside the existing owner-only runtime review. Once text is already in browser memory, downloading it does not require a new server snapshot and cannot certify that its review is still current.

## Verification

The environment browser scenario reads actual Playwright download streams and checks filename, zero-byte empty output, exact Unicode/HTML-looking text and retained draft/editor contents. It also checks size rejection, downloads a retained draft after stale import rejection, refreshes to a blank draft and completes the existing guarded import flow. Existing shared publication, reload and mobile coverage still run.

Run npm run check, npm run build and npm run test:environment. Full CI retains editor/account/Git/preview, Docker, file execution and command regressions.

## Remaining work

Durable or collaborative draft storage, bundled multi-draft export and a guarded restore flow remain open. This feature downloads one validated plain-text draft at a time.

Saved draft text can now be loaded into a fresh review; see the [draft loading extension](50-load-merge-draft.md).
