# PostgreSQL network database and migration

`COLLABORATION_DATABASE=postgres` makes PostgreSQL the primary's canonical account, workspace and saved Yjs document store. The control process loads a bounded working set at startup and serializes writes to PostgreSQL. A POST response waits for its queued writes; a WebSocket document change also waits for persistence and closes connections if storage fails. The remote sync replicas continue to use the primary RPC and Redis, with their own local runtime directories.

## Migrate an existing local installation

1. Stop **all** CodeRoom servers and make an encrypted local backup with `npm run backup:create -- --file <archive>`. Keep the local data directory intact.
2. Start an empty PostgreSQL database. For local Docker, set `CODEROOM_POSTGRES_PASSWORD` in your shell and run `docker compose -f deploy/compose.postgres.yml up -d`. The container port binds to loopback only.
3. Set `COLLABORATION_DATABASE_URL` to a PostgreSQL URL such as `postgresql://coderoom:<url-encoded-password>@127.0.0.1:5432/coderoom`. Run `npm run db:migrate -- <data-directory>`. This imports the JSON rooms and `_identity.json`, or the SQLite database when one exists, in a single transaction. It refuses a populated destination and leaves the source untouched.
4. Set `COLLABORATION_DATABASE=postgres`, keep `WORKSPACE_DATA_DIR` for runtime checkpoint files, and start the primary. Check account login, workspace listing and a saved edit. A database advisory lock rejects a second primary, because the in-process working set assumes one API writer. Loss of that lock fails the process closed for new requests and document edits.
5. Use PostgreSQL-native backups, such as `pg_dump` plus regular restore tests. The existing `backup:create` script covers local JSON/SQLite only; it does **not** back up PostgreSQL.

The service refuses to start with an empty PostgreSQL database if the chosen data directory still has local account/workspace records. This prevents an accidental blank account view before migration. A failed migration rolls back; a repeated migration to an already populated database is rejected. The integration test runs both JSON and SQLite migrations, a live login, a workspace mutation, and a database reload: `npm run test:postgres`.

## Current boundary

The PostgreSQL schema stores each bounded workspace record and identity state as JSONB. It removes the primary's local filesystem dependency for these records, but the primary still owns one in-memory working set and the existing account/workspace limits. Schema v3 adds a durable file-run queue and a [workspace worker registry and allocation table](95-workspace-runtime-workers.md). Command history, worker-local runtime containers, GitHub connection configuration and preview sessions remain outside PostgreSQL. The next database step is normalized account/workspace tables with per-workspace transactions; that is necessary before public self-service and primary failover.
