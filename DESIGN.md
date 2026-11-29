# Product design system

Working brand: Collaborative Cloud IDE. Desktop-first development tool; the portal adapts to mobile, while full editing targets desktop browsers initially.

## Principles

- Workspace content is primary. Keep decorative elements out of the editing surface.
- Preserve the familiar IDE structure; customize meaningful workflow controls.
- Expose real runtime and connection state, with a clear recovery action.
- Separate project membership, online presence and runtime state.
- Use labels with colors; never imply success from color alone.

## Product surfaces

| Surface | Content and primary action |
| --- | --- |
| Sign in | Email/password, validation, session error; Sign in. |
| Project dashboard | Project name, role, last update, runtime status; New project. |
| Project overview | Members, runtime state, recent operations; Start/Open workspace. |
| IDE workspace | Our file explorer, textarea-based editor, tabs and panels plus project, connection and participants controls. |
| Share dialog | Create collaborator invitation, expiry/use policy, revoke action. |
| Runtime failure | Human-readable failure and correlation ID; Retry or inspect diagnostic summary. |
| Protected preview | Running app on separate origin; clear unavailable/access-denied page. |

## Portal layout

Desktop: 56 px header, 224 px navigation, content width up to 1200 px. Dashboard uses a readable project table; do not fill it with fabricated analytics. Below 768 px collapse navigation and keep project actions accessible. The custom IDE uses this token set: file tree on the left, tabs/editor in the center and a later terminal panel below. Initial textarea owns native text selection and caret rendering; do not draw a second caret or overlay that blocks input. Custom layout/rendering follows a separate accessibility milestone.

## Visual tokens

| Token | Dark | Light |
| --- | --- | --- |
| background | #101418 | #F6F8FA |
| surface | #181E25 | #FFFFFF |
| elevated | #222B35 | #EDF1F5 |
| text | #E7EDF4 | #17212C |
| muted text | #A7B4C3 | #526171 |
| border | #344150 | #CED6DF |
| accent | #80B7FF | #1757B8 |
| on accent | #10233C | #FFFFFF |
| success | #79D5A4 | #176B43 |
| warning | #F0C46A | #785000 |
| danger | #FFA1A1 | #A72331 |

Validate contrast on actual component backgrounds before shipping. Default to system theme, remember local preference, and align the IDE theme where supported.

Typography: system sans-serif for portal; native monospace stack for code/diagnostics. Body 14-16 px; page title 24 px; labels 13-14 px; never shrink essential text below 12 px. Spacing scale 4/8/12/16/24/32 px; control height 36 px desktop, effective touch targets 44 px; corners 6 px. Reserve shadows for overlays.

## Components

Buttons: primary/secondary/destructive; pending actions show text such as Starting and prevent duplicate submission. Status labels: Stopped, Starting, Running, Stopping, Failed; collaboration status is separate. Forms retain input on error and connect errors to fields. Dialogs trap focus, close with Escape where safe, and return focus to their trigger.

Participants: display names plus overflow count; presence is advisory, never an authorization source. Empty states explain the next step. Toasts acknowledge transient actions; persistent failures stay inline. Copy invite confirms copying without logging the token. Unsaved changes and stopped runtime must not share one ambiguous Saved label.

## Keyboard and accessibility

Visible focus, semantic forms, sensible tab order, skip link in portal, labelled icon buttons and reduced-motion support. Preserve IDE shortcuts; avoid intercepting command-palette, search, save or terminal shortcuts in the portal wrapper. Test browser zoom at 200%. Announce important state transitions without narrating every cursor update.

## Permission and failure states

Every view defines loading, empty, success, permission-denied, disconnected and failed states where applicable. An offline browser must not display a green Connected state. A queued start operation is not Running until health checks succeed. A removed member gets an access-ended screen, not endless reconnect retries.
