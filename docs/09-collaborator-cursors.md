# Visible collaborator cursors and selections

Implemented 2026-11-30 on feat/collaborator-cursors. This extends the [local collaboration slice](08-local-collaboration.md); rooms remain loopback-only and memory-only.

## Try it

If npm run dev is already running, stop it with Ctrl+C and restart it. The server now asks peers to refresh their presence when someone joins or reconnects.

```sh
npm run dev
```

Open http://127.0.0.1:5173/, create a shared room, then open its URL in another local browser window. Move the caret or select several lines in one window. The other shows a colored caret, session-name label and translucent selected ranges. The same palette slot appears beside that participant's name. Undo remains per session; cursor display does not change the document history.

## Read the implementation in this order

1. [session.ts](../src/collaboration/session.ts): receives relative selections through awareness and resolves them against the current Yjs document.
2. [presence-layout.ts](../src/editor/presence-layout.ts): measures document offsets as pixel rectangles in the native editor viewport.
3. [PresenceOverlay.tsx](../src/editor/PresenceOverlay.tsx): schedules measurement and draws decorative markers.
4. [presence.spec.ts](../tests/browser/presence.spec.ts): verifies positions and behavior in actual browser contexts.

## Why a hidden mirror is necessary

A textarea exposes selectionStart and selectionEnd, but does not give DOM ranges for its rendered characters. Replacing native input with a custom text renderer would be a much bigger change. Instead, create an invisible div with the same font, line height, spacing, tab size, padding, direction and unwrapped text as the textarea.

Set its textContent, not innerHTML: a source file containing markup must be displayed as text, never executed. A trailing zero-width sentinel provides a measurable position for an empty final line.

Browser Range.getClientRects measures actual text layout, including tabs and emoji. We use its horizontal positions and match vertical positions to the editor's line boxes. This avoids estimating all characters as one fixed width, which would fail for fallback fonts and complex characters.

## Coordinate transformation

The measurement is initially in viewport coordinates. Convert it into our overlay's local scrolling coordinates:

```text
x = character rectangle left - mirror rectangle left - textarea scrollLeft

y = top padding + line index * line height - textarea scrollTop
```

For multi-line selections, create a Range across the selected text and draw its visible rectangles. Only measure selection intersections with visible lines, and do not render offscreen carets. A backwards selection puts the remote caret at selection.start; a forward selection puts it at selection.end.

The overlay covers only textarea.clientWidth/clientHeight, excluding native scrollbar space. It has pointer-events:none and aria-hidden:true. The textarea continues to own typing, clipboard, focus, native selection and the local caret. The participant strip remains the accessible textual description of remote locations.

## Rendering lifecycle

- Scroll events schedule a measurement without blocking scrolling.
- ResizeObserver catches editor size changes such as sidebar toggles and narrow layouts.
- Font readiness/loading events and window resize trigger remeasurement.
- Text or participant changes schedule the next paint.
- requestAnimationFrame coalesces repeated triggers into one paint per frame.
- Cleanup cancels scheduled work and removes listeners/observers.

While this browser is composing IME text, its native buffer can differ from the shared document. Hide overlays until composition ends so a remote position is not drawn over the wrong local character. Hide them while disconnected or rejected. Restore current presence after reconnect.

## Reconnect bug found by testing

The Hocuspocus provider removes other clients' local awareness entries on disconnect. Replaying an unchanged awareness clock after reconnect does not revive a removed entry. Previously, peers could remain absent until they moved or the periodic heartbeat occurred.

The server now broadcasts a fixed presence:refresh stateless message on a successful connection. Each browser republishes only its own awareness state using the public awareness API, which increments its clock. Existing peers therefore become visible promptly, even if their cursors have not moved. This is ephemeral presence signaling, not an edit, account identity, permission or durable record.

## Test isolation

Playwright now starts fresh services at http://127.0.0.1:5174/ and ws://127.0.0.1:23135. It never reuses an operator's running development rooms on 5173/1234. The Vite test process explicitly bypasses the per-checkout dev lock while retaining its own strict port binding. If those test ports are occupied, the suite fails rather than attaching to an unknown service.

Configuration variables are development ports only:

- VITE_COLLABORATION_URL selects the browser's WebSocket endpoint; defaults to ws://127.0.0.1:1234.
- COLLABORATION_PORT selects the loopback server port; defaults to 1234.
- COLLABORATION_WEB_PORT selects allowed localhost page origins; defaults to 5173.

Tests stop their own services and leave the user's existing development process alone. Port overrides do not enable network authentication or make public deployment safe.

## Verification

The existing baseline passed before edits: 15 model tests, 18 Chromium tests, typecheck and production build. After implementation, all 15 model tests and 22 Chromium tests pass, plus typecheck and production build.

New scenarios verify backward/multi-line selection rendering, geometry after edits, vertical and horizontal scrolling, narrow resizing, non-blocking pointer input, empty final lines, emoji, tabs, hiding during composition/disconnect and restoration after reconnect. Dark/light screenshots were visually inspected. Browser geometry is checked independently against ASCII font measurements and computed line height.

## Remaining limits

Labels may overlap when multiple developers occupy the same position, or be clipped at viewport edges. Palette colors repeat after six slots; names distinguish sessions. Rendering remains unwrapped and tested in Chromium; bidi/RTL caret affinity, real OS IME, other desktop browsers and extreme browser zoom need further validation. Native textarea input is still the engine boundary; no syntax highlighting, custom local text renderer or virtualized editor is claimed.

Next milestone: project files/folders and tabs with stable identities and independent shared documents. Authentication and durable project storage remain required before expanding beyond local experiments.

## References

- [Range.getClientRects](https://developer.mozilla.org/en-US/docs/Web/API/Range/getClientRects)
- [ResizeObserver](https://developer.mozilla.org/en-US/docs/Web/API/ResizeObserver)
