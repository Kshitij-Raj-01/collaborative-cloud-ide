# Auth browser suite and local sign-in throttling

The full auth browser suite creates many separate accounts. Running every test against one local server can exceed CodeRoom's real limit of 30 registration and sign-in attempts per loopback address in 60 seconds. This produced HTTP 429 in the later invitation test on GitHub Actions; the invitation behavior itself did not fail.

`npm run test:auth` now runs three sequential Playwright shards. Each shard starts its own auth server and temporary workspace data through `playwright.auth.config.ts`, so the security limit stays enabled. The runner writes distinct results under `work/auth-browser-results/auth-shard-1` through `auth-shard-3` and stops at the first failed shard. `npm run test:auth -- --shard=2/3` runs one shard directly while diagnosing a failure.

The editor browser suite already uses separate server shards for its workspace limit. This auth runner applies the same approach to the authentication budget. CI should pass the complete suite without reducing production throttling or ignoring any auth tests.
