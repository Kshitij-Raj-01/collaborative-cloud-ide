import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { AccessError, type Identity } from './identity';
import { postgresUrl } from './postgres-store';
import { workspaceSources } from '../src/workspace/source';
import type { WorkspaceSnapshot } from '../src/workspace/snapshot';
import { runInput, runnableFile, type RunView, type RunSummary } from '../src/workspace/run';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
type Status = 'queued' | 'leased' | 'stopping' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out' | 'output_limit' | 'interrupted';
export type ClaimedRun = { id: string; room: string; requestedBy: string; sessionHash: string; fileId: string; requestId: string; snapshot: WorkspaceSnapshot; input: string; view: RunView };
type Row = { id: string; room: string; request_id: string; requested_by: string; session_hash: string; status: Status; view: RunView; payload: { snapshot: WorkspaceSnapshot; input: string } | null };

function quota(name: string, fallback: number, maximum: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > maximum) throw new Error(`${name} must be 1–${maximum}.`);
  return value;
}

export class RuntimeQueue {
  private readonly globalActive = quota('CODEROOM_GLOBAL_ACTIVE_RUNS', 8, 128);
  private readonly accountActive = quota('CODEROOM_ACCOUNT_ACTIVE_RUNS', 2, 16);
  private readonly accountQueued = quota('CODEROOM_ACCOUNT_QUEUED_RUNS', 4, 64);
  private constructor(private readonly pool: Pool) {}
  static async open(url: string) {
    const pool = new Pool({ ...postgresUrl(url), max: 4, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
    try {
      const version = await pool.query<{ version: number }>('SELECT version FROM coderoom_schema');
      if (version.rows.length !== 1 || version.rows[0].version !== 2) throw new Error('CodeRoom runtime queue needs PostgreSQL schema version 2. Start the primary to migrate it.');
      return new RuntimeQueue(pool);
    } catch (error) { await pool.end(); throw error; }
  }
  async shutdown() { await this.pool.end(); }

  async status(room: string): Promise<{ run: RunView | null; history: RunSummary[]; recovering: false; recoveryError: '' }> {
    const result = await this.pool.query<{ view: RunView }>('SELECT view FROM coderoom_runtime_jobs WHERE room=$1 ORDER BY created_at DESC, id DESC LIMIT 100', [room]);
    const views = result.rows.map(row => row.view);
    return { run: views[0] ?? null, history: views.map(({ stdout: _stdout, stderr: _stderr, error: _error, ...summary }) => summary), recovering: false, recoveryError: '' };
  }
  async result(room: string, id: string): Promise<RunView> {
    const result = await this.pool.query<{ view: RunView }>('SELECT view FROM coderoom_runtime_jobs WHERE room=$1 AND id=$2', [room, id]);
    if (!result.rows[0]) throw new AccessError('Run not found.', 404);
    return result.rows[0].view;
  }
  async start(room: string, fileId: unknown, requestId: unknown, snapshot: WorkspaceSnapshot, actor: Identity, authorize: () => void, input: unknown = ''): Promise<RunView> {
    authorize();
    if (typeof fileId !== 'string' || typeof requestId !== 'string' || !uuid.test(requestId)) throw new AccessError('Invalid run request.', 400);
    let stdin: string;
    try { stdin = runInput(input); } catch (error) { throw new AccessError((error as Error).message, 400); }
    let sources: ReturnType<typeof workspaceSources>;
    try { sources = workspaceSources(snapshot); } catch (error) { throw new AccessError(error instanceof Error ? error.message : 'Invalid source snapshot.', 400); }
    const entry = sources.find(source => source.id === fileId && source.kind === 'file');
    if (!entry || !runnableFile(entry.path)) throw new AccessError('Select a JavaScript, TypeScript or Python file.', 400);
    const snapshotBytes = Buffer.byteLength(JSON.stringify(snapshot));
    if (snapshotBytes > 8 * 1024 * 1024) throw new AccessError('Runtime snapshot is too large.', 413);
    const hash = createHash('sha256');
    for (const source of [...sources].sort((a, b) => a.path.localeCompare(b.path))) hash.update(JSON.stringify([source.path, source.kind, createHash('sha256').update(source.data).digest('hex')]));
    const id = randomUUID(), now = new Date().toISOString();
    const view: RunView = { id, room, fileId, path: entry.path, status: 'preparing', createdAt: now, finishedAt: null, exitCode: null, stdout: '', stderr: '', error: '', snapshotHash: hash.digest('hex') };
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(1884697103)');
      const prior = await client.query<{ view: RunView }>('SELECT view FROM coderoom_runtime_jobs WHERE room=$1 AND request_id=$2', [room, requestId]);
      if (prior.rows[0]) { await client.query('COMMIT'); return prior.rows[0].view; }
      const counts = await client.query<{ total: string; room_count: string }>("SELECT count(*) AS total, count(*) FILTER (WHERE room=$1) AS room_count FROM coderoom_runtime_jobs", [room]);
      if (Number(counts.rows[0].total) >= 10000 || Number(counts.rows[0].room_count) >= 100) throw new AccessError('Run history is full. Clear completed runs before starting more.', 429);
      const active = await client.query('SELECT 1 FROM coderoom_runtime_jobs WHERE room=$1 AND status IN (\'queued\', \'leased\', \'stopping\')', [room]);
      if (active.rows.length) throw new AccessError('A run is already active in this workspace.', 409);
      const accountPending = await client.query<{ count: string }>("SELECT count(*) FROM coderoom_runtime_jobs WHERE requested_by=$1 AND status='queued'", [actor.id]);
      if (Number(accountPending.rows[0].count) >= this.accountQueued) throw new AccessError('Too many queued runs for this account. Wait for one to finish.', 429);
      authorize();
      await client.query('INSERT INTO coderoom_runtime_jobs(id,room,request_id,requested_by,session_hash,status,view,payload) VALUES($1,$2,$3,$4,$5,\'queued\',$6::jsonb,$7::jsonb)', [id, room, requestId, actor.id, actor.sessionHash, JSON.stringify(view), JSON.stringify({ snapshot, input: stdin })]);
      await client.query('COMMIT');
      return view;
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  async cancel(room: string, id: unknown): Promise<RunView> {
    if (typeof id !== 'string' || !uuid.test(id)) throw new AccessError('Run not found.', 404);
    const result = await this.pool.query<{ view: RunView }>(`UPDATE coderoom_runtime_jobs SET
      status=CASE WHEN status='queued' THEN 'cancelled' WHEN status='leased' THEN 'stopping' ELSE status END,
      view=CASE WHEN status='queued' THEN view || jsonb_build_object('status','cancelled','finishedAt',$3::text)
                WHEN status='leased' THEN view || jsonb_build_object('status','stopping') ELSE view END,
      payload=CASE WHEN status='queued' THEN NULL ELSE payload END, updated_at=now()
      WHERE room=$1 AND id=$2 RETURNING view`, [room, id, new Date().toISOString()]);
    if (!result.rows[0]) throw new AccessError('Run not found.', 404);
    return result.rows[0].view;
  }
  async clear(room: string) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(1884697103)');
      const active = await client.query('SELECT 1 FROM coderoom_runtime_jobs WHERE room=$1 AND status IN (\'queued\', \'leased\', \'stopping\')', [room]);
      if (active.rows.length) throw new AccessError('Stop the run and confirm cleanup before clearing history.', 409);
      await client.query('DELETE FROM coderoom_runtime_jobs WHERE room=$1', [room]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  async revoke(filter: { sessionHash?: string; userId?: string; room?: string }) {
    await this.pool.query(`UPDATE coderoom_runtime_jobs SET
      status=CASE WHEN status='queued' THEN 'cancelled' ELSE 'stopping' END,
      view=view || jsonb_build_object('status',CASE WHEN status='queued' THEN 'cancelled' ELSE 'stopping' END,
        'finishedAt',CASE WHEN status='queued' THEN $4::text ELSE view->>'finishedAt' END),
      payload=CASE WHEN status='queued' THEN NULL ELSE payload END, updated_at=now()
      WHERE status IN ('queued','leased') AND ($1::text IS NULL OR session_hash=$1) AND ($2::text IS NULL OR requested_by::text=$2) AND ($3::text IS NULL OR room=$3)`, [filter.sessionHash ?? null, filter.userId ?? null, filter.room ?? null, new Date().toISOString()]);
  }
  checkAccess() { /* Worker checks current session and owner role on every lease heartbeat. */ }

  async claim(workerId: string): Promise<ClaimedRun | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Serialize claims across every worker so the global active count and
      // the selected row cannot race, even on different hosts.
      await client.query('SELECT pg_advisory_xact_lock(1884697104)');
      const expired = await client.query<{ id: string }>(`UPDATE coderoom_runtime_jobs SET status='interrupted',
        view=view || jsonb_build_object('status','interrupted','finishedAt',$1::text,'error','Worker lease expired; run the file again.'),
        payload=NULL, lease_owner=NULL, lease_until=NULL, updated_at=now()
        WHERE status IN ('leased','stopping') AND lease_until < now() RETURNING id`, [new Date().toISOString()]);
      if (expired.rows.length) console.warn(`Recovered ${expired.rows.length} expired runtime lease(s).`);
      const activeCount = await client.query<{ count: string }>("SELECT count(*) FROM coderoom_runtime_jobs WHERE status IN ('leased','stopping')");
      if (Number(activeCount.rows[0].count) >= this.globalActive) { await client.query('COMMIT'); return null; }
      const claim = await client.query<Row>(`UPDATE coderoom_runtime_jobs SET status='leased', lease_owner=$1,
        lease_until=now()+interval '15 seconds', attempts=attempts+1, updated_at=now()
        WHERE id=(SELECT queued.id FROM coderoom_runtime_jobs AS queued WHERE queued.status='queued'
          AND (SELECT count(*) FROM coderoom_runtime_jobs AS running WHERE running.requested_by=queued.requested_by
            AND running.status IN ('leased','stopping')) < $2
          ORDER BY queued.created_at, queued.id FOR UPDATE OF queued SKIP LOCKED LIMIT 1)
        RETURNING *`, [workerId, this.accountActive]);
      await client.query('COMMIT');
      const row = claim.rows[0];
      if (!row) return null;
      if (!row.payload) throw new Error('Claimed runtime job has no source payload.');
      return { id: row.id, room: row.room, requestedBy: row.requested_by, sessionHash: row.session_hash, fileId: row.view.fileId, requestId: row.request_id, snapshot: row.payload.snapshot, input: row.payload.input, view: row.view };
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  async heartbeat(id: string, workerId: string, view: RunView): Promise<'continue' | 'stop' | 'lost'> {
    const current = { ...view, id };
    const result = await this.pool.query<{ status: Status }>(`UPDATE coderoom_runtime_jobs SET lease_until=now()+interval '15 seconds',
      view=CASE WHEN status='leased' THEN $3::jsonb ELSE view END,updated_at=now()
      WHERE id=$1 AND lease_owner=$2 AND status IN ('leased','stopping') RETURNING status`, [id, workerId, JSON.stringify(current)]);
    return result.rows[0]?.status === 'leased' ? 'continue' : result.rows[0]?.status === 'stopping' ? 'stop' : 'lost';
  }
  async authorized(job: ClaimedRun): Promise<boolean> {
    const result = await this.pool.query<{ state: { users?: { id: string }[]; sessions?: { hash: string; userId: string; expiresAt: number }[]; workspaces?: Record<string, { ownerId: string }> } }>("SELECT state FROM coderoom_identity WHERE key='main'");
    const state = result.rows[0]?.state;
    return !!state?.users?.some(user => user.id === job.requestedBy) && !!state.sessions?.some(session => session.hash === job.sessionHash && session.userId === job.requestedBy && session.expiresAt > Date.now()) && state.workspaces?.[job.room]?.ownerId === job.requestedBy;
  }
  async finish(job: ClaimedRun, workerId: string, result: RunView): Promise<boolean> {
    const view = { ...result, id: job.id, room: job.room, fileId: job.fileId, snapshotHash: job.view.snapshotHash };
    const saved = await this.pool.query(`UPDATE coderoom_runtime_jobs SET
      status=CASE WHEN status='stopping' THEN 'cancelled' ELSE $3 END,
      view=CASE WHEN status='stopping' THEN $4::jsonb || jsonb_build_object('status','cancelled') ELSE $4::jsonb END,
      payload=NULL,lease_owner=NULL,lease_until=NULL,updated_at=now()
      WHERE id=$1 AND lease_owner=$2 AND status IN ('leased','stopping')`, [job.id, workerId, view.status, JSON.stringify(view)]);
    return (saved.rowCount ?? 0) === 1;
  }
}
