# Expiring workspace invitations

Date: 2026-11-30. Completes the local invitation and membership-revocation slice, SHARE-001. The server remains loopback-only.

## Use the feature

1. As workspace owner, open **Manage access → Invitations**.
2. Choose 1 hour, 24 hours or 7 days, and a limit of 1, 5 or 10 new members. The default is one new member within 24 hours.
3. Click **Create invitation link**, then **Copy invitation link**. Copy it before closing the dialog or changing panels: the raw token is displayed only during that creation session. The owner can list invitation status later, but cannot recover the original token.
4. Share the link yourself. This application does not send email or other messages. A holder can sign in or create an account, review the signed-in email, then explicitly choose **Accept invitation**. Acceptance opens the shared room automatically.
5. Owners can revoke links from the same panel. Revocation stops future acceptance; existing members retain access. Use Members → Remove to revoke an existing collaborator's membership and live editing access.

The toolbar's **Copy workspace link** copies an ordinary room URL for existing members. It does not create an invitation or bypass authorization. Invitation links are bearer credentials: any registered account holding an active link can accept within its remaining budget. There is no email restriction on a link; add a specific registered email under Members when that is the desired access rule.

## Requirements and decisions

| Rule | Result |
| --- | --- |
| Owner manages invitations | Collaborators and outsiders cannot create, list or revoke them |
| Collaborator role only | Acceptance cannot transfer ownership or elevate an existing member |
| Explicit authenticated acceptance | Opening, previewing, signing in or cancelling does not grant membership or consume a use |
| Expiry/revocation | Server time is authoritative; expired/revoked/unknown tokens return 410 |
| Usage limit | One new membership consumes one use; simultaneous requests cannot exceed maxUses in this one server process |
| Existing membership | Repeat acceptance of an otherwise valid link returns the room without consuming another use, even if its budget is now used up |
| Removed recipient | A previously redeemed link cannot be replayed by that removed account, even if it was multi-use |
| Independent invitations | A removed person may still join through another active invite they hold; revoke relevant invites separately when removing access |
| Persistence | Membership, redeemed-account tracking and use count are saved in one identity snapshot |

The API permits integer lifetimes of 1–168 hours and budgets of 1–10. Invitation history is bounded at 128 records per workspace, including inactive records; cleanup/export policies remain future database work. There is a basic per-session redemption limit of 30 attempts per minute, kept in memory and reset on server restart.

## Flow

```mermaid
flowchart TD
  A[Owner creates invitation] --> B[Persist hashed token and limits]
  B --> C[Display raw link once]
  C --> D[Recipient opens link]
  D --> E[Capture fragment in memory and clear address bar]
  E --> F[Sign in or register]
  F --> G[Recipient clicks Accept invitation]
  G --> H{Token valid and membership allowed?}
  H -->|No| I[Show error; grant no access]
  H -->|Existing member| J[Open shared workspace]
  H -->|New member with use available| K[Commit membership and use together]
  K --> J
```

## Token handling

The server generates 32 random bytes and stores their SHA-256 digest with the invite ID, room, creator, timestamps, maximum/consumed uses and redeemed account IDs. Listing responses return public status fields only. The raw token is returned once by creation, not persisted or logged by our application.

Links use /#invite=TOKEN. A URI fragment is handled by the browser rather than sent in the requested HTTP resource URL; see [MDN's fragment reference](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment). AuthGate captures it into React memory and immediately replaces the current address with the fragment-free URL. Redemption sends the token in a JSON POST body over the existing accepted-origin, cookie-authenticated API. The token is not put into localStorage, sessionStorage or history state. History stores only a non-secret pending-invitation flag.

Refreshing before acceptance clears the in-memory token, so the app asks the user to reopen the original link. Cancelling clears the pending flag and returns to the local editor. Hash-only navigation into an already loaded editor goes through a page reload so normal unsaved-work warnings can run before switching away from buffers.

This token design applies random generation, expiry and limited consumption principles also described in [OWASP's URL-token guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html#general-security-practices). That guidance is written for password recovery; this project adapts its token-handling principles to workspace membership. Production HTTPS, host controls and XSS defenses remain required for public deployment.

## API and code walkthrough

| Method | Route | Access/result |
| --- | --- | --- |
| GET | /api/workspaces/:room/invitations | Owner lists status without raw tokens or hashes |
| POST | /api/workspaces/:room/invitations | Owner supplies hours and maxUses; returns token once plus status |
| POST | /api/workspaces/:room/invitations/:id/revoke | Owner revokes future joins; repeat revoke is idempotent |
| POST | /api/invitations/redeem | Signed-in account sends token; returns room and alreadyMember |

1. [identity.ts](../server/identity.ts) adds invitation state. Identity files made before this feature receive an empty invitation list in memory. Existing accounts, sessions and memberships are preserved.
2. invite validates owner/limits before generating a secret. revokeInvite checks the invite belongs to that room. redeemInvite checks validity, current membership, per-account replay and remaining budget before modifying a cloned state.
3. Redemption has no await between its checks and the complete snapshot commit. Requests serialize in the Node process, so a one-use race has exactly one new winner. A failed write publishes neither the membership nor the updated count. Multiple server processes would require a database transaction; this file adapter supports one writer only.
4. [identity-http.ts](../server/identity-http.ts) reuses Origin checks, JSON bounds and session verification. Actor identity and ownership come from server state, not invitation options supplied by the browser.
5. [InvitationManager.tsx](../src/account/InvitationManager.tsx) owns creation, temporary link display, clipboard fallback, status list and revocation. [AcceptInvitation.tsx](../src/account/AcceptInvitation.tsx) requires an explicit decision and validates the returned room before navigation. [AuthGate.tsx](../src/account/AuthGate.tsx) preserves pending acceptance through sign-in and supports switching accounts before accepting.

## Verification and limits

Model tests cover hashed-token persistence, restart loading, expiry, revocation, role checks, budgets, duplicate joins, replay after removal, legacy identity files and failed disk writes. Authenticated browser tests cover owner creation, a new recipient's registration/acceptance, a two-account race for one use, private API checks, UI revocation, invalid tokens, hash-only navigation, cancellation and refresh recovery. Desktop/mobile invitation management and the acceptance screen were inspected.

If a creation response is lost, the owner may see a retained invite whose raw link cannot be recovered; revoke it and create another. If redemption succeeds but its response is lost, an existing member can reopen the workspace from Saved workspaces, or retry the valid link without consuming another use. Expiry or revocation does not remove accepted membership.

No automatic delivery, email-bound invites, owner transfer or invitation audit UI yet. Token expiry is tested using the model clock; browser tests use real-time valid/revoked/exhausted cases. The full editor suite and protected account suite remain separate checks.
