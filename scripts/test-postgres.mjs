import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Pool } from 'pg';
import * as Y from 'yjs';
import { MAIN_FILE } from '../src/workspace/files.ts';
import { WorkspaceStorage } from '../server/storage.ts';
import { WorkspaceStore } from '../server/workspaces.ts';
import { IdentityStore } from '../server/identity.ts';
import { PostgresStore } from '../server/postgres-store.ts';

const root = resolve('.');
mkdirSync(join(root, 'work'), { recursive: true });
const directory = mkdtempSync(join(root, 'work', 'postgres-'));
const docker = process.platform === 'win32' ? 'docker.exe' : 'docker';
const container = `coderoom-postgres-${randomUUID()}`;
const password = 'coderoom-test-password';
let child;
const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));
const port = () => new Promise(resolvePort => { const server = createServer(); server.listen(0, '127.0.0.1', () => { const value = server.address().port; server.close(() => resolvePort(value)); }); });
async function waitDatabase(url) {
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 1000 });
    try { await pool.query('SELECT 1'); await pool.end(); return; }
    catch { await pool.end(); await delay(250); }
  }
  throw new Error('PostgreSQL did not become ready.');
}
async function fixture(path, sqlite) {
  const storage = new WorkspaceStorage(path, false, sqlite);
  const workspaces = new WorkspaceStore(storage);
  const room = workspaces.import({ entries: [{ ...MAIN_FILE }], contents: { main: 'const original = 1;' } });
  const identities = new IdentityStore(join(path, '_identity.json'), [room], sqlite ? storage : undefined);
  await identities.register('owner@example.test', 'secure-test-password');
  storage.close();
  return room;
}
try {
  execFileSync(docker, ['run', '-d', '--rm', '--name', container, '-e', `POSTGRES_PASSWORD=${password}`, '-e', 'POSTGRES_DB=coderoom', '-p', '127.0.0.1::5432', 'postgres:17-alpine'], { encoding: 'utf8', windowsHide: true });
  const published = execFileSync(docker, ['port', container, '5432/tcp'], { encoding: 'utf8', windowsHide: true }).trim();
  const databasePort = Number(published.match(/:(\d+)$/)?.[1]);
  if (!databasePort) throw new Error('PostgreSQL port not assigned.');
  const url = `postgresql://postgres:${password}@127.0.0.1:${databasePort}/coderoom`;
  await waitDatabase(url);
  const v2Database = new Pool({ connectionString: url });
  try { await v2Database.query('CREATE DATABASE coderoom_v2'); } finally { await v2Database.end(); }
  const v2Url = `postgresql://postgres:${password}@127.0.0.1:${databasePort}/coderoom_v2`;
  const v2Pool = new Pool({ connectionString: v2Url });
  try {
    await v2Pool.query("CREATE TABLE coderoom_schema(version integer PRIMARY KEY); INSERT INTO coderoom_schema(version) VALUES (2)");
    const empty = join(directory, 'empty-v2'); mkdirSync(empty);
    const v3 = await PostgresStore.open(empty, v2Url); await v3.shutdown();
    if ((await v2Pool.query('SELECT version FROM coderoom_schema')).rows[0]?.version !== 3) throw new Error('Schema v2 did not upgrade to v3.');
    if (!(await v2Pool.query("SELECT to_regclass('coderoom_workspace_allocations') AS name")).rows[0]?.name) throw new Error('Worker allocation table missing after v2 migration.');
  } finally { await v2Pool.end(); }
  const legacySchema = new Pool({ connectionString: url });
  try {
    await legacySchema.query("CREATE TABLE coderoom_schema(version integer PRIMARY KEY); INSERT INTO coderoom_schema(version) VALUES (1); CREATE TABLE coderoom_workspaces(room text PRIMARY KEY, record jsonb NOT NULL); CREATE TABLE coderoom_identity(key text PRIMARY KEY, state jsonb NOT NULL)");
  } finally { await legacySchema.end(); }
  const jsonSource = join(directory, 'json');
  const room = await fixture(jsonSource, false);
  await PostgresStore.open(jsonSource, url).then(store => store.shutdown()).then(() => { throw new Error('An empty PostgreSQL database ignored existing local data.'); }, error => {
    if (!String(error).includes('db:migrate')) throw error;
  });
  const migration = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/migrate-postgres.mjs', jsonSource], { cwd: root, env: { ...process.env, COLLABORATION_DATABASE_URL: url }, encoding: 'utf8', windowsHide: true });
  if (!migration.includes('Migrated 1 workspaces and the account state')) throw new Error('JSON migration command missed data.');
  const upgraded = new Pool({ connectionString: url });
  try { if ((await upgraded.query('SELECT version FROM coderoom_schema')).rows[0]?.version !== 3) throw new Error('PostgreSQL schema v1 was not upgraded for the durable runtime queue and workspace workers.'); }
  finally { await upgraded.end(); }
  await PostgresStore.migrate(jsonSource, url).then(() => { throw new Error('Migration overwrote populated database.'); }, error => {
    if (!String(error).includes('not empty')) throw error;
  });
  let store = await PostgresStore.open(jsonSource, url);
  await PostgresStore.open(jsonSource, url).then(second => second.shutdown().then(() => { throw new Error('Two primaries acquired the same PostgreSQL database.'); }), error => {
    if (!String(error).includes('already owns')) throw error;
  });
  let workspace = new WorkspaceStore(store);
  if (workspace.exportSnapshot(room).contents.main !== 'const original = 1;') throw new Error('Migrated source was lost.');
  const edited = new Y.Doc();
  edited.getText('code').insert(0, 'const persisted = 2;');
  workspace.saveDocument(room, Y.encodeStateAsUpdate(edited)); edited.destroy();
  await store.flush();
  await store.shutdown();
  store = await PostgresStore.open(jsonSource, url);
  workspace = new WorkspaceStore(store);
  if (!workspace.exportSnapshot(room).contents.main.includes('const persisted = 2;')) throw new Error('Yjs document was not durable in PostgreSQL.');
  const portValue = await port(), webPort = await port();
  await store.shutdown();
  child = spawn(process.execPath, ['--import', 'tsx', 'server/collaboration.ts'], { cwd: root, env: { ...process.env, COLLABORATION_DATABASE: 'postgres', COLLABORATION_DATABASE_URL: url, WORKSPACE_DATA_DIR: jsonSource, COLLABORATION_PORT: String(portValue), COLLABORATION_WEB_PORT: String(webPort) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk.toString()).slice(-6000); });
  const base = `http://127.0.0.1:${portValue}`, origin = `http://127.0.0.1:${webPort}`;
  let ready = false;
  for (let index = 0; index < 100; index++) {
    if (child.exitCode !== null) throw new Error(`PostgreSQL server exited: ${log}`);
    try { const response = await fetch(`${base}/api/auth/me`, { headers: { Origin: origin } }); if (response.status === 200) { ready = true; break; } } catch { /* Pending startup. */ }
    await delay(100);
  }
  if (!ready) throw new Error(`PostgreSQL server did not start: ${log}`);
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'owner@example.test', password: 'secure-test-password' }) });
  if (login.status !== 200) throw new Error(`Login failed: ${login.status} ${await login.text()} ${log}`);
  const cookie = login.headers.get('set-cookie')?.split(';')[0]; if (!cookie) throw new Error('Login cookie missing.');
  const rename = await fetch(`${base}/api/workspaces/${room}/name`, { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ version: 0, name: 'PostgreSQL project' }) });
  if (rename.status !== 200) throw new Error(`Workspace mutation failed: ${rename.status} ${await rename.text()} ${log}`);
  const observer = new Pool({ connectionString: url });
  try {
    const savedRoom = await observer.query('SELECT record FROM coderoom_workspaces WHERE room = $1', [room]);
    if (savedRoom.rows[0]?.record?.metadata?.name !== 'PostgreSQL project') throw new Error('HTTP mutation was acknowledged before PostgreSQL committed.');
    const savedIdentity = await observer.query("SELECT state FROM coderoom_identity WHERE key = 'main'");
    if (!savedIdentity.rows[0]?.state?.sessions?.length) throw new Error('Login session was not persisted in PostgreSQL.');
  } finally { await observer.end(); }
  child.kill(); child = undefined;
  const admin = new Pool({ connectionString: url });
  try { await admin.query('CREATE DATABASE coderoom_sqlite'); } finally { await admin.end(); }
  const sqliteSource = join(directory, 'sqlite');
  const sqliteRoom = await fixture(sqliteSource, true);
  const sqliteUrl = `postgresql://postgres:${password}@127.0.0.1:${databasePort}/coderoom_sqlite`;
  await PostgresStore.migrate(sqliteSource, sqliteUrl);
  store = await PostgresStore.open(sqliteSource, sqliteUrl);
  workspace = new WorkspaceStore(store);
  if (workspace.exportSnapshot(sqliteRoom).contents.main !== 'const original = 1;' || !store.readIdentity()) throw new Error('SQLite migration missed data.');
  await store.shutdown();
  console.log('PostgreSQL v1/v2 schema upgrades, JSON and SQLite migrations, live login, durable mutation and reload passed.');
} finally {
  child?.kill();
  try { execFileSync(docker, ['stop', container], { encoding: 'utf8', windowsHide: true, timeout: 10000 }); } catch { /* Already stopped. */ }
  console.log(`PostgreSQL test data: ${directory}`);
}
