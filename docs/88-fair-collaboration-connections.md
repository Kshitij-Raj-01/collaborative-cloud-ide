# Fair document connection limit

CodeRoom keeps a global cap of 16 live document WebSocket connections and now allows at most eight established connections per signed-in account across all rooms. A browser tab or open document can consume one connection. At the account limit, another document connection is rejected with guidance to close a tab; another account can still connect while global slots remain. Closing a tab removes its connection from the active registry and frees the account slot.

The server checks the count during authentication and again when the connection becomes established. The second check handles simultaneous authentication attempts that both saw the same free slot. Membership and session checks still run before the quota check. Legacy unauthenticated editor tests do not use an account quota.

The Chromium auth test opens eight documents from one account, verifies a ninth is rejected, confirms an invited second account connects, then closes a tab and confirms the first account can connect again. This is a fairness guard for the local single-process demo, not a distributed quota. It does not stop a burst of unauthenticated sockets from briefly occupying the global admission path; public hosting would need edge limits and coordinated counters.
