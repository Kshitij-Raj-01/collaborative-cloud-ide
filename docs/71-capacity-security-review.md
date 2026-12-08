# Local concurrency and security review

Measured 2026-12-08 on Windows x64, Node 24.13.0, 12 available logical CPUs and 16 GiB host RAM. This is evidence for the local minor-project demo, not a public-service capacity claim.

## Three-user collaboration check

The browser test `three browsers converge across 100 edits and record local visibility latency` opens three independent Chromium contexts on one shared file. Writers rotate for 100 changes; after each change both other browsers must display the same value. A third browser then reloads and recovers the final text. An isolated local run passed with p50 57 ms, p95 76 ms and maximum 101 ms. In the first full browser shard with six Playwright workers sharing the host, the same test passed with p50 152 ms, p95 358 ms and maximum 980 ms. The measurement starts before the browser edit action and ends when both other editors display the value; Playwright input and UI polling are included. The 300 ms p95 design target is not consistently met under concurrent test load. These are local observations, not internet latency or a guaranteed service level. The test records a JSON attachment for future runs. Concurrent overlapping edits, reconnect and independent undo have separate browser tests.

The current single-process local server rejects a seventeenth WebSocket connection (`server/collaboration.ts`). A connection is associated with a document, so this is a connection cap rather than a promise of 16 people in every workspace. The server also permits at most two active environments, two active commands and two active file-run jobs across its instance. A workspace has up to 64 logical entries and text files are bounded to 100 KiB. When a limit is reached, requests fail instead of silently starting more processes. More browser tabs and open files can consume connection capacity before 16 distinct people join.

For a larger service, the architecture would need shared durable storage, pub/sub for document updates between server instances, coordinated sessions and quotas, WebSocket-aware routing, a process queue, per-workspace resource limits and load tests on representative hardware. None of these are implemented here. Do not expose the local runtime as an untrusted public multi-tenant code execution service.

## Security controls inspected

| Boundary | Current evidence | Limit |
| --- | --- | --- |
| Account and project access | Passwords use scrypt; session tokens are random and stored by hash. HTTP, WebSocket and preview paths check current membership. Tests cover outsider denial and revocation. | Local JSON identity storage and single-process state. |
| Browser origin | API requires one of the configured local editor origins; WebSocket upgrades check Origin. Session cookies are HttpOnly and SameSite=Strict. | Local HTTP/WS has no TLS; production needs HTTPS/WSS and Secure cookies. |
| Collaboration messages | Each message rechecks session and document access; a five-second sweep closes revoked connections. WebSocket payload is capped at 2 MiB and total connections at 16. | No measured hostile-client flood or per-user WebSocket quota. |
| Code execution | Owner-only commands and bounded Docker file jobs; read-only source by default, no project network, dropped capabilities, CPU/RAM/PID/time/output limits. | Containers share the host kernel and are not a public hostile-tenant isolation guarantee. |
| App preview | Separate local origin; current membership checked per request; fixed container loopback target, response-size and cache caps, HTML CSP and read-only methods. | State-preserving HMR is absent. A hostile member can still create many distinct preview requests; per-client fetch quotas are future hardening. |
| Dependencies | `npm audit --json` and `npm audit --omit=dev --json` reported zero known advisories on 2026-12-08. | Advisories change; rerun before submission or deployment. |

The [OWASP WebSocket Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html) recommends Origin checks, continuing authorization, connection/message limits and security logging. The [OWASP Node.js Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Nodejs_security_cheat_sheet.html) recommends rate limiting and careful handling of cookie-authenticated requests. This review is a focused code and test review, not a penetration test or production security certification.
