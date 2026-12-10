# Team capacity, backups, and language assistance

## Local team capacity

The document connection cap is 64 per server by default. `COLLABORATION_MAX_CONNECTIONS` accepts 16–128; it is a resource guard, not a guarantee of that many people in one room. Each account still has eight active document connections by default. Redis-backed nodes now also coordinate cluster and account connection leases; see [global admission and quotas](94-global-admission-quotas.md). Workspace tree polling runs every 1.5 seconds and uses conditional requests so unchanged trees return HTTP 304. An opt-in `TEAM_LOAD_TEST=1 npm run test:cluster` exercise passed with 24 distinct signed-in users across two local servers: all 24 saw one shared edit, then the test checked process restart and access revocation. This is a local functional test, not a capacity benchmark or a claim that 128 users are safe on every machine. There is still no load balancer, primary failover or full multi-host service architecture.

## Encrypted offline backups

Stop every CodeRoom server before backup or restore. Active servers leave `_active-*.lock` markers in the workspace data directory; the backup command refuses any `.lock` marker. After a crash, inspect the process and data before removing a stale marker. Use a strong passphrase outside source control; the archive includes account password hashes and session hashes as well as workspace contents.

PowerShell example:

```powershell
$env:CODEROOM_BACKUP_PASSWORD = 'your unique passphrase of at least 16 characters'
npm run backup:create -- --data D:\CodeRoomData --file D:\Backups\coderoom-2026-12-09.crb
npm run backup:verify -- --file D:\Backups\coderoom-2026-12-09.crb
npm run backup:restore -- --file D:\Backups\coderoom-2026-12-09.crb --data D:\CodeRoomRestored
```

Restore only creates a new, nonexistent directory; it will not overwrite active data. Set `WORKSPACE_DATA_DIR` to the restored directory before restarting. The format uses AES-256-GCM with a scrypt-derived key, a per-backup random salt and nonce, and per-record SHA-256 checksums. It backs up workspace records and identity data, not ephemeral Docker containers, command sessions, GitHub OAuth app secrets, or local runtime working copies. A backup is valid only when `backup:verify` succeeds and a test restore opens the expected rooms.

When `COLLABORATION_DATABASE=sqlite` is enabled, the same command backs up the committed database after checking integrity and checkpointing WAL. See [database mode](91-semantic-merge-database-scripts.md).

## Language assistance and terminals

For JavaScript and TypeScript source files, the primary starts the bundled TypeScript 7 LSP server on demand. CodeRoom sends the current unsaved editor text and uses the LSP `textDocument/completion` response for suggestions. The first suggestion can be accepted with Tab or clicked; Escape dismisses it. Up to two workspace language-server processes run at once and idle ones close after two minutes. The server uses a generated project directory and does not install npm packages. The first version exposes completions only; diagnostics, hover, rename, other languages, snippets and automatic import edits are still future work.

Interactive terminals now last at most 10 minutes, with a two-minute idle cutoff, 64 KiB input and 512 KiB captured output. Finite commands remain at 10 seconds and 64 KiB output; Node debugging remains at five minutes. The parent environment still has a 15-minute lease and may end earlier. Terminal state remains tied to the starting session and is interrupted by server restart.
