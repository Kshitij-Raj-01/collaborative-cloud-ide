import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Pool, type PoolClient } from 'pg';
import * as Y from 'yjs';
import { WorkspaceStorage, type WorkspaceRecord } from './storage';

const roomFile = /^[a-z0-9][a-z0-9-]{2,47}\.json$/;
const roomName = /^[a-z0-9][a-z0-9-]{2,47}$/;
const schema = `
  CREATE TABLE IF NOT EXISTS coderoom_schema (version integer PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS coderoom_workspaces (room text PRIMARY KEY, record jsonb NOT NULL);
  CREATE TABLE IF NOT EXISTS coderoom_identity (key text PRIMARY KEY, state jsonb NOT NULL);
  CREATE TABLE IF NOT EXISTS coderoom_runtime_jobs (
    id uuid PRIMARY KEY, room text NOT NULL, request_id uuid NOT NULL,
    requested_by uuid NOT NULL, session_hash text NOT NULL,
    status text NOT NULL, view jsonb NOT NULL, payload jsonb,
    lease_owner uuid, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(room, request_id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS coderoom_one_active_run_per_room
    ON coderoom_runtime_jobs(room) WHERE status IN ('queued', 'leased', 'stopping');
  CREATE TABLE IF NOT EXISTS coderoom_workspace_workers (
    id uuid PRIMARY KEY, instance_nonce uuid NOT NULL, control_url text NOT NULL, preview_url text,
    lease_until timestamptz NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS coderoom_workspace_allocations (
    room text PRIMARY KEY, worker_id uuid NOT NULL REFERENCES coderoom_workspace_workers(id),
    created_at timestamptz NOT NULL DEFAULT now()
  );
`;

export function postgresUrl(value: string | undefined): { connectionString: string; ssl: false | { rejectUnauthorized: true } } {
  if (!value) throw new Error('COLLABORATION_DATABASE_URL is required for PostgreSQL mode.');
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error('Invalid COLLABORATION_DATABASE_URL.'); }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname || !parsed.pathname || parsed.pathname === '/' || parsed.hash || parsed.search) throw new Error('Invalid COLLABORATION_DATABASE_URL.');
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  return { connectionString: value, ssl: local ? false : { rejectUnauthorized: true } };
}

function validRecord(room: string, value: unknown): WorkspaceRecord {
  if (!roomName.test(room) || !value || typeof value !== 'object' || !('tree' in value) || !('documents' in value)) throw new Error('Invalid workspace during PostgreSQL migration.');
  const record = value as WorkspaceRecord;
  if (!record.tree || !Number.isInteger(record.tree.version) || !Array.isArray(record.tree.entries) || !record.documents || typeof record.documents !== 'object') throw new Error('Invalid workspace during PostgreSQL migration.');
  return record;
}
function validIdentity(value: unknown): string {
  const state = typeof value === 'string' ? JSON.parse(value) : value;
  if (!state || state.version !== 1 || !Array.isArray(state.users) || !Array.isArray(state.sessions) || !state.workspaces || typeof state.workspaces !== 'object') throw new Error('Invalid identity during PostgreSQL migration.');
  return JSON.stringify(state);
}

export class PostgresStore extends WorkspaceStorage {
  private readonly records = new Map<string, WorkspaceRecord>();
  private identityState: string | undefined;
  private pending: Promise<void> = Promise.resolve();
  private failed: Error | undefined;
  private ownerClient: PoolClient | undefined;
  private closing = false;
  private constructor(directory: string, private readonly pool: Pool) { super(directory, true, false); }

