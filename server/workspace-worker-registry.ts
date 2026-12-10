import { Pool } from 'pg';
import { AccessError } from './identity';
import { postgresUrl } from './postgres-store';

const roomPattern = /^[a-z0-9][a-z0-9-]{2,47}$/;
const workerPattern = /^[a-f0-9-]{36}$/;
export type WorkspaceWorker = { id: string; control: URL; preview?: URL };

function privateEndpoint(raw: string): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('Invalid workspace worker URL.'); }
  const host = url.hostname;
  const [first, second] = host.split('.').map(Number);
  const privateIPv4 = first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168) || (first === 100 && second >= 64 && second <= 127);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(host) && !privateIPv4 || !url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Worker URL must be a loopback or private-network HTTP origin with an explicit port.');
  return url;
}

export class WorkspaceWorkerRegistry {
  private readonly pool: Pool;
  constructor(url: string) { this.pool = new Pool({ ...postgresUrl(url), max: 4, connectionTimeoutMillis: 5000, statement_timeout: 5000 }); }
  async ready() {
    const schema = await this.pool.query<{ version: number }>('SELECT version FROM coderoom_schema');
    if (schema.rows[0]?.version !== 3) throw new Error('Workspace workers require PostgreSQL schema version 3. Start the primary first.');
  }
  async shutdown() { await this.pool.end(); }
  async heartbeat(id: string, nonce: string, control: string, preview?: string) {
    if (!workerPattern.test(id) || !workerPattern.test(nonce)) throw new Error('Invalid workspace worker ID.');
    privateEndpoint(control); if (preview) privateEndpoint(preview);
    const result = await this.pool.query(`INSERT INTO coderoom_workspace_workers(id,instance_nonce,control_url,preview_url,lease_until) VALUES($1,$2,$3,$4,now()+interval '15 seconds')
      ON CONFLICT(id) DO UPDATE SET instance_nonce=EXCLUDED.instance_nonce,control_url=EXCLUDED.control_url,preview_url=EXCLUDED.preview_url,lease_until=EXCLUDED.lease_until,updated_at=now()
      WHERE coderoom_workspace_workers.instance_nonce=EXCLUDED.instance_nonce OR coderoom_workspace_workers.lease_until < now()`, [id, nonce, control, preview ?? null]);
    if (!result.rowCount) throw new Error('Another live process owns this workspace worker ID.');
  }
  async allocate(room: string): Promise<WorkspaceWorker> {
    if (!roomPattern.test(room)) throw new AccessError('Invalid workspace.', 400);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(1884697105)');
      const existing = await client.query<{ id: string; control_url: string; preview_url: string | null; live: boolean }>(`SELECT workers.id,workers.control_url,workers.preview_url,workers.lease_until > now() AS live
        FROM coderoom_workspace_allocations AS allocation JOIN coderoom_workspace_workers AS workers ON workers.id=allocation.worker_id WHERE allocation.room=$1`, [room]);
      if (existing.rows[0]) {
        await client.query('COMMIT');
        if (!existing.rows[0].live) throw new AccessError('Workspace worker is offline. Restart its original worker before retrying.', 503);
        return this.view(existing.rows[0]);
      }
      const selected = await client.query<{ id: string; control_url: string; preview_url: string | null }>(`SELECT workers.id,workers.control_url,workers.preview_url FROM coderoom_workspace_workers AS workers
        LEFT JOIN coderoom_workspace_allocations AS allocation ON allocation.worker_id=workers.id
        WHERE workers.lease_until > now() GROUP BY workers.id ORDER BY count(allocation.room),workers.id LIMIT 1`);
      if (!selected.rows[0]) throw new AccessError('No workspace worker is available. Start a worker and retry.', 503);
      await client.query('INSERT INTO coderoom_workspace_allocations(room,worker_id) VALUES($1,$2)', [room, selected.rows[0].id]);
      await client.query('COMMIT');
      return this.view(selected.rows[0]);
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    finally { client.release(); }
  }
  async assigned(room: string): Promise<WorkspaceWorker | null> {
    if (!roomPattern.test(room)) return null;
    const result = await this.pool.query<{ id: string; control_url: string; preview_url: string | null; live: boolean }>(`SELECT workers.id,workers.control_url,workers.preview_url,workers.lease_until > now() AS live
      FROM coderoom_workspace_allocations AS allocation JOIN coderoom_workspace_workers AS workers ON workers.id=allocation.worker_id WHERE allocation.room=$1`, [room]);
    if (!result.rows[0]) return null;
    if (!result.rows[0].live) throw new AccessError('Workspace worker is offline. Restart its original worker before retrying.', 503);
    return this.view(result.rows[0]);
  }
  async workers(): Promise<WorkspaceWorker[]> {
    const rows = await this.pool.query<{ id: string; control_url: string; preview_url: string | null }>('SELECT id,control_url,preview_url FROM coderoom_workspace_workers WHERE lease_until > now()');
    return rows.rows.map(row => this.view(row));
  }
  private view(row: { id: string; control_url: string; preview_url: string | null }): WorkspaceWorker {
    return { id: row.id, control: privateEndpoint(row.control_url), ...(row.preview_url ? { preview: privateEndpoint(row.preview_url) } : {}) };
  }
}
