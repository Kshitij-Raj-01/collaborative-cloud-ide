# Security and trust model

Initial release is a local, small trusted-team alpha. It is not an unrestricted public code execution service. Public repository visibility is independent of runtime exposure.

Implemented local account/session and membership enforcement, including HTTP and WebSocket revocation, is documented in [accounts and access](13-accounts-and-access.md). The boundaries below also include future runtime and deployment requirements.

## Boundaries

1. Browser to control API: authentication, CSRF/Origin checks, validation, limits.
2. Control API to agent: authenticated narrow lifecycle RPC or equivalent private transport.
3. Agent to Docker: privileged capability confined to the operator side; never in a project container.
4. Project runtime to host/control plane: separate network, volumes and credentials.
5. IDE/preview gateway: current membership and session checks for HTTP and WebSockets.
6. Collaboration service: bind Yjs document access to current project membership; possession of a document ID is not authorization. Transaction origins and awareness names are not trusted user identities.

## Threats and controls

| Threat | Control and verification |
| --- | --- |
| IDOR / guessed project ID | Membership checks on all project, operation, invite and access endpoints. |
| Removed member retains access | Revoke grants and terminate active gateway/collaboration sessions; test established connections. |
| Malicious project JavaScript | Separate preview origin, scoped cookies, strict target routing; no platform secrets in runtime. |
| SSRF via preview proxy | Route lookup by registered workspace/port; no arbitrary URLs or caller-supplied hostnames. |
| Shell injection in lifecycle | Typed allowlisted template IDs; no concatenated user-supplied shell commands. |
| Runtime escape / host access | Non-root where feasible, dropped capabilities, no privileged mode/socket mounts, no arbitrary host mounts. Containers are not a sufficient hostile-tenant boundary by themselves. |
| Resource exhaustion | Configured CPU/RAM/PID/disk/output limits; bounded workspace count and startup timeout. |
| Path traversal / unsafe import | Canonical path checks, symlink policy, bounded archive extraction before import is enabled. |
| Secret leakage | Git ignore rules, placeholder examples, redacted diagnostics and metadata-only audit logs. |

## Alpha permissions

| Action | Owner | Collaborator |
| --- | --- | --- |
| Read/edit project | Yes | Yes |
| Run commands | Bounded file jobs and workspace shell commands | Shared output only; execution is owner-only |
| Open preview | Yes | Yes |
| Inspect source changes and Git history | Yes | Yes |
| Commit saved source to local Git history | Yes | No |
| Start/stop environment | Yes, bounded Node/Python lifecycle | No |
| Invite/remove members | Yes | No |
| Read management audit | Yes | No |

Collaborators with terminal execution are trusted with project contents and any credentials deliberately provided to that project. Audit trails do not establish that every filesystem write came from a specific human. Never claim an immutable record of all code edits from management audit events.

Use random hashed invitation tokens, single-use access exchanges, expiring sessions and no shared admin password as a substitute for user identity. Revoke invitations separately from memberships. Keep original ownership stable until transfer semantics are implemented.

## Release gate

Before any exposure beyond local development: verify TLS, host/origin routing, user registration policy, workspace isolation, quota enforcement, revocation and backup/recovery. These gates are requirements for expanding scope, not a requirement to pause ordinary local development.

The loopback control server now rejects unexpected HTTP and WebSocket `Host` values before account, callback, MCP or workspace routing. Control responses use `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. This closes a local host-routing gap; it does not make the current HTTP service safe to expose on the internet. A public deployment still needs a defined HTTPS origin, `Secure` session cookies, a trusted reverse-proxy boundary, registration policy, distributed quotas and stronger isolation for untrusted code execution.

For a private local team, set `COLLABORATION_REGISTRATION_EMAILS` to a comma-separated list before starting the server to restrict new accounts. Set it to an empty value to close sign-up after accounts are created. Existing accounts can still sign in. This is an operator-managed allowlist, not an invitation-only self-service registration flow.

`COLLABORATION_SECURE_COOKIES=1` marks sign-in and sign-out cookies `Secure` when a trusted HTTPS proxy terminates browser traffic. Do not use an insecure browser origin with that setting. The current loopback frontend and dynamic preview URLs are still local-only; setting this flag alone does not provide a usable remote deployment.

GitHub Actions now runs `npm audit --omit=dev --audit-level=high` after dependency installation. This is an advisory gate, not a substitute for reviewing container isolation, application authorization or malicious package behavior.

The [Node environment lifecycle](19-workspace-runtime-lifecycle.md) adds session-bound 15-minute leases, generation-specific stops and ownership-checked crash cleanup. It uses read-only source and no network; terminal/app access remains closed.

[Workspace commands](20-workspace-commands.md) use private local Docker IPC, verified exec IDs, generation-wide cancellation and session guards that survive history clearing. Container proxy defaults are explicitly blanked before project execution.

The [writable runtime text flow](41-runtime-file-sync.md) adds an opt-in 16-MiB working tmpfs while keeping the host source bind read-only. Owner-only stopped captures are validated and retained for three-way review; import requires an unchanged reviewed editor revision. No archive is extracted onto the host.

The [interactive terminal](44-interactive-terminal.md) restricts live PTY control to the starting owner session. Other sessions are read-only viewers. Input is bounded and receipt-deduplicated; 60-second, output and session limits trigger generation cleanup. Clipboard/navigation terminal features are disabled.
