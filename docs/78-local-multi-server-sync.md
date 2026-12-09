# Local two-server collaboration

CodeRoom can run two collaboration processes on one host. They share a workspace directory and use Redis to exchange Yjs document and presence updates. The primary owns HTTP APIs, Docker runtimes, Git and command sessions. The replica accepts its own editor WebSockets and forwards HTTP to the primary. This is an opt-in teaching and testing mode, not a multi-host deployment or a failover cluster.

## Automated proof

With Docker Desktop running and dependencies installed, run `npm run test:cluster`. It starts a temporary Redis container, two collaboration processes, two web servers and two browser sessions. The test checks simultaneous edits, presence, a server-side document import, both process restarts and member revocation. It stops its processes and Redis container at the end; ignored test data remains under `work/cluster-*`.

Set `TEAM_LOAD_TEST=1` to extend this local test to 24 distinct signed-in users and verify that each sees a shared edit. See [team capacity and backups](90-team-scale-backup-language.md) for its limits.

## Manual configuration

Run Redis locally. Start a primary with `COLLABORATION_REDIS_HOST=127.0.0.1`, `COLLABORATION_REDIS_PORT=<redis port>`, `COLLABORATION_PORT=1234`, `COLLABORATION_WEB_PORT=5173`, `COLLABORATION_EXTRA_WEB_PORTS=5174` and an absolute `WORKSPACE_DATA_DIR=<shared directory>`. Start a replica with the same Redis and data directory, `COLLABORATION_PORT=1235`, `COLLABORATION_WEB_PORT=5174` and `COLLABORATION_PRIMARY_PORT=1234`. Start two Vite web instances on ports 5173 and 5174, using `VITE_COLLABORATION_URL=ws://127.0.0.1:1234` and `ws://127.0.0.1:1235` respectively. All listeners are loopback only. Use an absolute shared directory so both processes derive the same Redis namespace.

The shared JSON records are protected by a local exclusive lock. Document writes merge Yjs updates before replacing records, and each server refreshes identity and workspace data from the shared directory. A stale `.lock` after a crash must be inspected and cleared by an operator after confirming that no writer remains. Redis only distributes live updates; disk records remain the recovery source.

The primary is a single point of failure for API and runtime operations. Limits on WebSockets and background jobs apply per process, not globally. This mode has no load balancer, distributed quota, shared filesystem across hosts, production TLS, or automatic primary election. Do not present its two-node test as an internet-scale load test.
