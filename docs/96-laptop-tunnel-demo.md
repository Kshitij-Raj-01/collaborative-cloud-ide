# Laptop-hosted minor-project demo on ide.kshitij-raj.tech

This deployment uses the existing Windows laptop and Docker Desktop. Cloudflare Tunnel forwards the public HTTPS editor host and first-level preview hosts to loopback listeners. The laptop, Docker Desktop, Node server and `cloudflared` must stay running. It is an invited-team demonstration, not an always-on public code execution service.

## Before changing DNS

The domain currently uses `ns1.vercel-dns.com` and `ns2.vercel-dns.com`. Cloudflare's Free plan requires a full DNS setup for this stable tunnel. In the current Vercel DNS dashboard, export or record **all** A, AAAA, CNAME, MX, TXT, CAA and verification records, including the root and `www` website and any mail records. Add the domain to the existing Cloudflare account on the Free plan and compare Cloudflare's imported records against the Vercel list. Keep the existing site records DNS-only initially. Check whether DNSSEC is enabled and follow Cloudflare's migration instructions before switching the registrar's nameservers. Switch nameservers only after every record is accounted for; verify the existing root, `www` and mail routing afterward. Do not replace those existing records with the tunnel target.

References: [Cloudflare full DNS setup](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/), [wildcard DNS precedence](https://developers.cloudflare.com/dns/manage-dns-records/reference/wildcard-dns-records/), [first-level Universal SSL](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/).

## Prepare CodeRoom locally

1. Start Docker Desktop. Run `npm ci`, `npm run demo:doctor -- --tests` and `npm run runtime:setup -- --react` once if dependencies or the React image are missing. `npm run runtime:setup` prepares Node; add `-- --python` only when demonstrating Python.
2. Copy `.env.tunnel.local.example` to `.env.tunnel.local`. Replace `COLLABORATION_REGISTRATION_EMAILS` with the owner and invited member email addresses. Keep this file out of Git. The example uses `data/tunnel-demo`, so local development rooms are untouched. If you need an existing project, import its ZIP into a new demo room.
3. Run `npm run build`. Leave `VITE_COLLABORATION_URL` unset for this build: an HTTPS page chooses `wss://ide.kshitij-raj.tech/sync` automatically.
4. In one terminal, run `npm run tunnel:server`. In another, run `docker compose -f deploy/compose.tunnel.yml up -d`. Caddy serves the built UI and forwards API and sync requests to the Node loopback listener. Its published port is bound only to `127.0.0.1:8080`. The Node control and preview listeners remain on `127.0.0.1:1234` and `127.0.0.1:1235`; do not forward those ports on the router or expose the Docker socket.
5. Check the local ingress with `curl.exe -i -H "Host: ide.kshitij-raj.tech" http://127.0.0.1:8080/` (expect HTML and HTTP 200). `curl.exe -i -H "Host: ide.kshitij-raj.tech" -H "Origin: https://ide.kshitij-raj.tech" http://127.0.0.1:8080/api/auth/me` should reach the API and report a guest session. Browser sign-in requires HTTPS because the session cookie is Secure.

The Caddy container uses `host.docker.internal` to reach the Windows host's loopback control server. It does not run project containers; the Node process asks the host Docker Desktop engine to create those. Restart `npm run tunnel:server` after changing its environment file, and rebuild the UI after source changes.

## Create the stable tunnel

1. Install the official `cloudflared` client on Windows and sign in with `cloudflared tunnel login`. In the browser, authorize the `kshitij-raj.tech` zone. Run `cloudflared tunnel create coderoom-demo` and note the tunnel UUID and generated credentials JSON path. Never commit the credentials file.
2. Copy `deploy/cloudflared-ide.yml.example` to ignored `deploy/cloudflared-ide.local.yml`. Replace the UUID and credentials path. The exact `ide.kshitij-raj.tech` route must be **before** the wildcard preview route.
3. Once the Cloudflare zone is active, create proxied CNAME records for `ide` and `*`, both pointing to `<UUID>.cfargotunnel.com`. Cloudflare's DNS page or `cloudflared tunnel route dns <UUID> ide.kshitij-raj.tech` can create the exact record; create the wildcard in the DNS page if the CLI does not accept it. Existing exact records such as `www` take precedence over the wildcard. Do not alter them.
4. Run `cloudflared tunnel --config deploy/cloudflared-ide.local.yml ingress validate`, then `cloudflared tunnel --config deploy/cloudflared-ide.local.yml run coderoom-demo`. The tunnel is outbound-only; no home router port forwarding is needed.

References: [create a locally managed tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/create-local-tunnel/), [wildcard ingress rules](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/configuration-file/), [Tunnel WebSocket support](https://developers.cloudflare.com/cloudflare-one/faq/cloudflare-tunnels-faq/).

## Public acceptance check

From a second device using mobile data, open `https://ide.kshitij-raj.tech/`. Register an allowlisted owner and member, share a workspace, and verify live edits, presence and selective undo in two browsers. Create and run the React starter, open its `https://preview-<room>.kshitij-raj.tech/` protected preview, change a component to check hot update, and remove the member to confirm edit and preview access end. Refresh and restart the Node server once to confirm saved workspaces. Keep a short screen recording as a backup for an unreliable internet connection.

If the editor loads but sync fails, inspect the `/sync` WebSocket and Caddy logs (`docker compose -f deploy/compose.tunnel.yml logs ingress`). If the editor works but preview fails, verify the wildcard DNS record, Cloudflare certificate, preview gateway on loopback port 1235 and the ordered tunnel ingress rules. A `502` usually means a local origin process is not running. Sign-in and previews cannot be fully tested over the local HTTP ingress because Secure cookies require HTTPS.

Stop by closing the tunnel and Node terminal and running `docker compose -f deploy/compose.tunnel.yml down`. Keep the tunnel DNS records only while this demo is intended to be reachable. Back up the stopped `data/tunnel-demo` directory with the existing offline backup command before a major change.
