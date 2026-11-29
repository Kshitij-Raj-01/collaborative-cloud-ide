# Data model and API contract

Proposed PostgreSQL schema; migrations follow M1 findings. UUID IDs, UTC timestamps, explicit foreign keys. Project files are on persistent runtime storage, not in metadata rows.

## Tables

| Table | Fields | Constraints and purpose |
| --- | --- | --- |
| users | id, email, display_name, password_hash, created_at | Unique normalized email; no real demo credentials in Git. |
| sessions | id, user_id, token_hash, expires_at, revoked_at, created_at | Unique token hash; user FK; indexed expiry. |
| projects | id, name, template_key, created_by, created_at, updated_at | Template is server allowlisted; creator attribution. |
| memberships | project_id, user_id, role, created_at | Composite PK; roles OWNER/COLLABORATOR; one owner, no transfer initially. |
| invitations | id, project_id, created_by, token_hash, role, expires_at, revoked_at, max_uses, use_count | Unique hash; collaborator role only; atomic redemption. |
| workspaces | id, project_id, desired_state, observed_state, runtime_ref, volume_ref, generation, last_error_code, updated_at | Unique project_id in alpha; runtime/volume refs are internal identifiers. |
| workspace_operations | id, workspace_id, requested_by, kind, status, idempotency_key, lease_expires_at, created_at, completed_at | Unique workspace/key; single active operation per workspace via partial unique index. |
| access_grants | id, session_id, project_id, audience, token_hash, expires_at, consumed_at, revoked_at | Short lived; exchange once; identity bound; active downstream sessions remain revocable. |
| audit_events | id, project_id, actor_id, action, target_type, target_id, correlation_id, created_at | Append through service; omit source content and secrets. |

Use membership role as the ownership authority; created_by is attribution, not an independent access rule. A partial unique index limits one owner per project; services preserve at least one owner by omitting transfer/removal. Add membership index on user_id for dashboard queries. Foreign-key deletion policies are explicit in migrations; destructive project deletion is deferred.

No per-keystroke database table. No persistent cursor table. Collaboration-server state and workspace files have different recovery lifecycles.

## Entity diagram

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : has
  USERS ||--o{ MEMBERSHIPS : participates
  PROJECTS ||--|{ MEMBERSHIPS : grants
  PROJECTS ||--o{ INVITATIONS : has
  PROJECTS ||--o| WORKSPACES : owns
  WORKSPACES ||--o{ WORKSPACE_OPERATIONS : transitions
  SESSIONS ||--o{ ACCESS_GRANTS : authorizes
  PROJECTS ||--o{ ACCESS_GRANTS : scopes
  PROJECTS ||--o{ AUDIT_EVENTS : records
```

## REST endpoints

Prefix `/api/v1`. JSON errors: `{ error: { code, message, correlationId } }`. Never return raw stack traces, internal routes or credentials. Cookie-authenticated mutations require CSRF protection and Origin validation.

| Method | Route | Access / result |
| --- | --- | --- |
| POST | /auth/register | Local controlled registration; policy pending. |
| POST | /auth/login | Rate limited; establish secure session. |
| POST | /auth/logout | Revoke session and active derived connections. |
| GET | /auth/me | Current identity. |
| GET/POST | /projects | List own projects / create project. |
| GET/PATCH | /projects/:id | Member reads / owner changes name. |
| GET | /projects/:id/members | Current members. |
| DELETE | /projects/:id/members/:userId | Owner removes collaborator; cannot remove owner. |
| POST | /projects/:id/invitations | Owner creates scoped expiring token. |
| DELETE | /projects/:id/invitations/:inviteId | Owner revokes future redemption. |
| POST | /invitations/redeem | Authenticated; token in body; atomic membership and use count. |
| GET | /projects/:id/workspace | Member sees state, no internal runtime secrets. |
| POST | /projects/:id/workspace/start | Owner; 202 operation; Idempotency-Key required. |
| POST | /projects/:id/workspace/stop | Owner; 202 operation; Idempotency-Key required. |
| GET | /projects/:id/operations/:operationId | Member; operation belongs to this project. |
| POST | /projects/:id/access-grants | Member; requested IDE/preview audience checked server-side. |
| GET | /projects/:id/audit | Owner only. |

Use 401 for missing/invalid session, 404 for inaccessible project resources, 409 for incompatible lifecycle transitions, 422 for validation and 429 for rate limits. Existing members redeeming another invite are not silently elevated. Read/list routes paginate where appropriate.

## Runtime adapter contract

```ts
interface RuntimeAdapter {
  inspect(workspaceId: string): Promise<ObservedRuntime>;
  start(input: {
    workspaceId: string;
    generation: number;
    templateKey: 'node-react';
  }): Promise<ObservedRuntime>;
  stop(workspaceId: string): Promise<void>;
}
```

ObservedRuntime exposes a normalized state and opaque route references internally. Agent selects image, mounts, ports and limits from configuration, not user-supplied shell commands. Interface types become concrete during the runtime milestone.
