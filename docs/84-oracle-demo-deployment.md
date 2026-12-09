# Oracle VM deployment path

CodeRoom's first online target is an invited team on one Linux VM. The public
endpoint stays on one HTTPS origin; only Caddy binds public ports. The Node
control process and its Docker daemon stay on the VM's loopback/private side.

## Current deployment boundary

1. Point `ide.kshitij-raj.tech` at the VM. Leave the existing `www` records alone.
2. Install Node 24, Docker Engine, Caddy, and the project dependencies. Prepare
   the Node, Python and React runtime images on the VM's Arm architecture with
   `npm run runtime:setup -- --node`, `--python`, and `--react`.
3. Build the UI with `npm run build`; HTTPS pages default to
   `wss://<current-host>/sync`. Set `VITE_COLLABORATION_URL` at build time only
   if a different ingress path is deliberately configured.
4. Set `COLLABORATION_PUBLIC_ORIGIN=https://ide.kshitij-raj.tech`,
   `COLLABORATION_SECURE_COOKIES=1`,
   `COLLABORATION_REGISTRATION_EMAILS=<invited-emails>`,
   `COLLABORATION_DATABASE=sqlite`, and `WORKSPACE_DATA_DIR` to a persistent
   VM directory outside the checkout. Never put secrets or user data in Git.
5. Run the control server on its default `127.0.0.1:1234` and use
   [deploy/Caddyfile](../deploy/Caddyfile) with
   `CODEROOM_HOST=ide.kshitij-raj.tech` to route `/api/*`, `/auth/callback`,
   and `/sync`. The proxy rewrites upstream Host to the loopback value checked
   by the server. Do not publish port 1234 or the Docker socket.
6. Use the existing offline backup script during a quiescent maintenance window
   and verify a restore on a separate directory before relying on it.

The ingress config supports accounts, file editing and document sync. **It is
not a complete online demo yet:** live app previews still return randomly
allocated loopback URLs. A separate fixed preview gateway with per-room
authorization and an isolated browser origin is required before claiming
React/Node previews work remotely. The local Agent MCP endpoint also stays
local. Do not expose this configuration to unrestricted registrations.

## Scaling boundary

The current optional two-process mode uses Redis for Yjs updates and presence,
but shares one local workspace directory. The primary process still owns API
operations and Docker runtimes. Its per-process connection, command and
environment caps protect a small VM; they are not global quotas.

For a future public service, retain the single HTTPS ingress but separate:

- **Control plane:** accounts, membership, workspace metadata and admission.
- **Document sync nodes:** stateless WebSocket nodes with Redis fanout and
  durable snapshots in shared storage.
- **Runtime workers:** dedicated hosts that accept authenticated, queued jobs
  and run one isolated workspace per allocation.
- **Preview gateway:** a fixed public route that checks membership on every
  request and never shares the editor's browser origin.
- **Durable state:** transactional database, object storage for snapshots,
  verified backups and a job queue with leases for crash recovery.

The current local Docker runner is an implementation behind the existing
`RuntimeEngine` and `EnvironmentEngine` interfaces, not hostile-tenant
isolation. Public self-service requires a separate security review and stronger
worker isolation before registration can be opened.
