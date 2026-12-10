# Durable file-run queue and dedicated worker

With PostgreSQL mode enabled, set `CODEROOM_RUNTIME_QUEUE=postgres` on the primary to make file-run requests durable jobs in `coderoom_runtime_jobs`. The API validates owner access, source snapshot, selected file and input, then commits a queued record before returning HTTP 202. Run status, history, cancellation and request-ID idempotency use PostgreSQL. The API process does not create the file-run Docker container in this mode.

Start the primary first so it upgrades PostgreSQL schema v1/v2 to v3, then start one or more `npm run runtime:worker` processes with `COLLABORATION_DATABASE_URL` and a **worker-local** `CODEROOM_WORKER_DATA_DIR`. Install Docker and the fixed Node/Python runtime images on each worker host. Workers need PostgreSQL access and their own Docker daemon; they do not need the primary's workspace directory. The queue carries a bounded saved source snapshot. A worker checks the current account session and room ownership before execution and during each lease heartbeat. Logout or membership revocation requests cancellation.

Workers claim jobs using PostgreSQL row locks and `SKIP LOCKED`, hold a 15-second lease, and renew it while publishing bounded output and status. A graceful stop cancels its active run. If a worker dies, its local RunManager recovers and removes owned containers when that worker host restarts; another worker marks the expired queue entry `interrupted` rather than replaying possibly executed code. The owner can submit a new request ID to retry. Completed rows retain bounded output and discard the source payload. Worker-local completed checkpoints are removed after the database result is saved. One active job per room, 100 history rows per room and 10,000 global rows bound this initial queue. Clear completed history through the existing UI to reclaim rows.

Claims now also respect PostgreSQL-backed global and per-account active limits, and enqueue respects a per-account pending limit. See [global admission and quotas](94-global-admission-quotas.md) for settings and the focused concurrency test.

Use `npm run test:runtime:worker` with Docker Desktop and the fixed `node:24-alpine` image to verify durable enqueue, idempotency, separate-process execution, output persistence, cancellation, forced worker death, expired-lease recovery and logout revocation. `npm run test:postgres` verifies upgrading a v1 PostgreSQL schema to the queue-bearing v2 schema.

## Boundary

The file-run queue moves file runs. With `CODEROOM_WORKSPACE_WORKERS=postgres` enabled alongside it, long-lived environments, commands and app previews route to [dedicated workspace workers](95-workspace-runtime-workers.md). Without that setting, those APIs return 503 in queued mode. A single PostgreSQL primary, the current JSONB account/workspace records and other local limits remain. Neither worker path alone completes the unrestricted public-service architecture.
