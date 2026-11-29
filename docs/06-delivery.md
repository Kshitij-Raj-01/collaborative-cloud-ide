# Delivery and verification plan

No fixed submission date is currently known. Work in milestone order; re-estimate after the integration spike. Store feature status in [backlog.json](../planning/backlog.json).

| Milestone | Outcome | Exit evidence |
| --- | --- | --- |
| M0 | Requirements, design and Git baseline | Documents checked; first commit pushed; open decisions recorded. |
| M1 | IDE/collaboration feasibility | Two distinct browsers edit/run/preview a real sample; capabilities and limitations recorded. |
| M2 | Identity and projects | Sessions, memberships, invitations, negative authorization tests. |
| M3 | Workspace lifecycle | Idempotent start/stop, health checks, files survive restart, crash reconciliation. |
| M4 | Integrated IDE access | Identity-bound collaboration, protected previews, member revocation end to end. |
| M5 | Product polish and report | Usable states, reproducible setup, measured targets, walkthrough and attribution. |

## M1 experiment checklist

- Verify Docker availability and available RAM/CPU before selecting limits.
- Pin compatible IDE and collaboration versions and retain third-party notices.
- Establish independent host and guest IDE sessions; record the actual filesystem and buffer ownership model.
- Edit same file concurrently and separate files; inspect convergence and cursor behavior.
- Run supported terminal commands, stop a process, test reconnect and guest capabilities.
- Test application preview including assets and HMR through the planned gateway.
- Trigger formatter/external write, rename, deletion and Git checkout while a buffer is open.
- Restart IDE/collaboration runtime; distinguish saved files from unsaved collaborative buffers.
- Prove platform identity maps to collaborator identity and removal closes existing access.
- Record results in a new experiment report. Do not mark unexecuted checks as passed.

## Acceptance scenario map

| Scenario | Requirements |
| --- | --- |
| Owner creates and reopens project | FR-01, FR-02, FR-03, FR-09 |
| Two accounts edit a project | FR-04, FR-05, FR-06 |
| Run and preview sample app | FR-07, FR-08 |
| Invite expires / member is removed | FR-01, FR-10, FR-14 |
| Formatter or Git changes open files | FR-11, FR-12 |
| Workspace restart / export | FR-09, FR-13 |

## Validation layers

- Unit: policy rules, token expiry, lifecycle transition logic where meaningful.
- Integration: real PostgreSQL constraints, invitation races, operation idempotency, runtime adapter contract.
- End to end: separate browser sessions/accounts; same-file collaboration, removal, preview access and reconnect.
- System: Docker restart, process termination, disk persistence, resource limits and negative network access.

Do not add tests merely reproducing low-impact presentation implementation. Test security boundaries, lifecycle races and data-loss risks directly. CI should only advertise checks that exist. The initial CI checks documentation/planning; runtime CI is added with implementation.

## Original contribution

Workspace orchestration, identity/access integration, product flows, recovery behavior and verification are our contribution. IDE/editor engines and collaboration libraries are attributed dependencies. College originality expectations remain an open discovery question.
