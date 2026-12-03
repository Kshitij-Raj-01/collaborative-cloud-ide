# Static shared HTML/CSS preview

Date: 2026-12-01. A bounded first slice of FR-08, independent of Docker. Interactive application servers and the separate-origin runtime gateway remain open under ACCESS-001.

## Try it

Run `npm run dev`, sign in and open a shared workspace. Create an index.html file and a styles.css file. Add this HTML:

```html
<link rel="stylesheet" href="./styles.css">
<main><h1>Hello, CodeRoom</h1><p>Built together.</p></main>
```

Add this CSS to styles.css:

```css
main { padding: 24px; font-family: system-ui; }
h1 { color: royalblue; }
```

Select index.html, wait for synchronization and choose **Preview HTML**. Owners and collaborators can preview. Edit either file and choose **Refresh preview** to capture the next saved server snapshot. **Close preview** removes the frame. No Docker image is needed for this feature.

## Requirements and limits

- Only shared, authenticated workspaces; membership is checked before returning any source. Local drafts can be shared first.
- HTML or HTM selection, inline CSS and linked local .css files, including relative paths such as ../styles.css. Stylesheet order and media attributes are preserved.
- Text, headings, semantic containers, lists, tables, details and basic formatting are supported. Buttons are disabled. Only simple fragment links are retained.
- Scripts, event attributes, forms, inputs, images, SVG/MathML, embedded documents, external links/resources and CSS imports are unavailable. This is a static subset, not a full browser app preview. Full-document html/body attributes are not imported into the generated document.
- Combined selected HTML plus all live CSS files must fit 512 KiB, within the existing validated workspace limits. Generated output is capped at 2 MiB; repeated CSS at 512 KiB; HTML traversal at 10,000 nodes and depth 128. No source is written or modified.
- A refresh uses the server's saved shared state, including unopened CSS files. It does not merge offline buffers. Existing preview stays frozen until refresh, making its contents predictable during collaboration.

## Data flow and trust boundary

```mermaid
sequenceDiagram
  participant Member
  participant Editor
  participant API
  participant Frame as Sandboxed frame
  Member->>Editor: Preview HTML / Refresh
  Editor->>API: GET preview?fileId=ID + session
  API->>API: Check Origin, session, membership and source bounds
  API-->>Editor: Selected HTML + local CSS as JSON
  Editor->>Editor: Parse inert template, copy allowed elements/attributes
  Editor->>Frame: Generated srcdoc + restrictive CSP + empty sandbox
  loop While preview is open
    Editor->>API: Check membership every second
    API-->>Editor: Allowed or denied
  end
  Editor->>Frame: Remove on denied access or connection failure
```

The API never serves project HTML as an active top-level page on the account origin. JSON source is rendered only after building a fresh document using a small HTML allowlist. Parsing starts in an inert template. Unsupported namespaces/elements are omitted; event handlers and navigation attributes are never copied. CSS text is escaped so a literal </style> cannot escape the generated style element during serialization.

The iframe has an empty sandbox attribute: no scripts, same-origin access, popups, forms or top navigation permissions. Its document starts with CSP default-src 'none', script-src 'none', style-src 'unsafe-inline', base-uri 'none', form-action 'none', frame-src 'none' and object-src 'none'. Inline styles work; network stylesheet/image/font/fetch loads do not. These mechanisms follow the [HTML iframe sandbox standard](https://html.spec.whatwg.org/multipage/iframe-embed-object.html) and [CSP specification](https://www.w3.org/TR/CSP/). Browser tests verify both denied parent access and CSP-blocked CSS requests.

Membership probes run every second while the panel is open. A denied response clears the frame; a failed/over-two-second probe also clears it and requires refresh. This is a best-effort local UI check, not a guarantee while a browser is suspended or offline. Previously delivered source can be retained by a member and cannot be remotely recalled. Logout closes preview access too. Abort signals prevent stale loads from restoring a frame after close, revocation or file navigation.

## API and code walkthrough

| Method | Route | Result |
| --- | --- | --- |
| GET | /api/workspaces/:room/preview | Membership check, returns allowed |
| GET | /api/workspaces/:room/preview?fileId=ID | Member-authorized bounded HTML/CSS snapshot |

The existing exact-Origin gate, HttpOnly session cookie and no-store JSON headers apply. Anonymous requests receive 401, outsiders/removed members 404 and unsupported methods 405. Execution owners and preview members have different capabilities: preview does not create a Docker job.

1. [preview.ts](../src/workspace/preview.ts) reuses workspace source validation and selects the HTML/CSS payload. It excludes unrelated code.
2. [preview-http.ts](../server/preview-http.ts) checks membership, handles the source endpoint and provides the lightweight access probe.
3. [preview-document.ts](../src/workspace/preview-document.ts) parses a template, builds fresh allowed elements, resolves local stylesheets and inserts CSP. It never inserts the original document directly into the application DOM.
4. [PreviewPanel.tsx](../src/workspace/PreviewPanel.tsx) owns loading, explicit refresh, aborts, failure states, membership probes and frame disposal. Workbench composes it beside the existing runner without changing editor operations.

This feature teaches browser origins, sandbox permissions, CSP, inert parsing, URL resolution, authorization and asynchronous request cleanup. A static preview needs no process; an interactive Node/React preview will require a persistent process, protected proxy routing and a separate origin.

## Verification

`npm run check` covers type checking and preview payload selection/bounds/deletion/path failures. `npm run test:preview` starts fresh authenticated servers on ports 5180/23140 and tests:

- Local relative CSS and static HTML rendering; desktop/mobile layout.
- Scripts, embedded documents, event handlers, forms, navigation and style-element escape attempts; denied parent access and no external network dispatch.
- Member preview, frozen snapshots and explicit refresh after shared edits.
- Anonymous/outsider/removed-member/wrong-Origin/method denial.
- Frame removal after membership revocation, logout or connection failure, successful refresh after recovery without losing editor source, and closing/reopening during an in-flight load.

CI runs the same preview suite. Dynamic app serving, images/assets, dependency installation, preview URLs and terminal access remain future work.
