# Fair app preview request budgets

The protected app preview checks the current CodeRoom session and workspace membership before counting a request. Each signed-in account can make up to 120 GET or HEAD preview requests in a 60-second window per running preview session. A further request returns HTTP 429; another account has its own budget. Cached assets still count as requests, so changing query strings cannot bypass the window. The budget resets with a new preview session.

Uncached asset requests use a second limit before Docker fetch: at most eight distinct fetches at once per account and 24 across that preview session. Requests for the same path share the existing in-flight fetch and consume no second fetch slot. A slot is released whether the fetch succeeds, fails, or uses its one retry. These values leave room for normal parallel React module loading while bounding distinct-path bursts.

`server/preview-budget.ts` owns the counters. `server/app-manager.ts` applies them only after host, session and membership validation. The unit tests cover window reset, account isolation, concurrent slots and release. An HTTP-boundary test verifies that the 121st request returns 429 while a second account can still fetch. The limits are in-memory and single-process; public multi-server hosting would need shared quotas and edge protection.
