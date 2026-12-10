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
6. For remote app previews, set
   `COLLABORATION_PREVIEW_DOMAIN=kshitij-raj.tech`. This starts a fixed gateway
   on `127.0.0.1:1235`. Route `*.kshitij-raj.tech` to that gateway using the
   [Cloudflare Tunnel example](../deploy/cloudflared-preview.yml.example) and
   a wildcard DNS record. The gateway accepts only `preview-<room>` hosts,
   exchanges a short one-use ticket for a host-only cookie, and checks current
   membership and runtime generation on every asset and HMR request. The
   browser never receives a random localhost preview port. Cloudflare's free
   Universal SSL covers first-level subdomains on a full DNS setup; see its
   [certificate documentation](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/)
   and [Tunnel wildcard routing](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/configuration-file/).
7. Use the existing offline backup script during a quiescent maintenance window
   and verify a restore on a separate directory before relying on it.

The ingress and preview gateway have focused local tests. **They have not yet
been deployed or tested together on Oracle Cloud.** The local Agent MCP
endpoint stays local. Do not expose this configuration to unrestricted
registrations.

## Scaling boundary

The current two-process mode uses Redis for Yjs updates and presence. A remote
replica can use its own local data directory and ask the primary to authorize
and persist documents. An opt-in PostgreSQL mode stores the primary's accounts,
workspaces and Yjs documents on a network database (see the
[migration guide](92-postgresql-network-database.md)). The primary still owns
API operations and Docker runtimes. Its per-process connection, command and
environment caps protect a small VM; they are not global quotas.

For a future public service, retain the single HTTPS ingress but separate:

- **Control plane:** accounts, membership, workspace metadata and admission.
- **Document sync nodes:** stateless WebSocket nodes with Redis fanout and
  durable snapshots in shared storage.
- **Runtime workers:** an opt-in [PostgreSQL queue](93-runtime-worker-queue.md)
  dispatches bounded file runs to separate worker processes. A separate
  [workspace worker path](95-workspace-runtime-workers.md) now hosts long-lived
  environments, commands and app previews with durable room assignments.
- **Preview gateway:** the primary now routes preview HTTP and HMR to the
  assigned worker. Ticket/session state remains worker-local and needs durable
  recovery or reissue on restart.
- **Durable state:** PostgreSQL now stores bounded account/workspace/document
  records, file-run jobs and worker allocations with leases. Object storage,
  normalized tables and verified database backups remain.

The current local Docker runner is an implementation behind the existing
`RuntimeEngine` and `EnvironmentEngine` interfaces, not hostile-tenant
isolation. Public self-service requires a separate security review and stronger
worker isolation before registration can be opened.

On a Linux worker with [gVisor `runsc` installed as a Docker runtime](https://gvisor.dev/docs/user_guide/quick_start/docker/),
`COLLABORATION_SANDBOX_RUNTIME=runsc` selects it for file jobs, project
environments, and dependency preparation. An invalid runtime value stops the
server at startup; a missing `runsc` installation makes container creation
fail. This option does not separate the Docker daemon from the web process,
provide global quotas, or replace a dedicated worker host. Keep the public
origin registration allowlist enabled.