  static async open(directory: string, url: string): Promise<PostgresStore> {
    const pool = new Pool({ ...postgresUrl(url), max: 4, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
    const store = new PostgresStore(directory, pool);
    try {
      const owner = await pool.connect();
      const lock = await owner.query<{ locked: boolean }>('SELECT pg_try_advisory_lock(1884697102) AS locked');
      if (!lock.rows[0]?.locked) { owner.release(); throw new Error('Another CodeRoom primary already owns this PostgreSQL database.'); }
      store.ownerClient = owner;
      owner.on('error', error => { store.failed = error; });
      owner.on('end', () => { if (!store.closing) store.failed = new Error('PostgreSQL primary lock connection ended.'); });
      await store.initialize();
      return store;
    } catch (error) {
      // A failed startup must not retain the single-primary lock.
      store.ownerClient?.release();
      await pool.end(); throw error;
    }
  }

  private async initialize() {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(1884697101)');
      await client.query(schema);
      const versions = await client.query<{ version: number }>('SELECT version FROM coderoom_schema');
      if (versions.rows.length === 0) await client.query('INSERT INTO coderoom_schema(version) VALUES (3)');
      else if (versions.rows.length === 1 && [1, 2].includes(versions.rows[0].version)) await client.query('UPDATE coderoom_schema SET version = 3');
      else if (versions.rows.length !== 1 || versions.rows[0].version !== 3) throw new Error('Unsupported CodeRoom PostgreSQL schema version.');
      const rows = await client.query<{ room: string; record: WorkspaceRecord }>('SELECT room, record FROM coderoom_workspaces');
      const identity = await client.query<{ state: object }>("SELECT state FROM coderoom_identity WHERE key = 'main'");
      if (!rows.rows.length && !identity.rows.length && localSourceExists(this.directory)) throw new Error('Local CodeRoom data exists. Stop the server and run npm run db:migrate before enabling PostgreSQL.');
      for (const row of rows.rows) this.records.set(row.room, validRecord(row.room, row.record));
      if (identity.rows[0]) this.identityState = validIdentity(identity.rows[0].state);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  private queue(action: () => Promise<unknown>) {
    this.health();
    this.pending = this.pending.then(async () => { await action(); }).catch(error => {
      this.failed = error instanceof Error ? error : new Error('PostgreSQL write failed.');
      throw this.failed;
    });
    // The request/WS acknowledgement awaits flush; this handler only avoids
    // a premature unhandled-rejection report while the queue is pending.
    void this.pending.catch(() => {});
  }
  health() { if (this.failed) throw new Error('PostgreSQL storage or primary lock failed. Restart after checking the database.'); }
  async flush() { this.health(); await this.pending; this.health(); }
  override rooms(): string[] { this.health(); return [...this.records.keys()].sort(); }
  override read(room: string): WorkspaceRecord {
    this.health();
    if (!roomName.test(room)) throw new Error('Invalid room name.');
    const record = this.records.get(room);
    if (!record) throw Object.assign(new Error(`Workspace ${room} not found.`), { code: 'ENOENT' });
    return structuredClone(record);
  }
  override write(room: string, record: WorkspaceRecord): WorkspaceRecord {
    this.health();
    const prior = this.records.get(room);
    const documents = { ...prior?.documents, ...record.documents };
    for (const [id, incoming] of Object.entries(record.documents)) if (prior?.documents[id]) documents[id] = Buffer.from(Y.mergeUpdates([Buffer.from(prior.documents[id], 'base64'), Buffer.from(incoming, 'base64')])).toString('base64');
    const merged = validRecord(room, { ...record, documents });
    this.records.set(room, structuredClone(merged));
    this.queue(() => this.pool.query('INSERT INTO coderoom_workspaces(room, record) VALUES($1, $2::jsonb) ON CONFLICT(room) DO UPDATE SET record = EXCLUDED.record', [room, JSON.stringify(merged)]));
    return merged;
  }
  override writeDocument(room: string, fileId: string, state: Uint8Array): WorkspaceRecord {
    const prior = this.read(room);
    if (!prior.tree.entries.some(entry => entry.id === fileId && entry.kind === 'file' && !entry.deleted)) throw new Error('Document was deleted before it could be saved.');
    const older = prior.documents[fileId];
    const merged = older ? Y.mergeUpdates([Buffer.from(older, 'base64'), state]) : state;
    return this.write(room, { ...prior, documents: { ...prior.documents, [fileId]: Buffer.from(merged).toString('base64') }, metadata: prior.metadata ? { ...prior.metadata, updatedAt: new Date().toISOString() } : undefined });
  }
  override readIdentity() { this.health(); return this.identityState; }
  override writeIdentity(state: string) {
    this.health();
    this.identityState = validIdentity(state);
    this.queue(() => this.pool.query("INSERT INTO coderoom_identity(key, state) VALUES('main', $1::jsonb) ON CONFLICT(key) DO UPDATE SET state = EXCLUDED.state", [state]));
  }
  async shutdown() {
    this.closing = true;
    try { await this.flush(); }
    finally {
      if (this.ownerClient) {
        try { await this.ownerClient.query('SELECT pg_advisory_unlock(1884697102)'); }
        finally { this.ownerClient.release(); this.ownerClient = undefined; }
      }
      await this.pool.end();
    }
  }

  static async migrate(directory: string, url: string): Promise<{ workspaces: number; accounts: boolean }> {
    const source = resolve(directory);
    if (readdirSync(source).some(name => name.startsWith('_active-') && name.endsWith('.lock'))) throw new Error('Stop all CodeRoom servers before PostgreSQL migration.');
    const { records, identity } = readLocalSource(source);
    const pool = new Pool({ ...postgresUrl(url), max: 1, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
    let client: PoolClient | undefined;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const owner = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_xact_lock(1884697102) AS locked');
      if (!owner.rows[0]?.locked) throw new Error('Stop the active CodeRoom primary before migrating PostgreSQL.');
      await client.query('SELECT pg_advisory_xact_lock(1884697101)');
      await client.query(schema);
      const versions = await client.query<{ version: number }>('SELECT version FROM coderoom_schema');
      if (versions.rows.length === 0) await client.query('INSERT INTO coderoom_schema(version) VALUES (3)');
      else if (versions.rows.length === 1 && [1, 2].includes(versions.rows[0].version)) await client.query('UPDATE coderoom_schema SET version = 3');
      else if (versions.rows.length !== 1 || versions.rows[0].version !== 3) throw new Error('Unsupported CodeRoom PostgreSQL schema version.');
      const occupied = await client.query("SELECT (SELECT count(*) FROM coderoom_workspaces) + (SELECT count(*) FROM coderoom_identity) + (SELECT count(*) FROM coderoom_runtime_jobs) + (SELECT count(*) FROM coderoom_workspace_workers) + (SELECT count(*) FROM coderoom_workspace_allocations) AS count");
      if (Number(occupied.rows[0].count) !== 0) throw new Error('PostgreSQL target is not empty. Migration will not overwrite existing data.');
      for (const [room, record] of records) await client.query('INSERT INTO coderoom_workspaces(room, record) VALUES($1, $2::jsonb)', [room, JSON.stringify(record)]);
      if (identity) await client.query("INSERT INTO coderoom_identity(key, state) VALUES('main', $1::jsonb)", [identity]);
      await client.query('COMMIT');
      return { workspaces: records.size, accounts: !!identity };
    } catch (error) { if (client) await client.query('ROLLBACK'); throw error; }
    finally { client?.release(); await pool.end(); }
  }
}

function localSourceExists(directory: string): boolean {
  return existsSync(join(directory, '_coderoom.sqlite')) || existsSync(join(directory, '_identity.json')) || readdirSync(directory).some(name => roomFile.test(name));
}
function readLocalSource(directory: string): { records: Map<string, WorkspaceRecord>; identity?: string } {
  const records = new Map<string, WorkspaceRecord>();
  const sqlitePath = join(directory, '_coderoom.sqlite');
  let identity: string | undefined;
  if (existsSync(sqlitePath)) {
    const database = new DatabaseSync(sqlitePath, { readOnly: true });
    try {
      const version = (database.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
      if (version !== 1) throw new Error('Unsupported source SQLite version.');
      for (const row of database.prepare('SELECT room, record FROM workspaces').all() as { room: string; record: string }[]) records.set(row.room, validRecord(row.room, JSON.parse(row.record)));
      const row = database.prepare("SELECT state FROM identity WHERE key = 'main'").get() as { state: string } | undefined;
      if (row) identity = validIdentity(row.state);
    } finally { database.close(); }
  } else {
    for (const name of readdirSync(directory).filter(value => roomFile.test(value))) records.set(name.slice(0, -5), validRecord(name.slice(0, -5), JSON.parse(readFileSync(join(directory, name), 'utf8'))));
    const path = join(directory, '_identity.json');
    if (existsSync(path)) identity = validIdentity(readFileSync(path, 'utf8'));
  }
  return { records, identity };
}
