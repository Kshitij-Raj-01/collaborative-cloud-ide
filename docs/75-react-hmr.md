# Protected React hot updates

New React starters leave Vite HMR enabled and poll the Docker bind mount for saved source edits. The preview keeps one iframe URL across edits, so CSS updates and React Fast Refresh can preserve component state. Node previews still refresh their iframe after the source revision changes. Existing React projects whose `vite.config.ts` contains `hmr: false` keep the earlier full reload behavior until their owner enables HMR and restarts the environment.

Vite runs on port 5173 inside a network isolated container. `server/app-manager.ts` accepts only Vite's `vite-hmr` WebSocket upgrade on the protected preview origin, checks current membership, and uses a bounded `docker exec -i` relay to the container loopback port. It rebuilds the handshake without forwarding the account cookie. Connections are limited to two per account and eight per preview, and they close on membership or session revocation. The HTTP asset gateway and its request and fetch limits still apply to module requests.

The Docker backed browser test edits CSS from a second CodeRoom tab and checks that the preview changes while a React counter stays at its prior value. The gateway is local development infrastructure; distributed WebSocket routing and public network exposure are separate work.
