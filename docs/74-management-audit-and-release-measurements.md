# Management activity and release measurements

The owner can open **Manage access → Activity** to inspect recent workspace management events. `GET /api/workspaces/:room/audit` requires a current owner session and the configured local editor Origin; members and outsiders cannot read it. The response has `Cache-Control: no-store`.

The identity record keeps at most 512 events across local workspaces. The endpoint returns the newest 100 events for the selected workspace. Each event has an ID, timestamp, room, actor ID, action, optional target ID and correlation ID. It deliberately excludes email addresses, passwords, session tokens, invitation links, command text, output and source code. This is a local bounded operational record, not an immutable forensic log: whoever controls the host data directory can alter or delete it.

Workspace ownership, member additions/removals and invitation creation/revocation/redemption are appended in the same atomic identity-record replacement as the corresponding access change. Repeating an already satisfied add, removal, revocation or redemption does not create a second management event. Authorized environment start, stop and resume, command start, file-run start and app-preview start **requests** are recorded before the corresponding manager handles them; these events describe attempts, not successful health checks or final outcomes. They use a validated request or environment generation ID as their correlation ID, so retrying the same request does not duplicate the event. Runtime status and operation history remain in their own manager records.

The tests check owner-only retrieval, member/outsider denial, restart persistence, absence of invitation tokens and idempotent environment request IDs. This closes the local demonstration of requirement FR-14 without claiming tamper-proof storage or a complete per-keystroke audit trail.

## Release measurements

The opt-in tests deliberately stay out of ordinary CI so a full browser suite does not spend 15 minutes on every commit.

| Check | Command in PowerShell | What is measured |
| --- | --- | --- |
| Three-browser endurance | `$env:CODEROOM_ENDURANCE='1'; npm run test:browser -- --grep 'three browsers remain synchronized for fifteen minutes'` | Three independent browser contexts rotate edits for 15 minutes, confirm both peers after each edit, then reload one browser. Attachment includes elapsed time, edit count, browser-visible latency distribution and approximate host CPU/memory. |
| Five warm Node launches | `$env:CODEROOM_MEASURE_WARM_START='1'; npm run test:environment -- --grep 'five warm environment launches'` | Five cycles from start request to health-verified ready, excluding image setup/download. Attachment includes every duration. Docker Desktop and the prepared Node image are required. |

The warm Node test passed locally on 2026-12-08: **6,022, 5,993, 5,994, 5,994 and 5,993 ms**, median **5,994 ms** and maximum **6,022 ms**. All five met the 15-second target on this machine. These numbers are not cloud startup guarantees. The full endurance test also passed: **180 edits over 911 seconds**, with p50/p95/max browser-visible latency of **72/95/138 ms** and successful final reload. See [the capacity review](71-capacity-security-review.md) for the host measurements, the interrupted first attempt and the limitations of this sequential workload.
