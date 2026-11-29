# Architecture: HLD, LLD and flows

Status: proposed. IDE topology is gated by M1; diagrams are logical responsibilities, not a claim that every box requires a separate service.

## High-level design

```mermaid
flowchart TB
  A[Owner browser] --> Portal[Project portal]
  B[Collaborator browser] --> Portal
  Portal --> API[Control API]
  API --> DB[(PostgreSQL metadata)]
  API --> Jobs[Lifecycle operations]
  Jobs --> Agent[Local orchestration agent]
  Agent --> Runtime[Project runtime]
  A --> Gateway[Authenticated IDE and preview gateway]
  B --> Gateway
  Gateway --> Sessions[Independent IDE sessions]
  Sessions <--> OCT[Collaboration service]
  Sessions <--> Runtime
  Runtime --> Files[(Persistent project files)]
  Runtime --> App[Node app and preview ports]
  Gateway --> App
```

Control plane and runtimes use separate networks. Only the local orchestration agent can access the Docker control interface. The public API must not expose arbitrary Docker operations.

## Critical topology decision

OCT documents host/guest live-sharing. It does not establish that many browser clients can safely share one IDE backend. Theia + OCT is the candidate, not a completed architecture.

M1 must determine whether host runtime plus separate guest IDE backends can provide reliable shared files, execution, previews, identity binding and revocation. Guest temporary state must not become a competing persistent filesystem authority. Do not mount one writable volume into several unrelated IDE backends and assume that implements collaboration.

If terminal sharing is unsupported, demonstrate owner execution and member preview first, explicitly document the limitation, and revise FR-07 with the owner before calling the milestone complete. If secure identity/revocation cannot be integrated, evaluate another foundation rather than retaining a misleading access-control facade.

## Low-level control plane

```mermaid
flowchart LR
  Routes[HTTP routes] --> Auth[Session middleware]
  Auth --> Policy[Project policy service]
  Policy --> Projects[Project service]
  Policy --> Invitations[Invitation service]
  Policy --> Workspace[Workspace service]
  Workspace --> Ops[Operation repository]
  Ops --> Reconcile[Lifecycle reconciler]
  Reconcile --> Adapter[Runtime adapter]
  Adapter --> Agent[Restricted orchestration agent]
  Policy --> Grants[Access grant service]
  Grants --> Gateway[Gateway authorization]
  Projects --> DB[(Prisma / PostgreSQL)]
  Invitations --> DB
  Ops --> DB
  Grants --> DB
  Policy --> Audit[Audit service]
  Audit --> DB
```

| Module | Contract |
| --- | --- |
| SessionService | Validate and revoke sessions; hash opaque refresh/session tokens. |
| ProjectPolicy | Check current membership for every protected operation. |
| ProjectService | Transactionally create project and owner membership. |
| InvitationService | Hash tokens; redeem atomically; bound expiry and uses. |
| WorkspaceService | Request desired state; serialize conflicting lifecycle transitions. |
| RuntimeAdapter | Inspect/start/stop labelled project environments with allowlisted templates. |
| Reconciler | Compare desired and observed state after startup/crash; resume operations safely. |
| AccessGrantService | Issue short-lived, audience-bound access grants; bind to session and project. |
| Gateway | Authorize HTTP and WebSocket routes; close connections when access is revoked. |

## Workspace state machine

```mermaid
stateDiagram-v2
  [*] --> STOPPED
  STOPPED --> STARTING: start request
  STARTING --> RUNNING: health check passes
  STARTING --> FAILED: timeout or runtime failure
  RUNNING --> STOPPING: stop request
  RUNNING --> FAILED: unhealthy or lost runtime
  STOPPING --> STOPPED: process exit confirmed
  STOPPING --> FAILED: stop failure
  FAILED --> STARTING: reconcile then retry
  FAILED --> STOPPING: cleanup
```

State stored in PostgreSQL is not proof a runtime exists. Reconcile against Docker labels/runtime IDs. Use unique active operation constraints and idempotency keys; retrying a request must not create duplicate workspaces. Polling operation status is sufficient for alpha; no message broker required initially.

## Open workspace sequence

```mermaid
sequenceDiagram
  actor U as Member
  participant P as Portal
  participant A as API
  participant D as Database
  participant R as Reconciler
  participant W as Runtime
  participant G as Gateway
  U->>P: Open project
  P->>A: POST start with idempotency key
  A->>D: Verify membership and persist operation
  A-->>P: 202 operation ID
  R->>D: Claim operation
  R->>W: Inspect or start labelled runtime
  W-->>R: Health and route details
  R->>D: Record observed state
  P->>A: Read operation status
  A-->>P: Ready
  P->>A: Request IDE access grant
  A->>D: Recheck session and membership
  A-->>P: One-time access exchange
  P->>G: Exchange for workspace session
  G->>W: Route authorized IDE connection
```

Do not place long-lived session or invitation secrets in query strings. Exact IDE cookie/origin handling is part of M1, including WebSocket Origin checks and route-specific session scoping.

## Collaboration flow and save contract

```mermaid
flowchart TD
  Join[Member opens project] --> Check{Current membership valid?}
  Check -->|No| Deny[Reject]
  Check -->|Yes| Connect[Create authorized independent IDE session]
  Connect --> Share[Join collaboration session]
  Share --> Edit[Edit shared files]
  Edit --> Merge[Integration synchronizes editor state]
  Merge --> Saved[Save to authoritative project filesystem]
  Saved --> Preview[Run app and inspect protected preview]
  Edit --> Drop[Connection lost]
  Drop --> Reauth[Reauthorize and resynchronize]
  Reauth --> Share
```

Distinguish editor synchronization, filesystem save and backup. Do not label synchronized content durable without filesystem confirmation. Active host/guest buffer ownership, external writes, save conflicts, rename/delete, formatter and Git checkout behavior need recorded M1 results.

## Preview routing

Each preview uses a separate origin from control UI and IDE sessions. This prevents executed project JavaScript from inheriting platform session authority. Proxy only runtime routes registered by the agent and allowlisted ports (initially 3000 and 5173); never accept an arbitrary target URL. Include WebSocket upgrades for HMR. Preview HTML/assets and WebSocket traffic all require access checks.

## Sources checked 2026-11-28

- [Theia composition guide](https://theia-ide.org/docs/composing_applications/): modular IDE foundation and extension composition.
- [OCT repository](https://github.com/eclipse-oct/open-collaboration-tools): host/guest sharing and in-memory collaboration service. Single collaboration instance initially; restart/rejoin requires testing.
