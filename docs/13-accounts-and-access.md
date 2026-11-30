# Accounts, sessions and workspace access

Date: 2026-11-30. Local M3 implementation. Production hosting, TLS and production database deployment remain separate work.

## Try the complete flow

1. Start npm run dev and open http://127.0.0.1:5173/. Create a local account with an email and a password of at least 12 characters. No email is sent or verified.
2. The first registered account becomes owner of existing rooms made before accounts existed. The registration screen states this explicitly. Create this first account yourself on your trusted local installation. Later accounts receive no automatic access to old rooms.
3. Share this workspace or Create shared room. Both now use a server-created room owned by the signed-in account. Typing an arbitrary new room name into Join room does not create a project or claim ownership.
4. In another browser profile/private context, register a second account. The owner opens **Manage access**, enters that registered email and clicks **Add collaborator**. Send the room URL to the collaborator yourself; the app sends no messages.
5. Both members can edit files. Only the owner can rename the workspace, add collaborators or remove them. Removing a member immediately closes their active editing connections and blocks subsequent file/API access.
6. Sign out revokes that session, including its active editing tabs. Other independently signed-in sessions remain valid. Sessions expire after eight hours; a five-second server sweep closes idle expired connections, and every incoming editing message also checks current session and membership.

The toolbar now calls the ordinary access URL Copy workspace link. It grants no membership by itself. Expiring invitation tokens and explicit acceptance are implemented under [Manage access → Invitations](14-workspace-invitations.md).

## Storage and upgrade

The existing workspace JSON files remain in data/workspaces. The new _identity.json in the same directory stores users, salted password hashes, hashed session tokens, workspace owners and collaborator IDs. Its leading underscore excludes it from workspace-file discovery. Runtime data remains ignored by Git. Back up the complete directory while the owning server is stopped; restoring only the room files does not restore ownership or accounts.

The identity store follows the same complete temporary-write, flush and rename pattern. It publishes its next in-memory state only after the disk write succeeds. Only one server process may own the data directory. A malformed identity file stops startup instead of resetting accounts. Do not delete the identity file to troubleshoot sign-in: this removes ownership and session records and reopens first-account bootstrap.

The first local account can import older unscoped browser drafts. New browser drafts use coderoom.workspace.local.v1.ACCOUNT_ID so switching accounts in the same browser does not display another account's draft. A local sign-out saves the current draft. Shared sign-out saves cached buffers, including interrupted input, under coderoom.signout.ACCOUNT_ID.ROOM; when that account reopens the room, **Download sign-out backup** exports the JSON without automatically merging it into shared code. Backups include cached files only, not unopened server files. Browser storage is not encrypted and is not a security boundary against somebody controlling the same browser or OS account.

If a browser backup fails, the app stays open with its buffers. Download important files first, or explicitly choose **Sign out without saving**. Removing access cannot erase source code a user already received or downloaded.

Room creation and ownership currently use separate local snapshots. If the ownership write fails after creating a room, the room is retained but is not visible or accessible to accounts until an operator repairs the mapping from backups. This fails closed; cross-record atomic transactions belong in the planned database adapter.

## Authentication mechanics

| Item | Implementation |
| --- | --- |
| Passwords | Asynchronous Node scrypt; N=32768, r=8, p=3; random 16-byte salt; 32-byte result |
| Password input | At least 12 UTF-16 units, at most 1024 UTF-8 bytes; not normalized or trimmed |
| Password verification | timingSafeEqual against the stored hash; an unknown email still performs derivation |
| Session credential | Random 32-byte token; only its SHA-256 digest is persisted |
| Browser session | HttpOnly, SameSite=Strict, Path=/ cookie; eight-hour lifetime |
| HTTP checks | Exact allowed Origin, credentialed CORS, JSON-only mutations, bounded request bodies |
| Basic limits | Two simultaneous password derivations, 30 login/registration attempts per IP per minute, 256 users, eight active sessions per user, 1024 total active sessions |

The scrypt parameters are one of the configurations listed by [OWASP's password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt). Node supplies the [scrypt, random and comparison primitives](https://nodejs.org/api/crypto.html). Cookies intentionally omit Secure on this HTTP loopback prototype; TLS plus Secure cookies and a deployment-specific registration/host policy are required before public hosting. In-memory rate limits reset when the server restarts.

## Authorization and code walkthrough

1. [identity.ts](../server/identity.ts) separates identity/session verification from workspace roles. Membership belongs to the server's identity state, never to awareness fields or a browser-supplied role. It rechecks duplicate registration after asynchronous hashing to handle concurrent sign-up.
2. [identity-http.ts](../server/identity-http.ts) implements GET /api/auth/me and POST /api/auth/register, /login and /logout. It also handles GET/POST /api/workspaces/:room/members and POST /api/workspaces/:room/members/remove. Unknown users are not created by adding an email.
3. [workspaces.ts](../server/workspaces.ts) filters catalog results by membership, checks read/edit access before looking up a room, checks ownership before naming, and assigns ownership to imported rooms. Missing credentials return 401; inaccessible workspace resources return 404.
4. [collaboration.ts](../server/collaboration.ts) verifies the cookie and workspace membership in onAuthenticate before a document is admitted, then resolves the file. This uses the [Hocuspocus authentication hook](https://tiptap.dev/docs/hocuspocus/guides/authentication). Subsequent messages recheck the session and role. Logout/removal closes matching live document connections; the registry is cleaned on disconnect.
5. [session.ts](../src/collaboration/session.ts) sends a non-secret placeholder to trigger the authentication exchange. The HttpOnly cookie is the actual credential. It recognizes the server's access-ended close reason as rejection, makes editing read-only and retains already received text for download. A normal connection failure still permits offline editing as before.
6. [AuthGate.tsx](../src/account/AuthGate.tsx) loads the current account, renders registration/sign-in when needed and remounts the workbench on identity changes. Account passwords and session tokens are never put in localStorage. [AccessPanel.tsx](../src/account/AccessPanel.tsx) exposes membership management; server checks remain authoritative even if somebody bypasses the UI.

## Verification and remaining work

Identity tests verify password/token hashing, persistent sessions, first-owner assignment, duplicate accounts, expired/revoked sessions and owner-only membership changes. Authenticated browser tests verify registration/sign-in/out, legacy draft migration, same-browser draft isolation, private catalog and file access, unauthorized WebSocket rejection, collaboration after adding a member, established connection revocation and HttpOnly cookies. Desktop/mobile registration layouts were inspected.

Run npm run check, npm run build, npm run test:browser and npm run test:auth. The older 36 editor/collaboration regressions explicitly enable COLLABORATION_TEST_LEGACY on isolated ports/data to retain their original scenarios. That test-only switch is forbidden on the ordinary development port 1234. The separate auth suite never enables it; it tests the default protected server. CI runs both suites.

Password reset/change, email verification, MFA, an account administrator/recovery UI, an external identity provider and production database transactions are not implemented. Invitation tokens are now available through [the invitation flow](14-workspace-invitations.md). The server remains bound to loopback; this is not a public deployment approval or a hostile multi-tenant runtime boundary.
