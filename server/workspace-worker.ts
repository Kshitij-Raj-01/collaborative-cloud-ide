import { createServer } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Pool } from 'pg';
import { AccessError, IdentityStore } from './identity';
import { postgresUrl } from './postgres-store';
import { WorkspaceStorage, type WorkspaceRecord } from './storage';
import { WorkspaceStore } from './workspaces';
import { EnvironmentManager } from './environments';
import { CommandManager } from './commands';
import { AppManager } from './app-manager';
import { environmentRequest } from './environment-http';
import { commandRequest } from './command-http';
import { appRequest } from './app-http';
import { WorkspaceWorkerRegistry } from './workspace-worker-registry';
import { publicOrigin, previewDomain as configuredPreviewDomain } from './public-origin';

const databaseUrl = process.env.COLLABORATION_DATABASE_URL;
const directory = process.env.CODEROOM_WORKER_DATA_DIR;
const secret = process.env.CODEROOM_WORKER_SECRET;
const port = Number(process.env.CODEROOM_WORKSPACE_WORKER_PORT ?? 1240);
const previewPort = Number(process.env.CODEROOM_WORKSPACE_PREVIEW_PORT ?? 1241);
const address = process.env.CODEROOM_WORKSPACE_WORKER_ADDRESS ?? '127.0.0.1';
const browserOrigin = publicOrigin(process.env.COLLABORATION_PUBLIC_ORIGIN);
const previewDomain = configuredPreviewDomain(process.env.COLLABORATION_PREVIEW_DOMAIN, browserOrigin);
const webPort = Number(process.env.COLLABORATION_WEB_PORT ?? 5173);
if (!databaseUrl || !directory || !secret || !/^[A-Za-z0-9_-]{43,128}$/.test(secret)) throw new Error('Workspace worker requires database URL, data directory and a random 32-byte CODEROOM_WORKER_SECRET.');
if (![port, previewPort, webPort].every(value => Number.isInteger(value) && value >= 1024 && value <= 65535) || port === previewPort) throw new Error('Invalid workspace worker port.');
if (address !== '127.0.0.1' && !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)\d{1,3}\.\d{1,3}$/.test(address)) throw new Error('Workspace worker must listen on loopback or a private tunnel address.');
const root = resolve(directory); mkdirSync(root, { recursive: true, mode: 0o700 });
const idFile = join(root, '_workspace-worker-id');
const workerId = existsSync(idFile) ? readFileSync(idFile, 'utf8').trim() : randomUUID();
if (!/^[a-f0-9-]{36}$/.test(workerId)) throw new Error('Invalid persisted workspace worker ID.');
if (!existsSync(idFile)) writeFileSync(idFile, workerId, { flag: 'wx', mode: 0o600 });
const nonce = randomUUID();
const pool = new Pool({ ...postgresUrl(databaseUrl), max: 3, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
const registry = new WorkspaceWorkerRegistry(databaseUrl);
await registry.ready();
const storage = new WorkspaceStorage(root, true);
const workspaces = new WorkspaceStore(storage);
let refreshedAt = 0;
class WorkerIdentity extends IdentityStore {
  override fromHash(hash: string) {
    if (Date.now() - refreshedAt > 3000) throw new AccessError('Account database is unavailable. Runtime access paused.', 503);
    return super.fromHash(hash);
  }
}
const identities = new WorkerIdentity(join(root, '_identity.json'), workspaces.list().map(item => item.room));
const environments = new EnvironmentManager(root);
const commands = new CommandManager(root, environments);
const apps = new AppManager(workspaces, environments, identities, webPort, undefined, [], previewDomain, browserOrigin);
const save = (path: string, content: string) => {
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, content, { flag: 'wx', mode: 0o600 }); renameSync(temporary, path);
};
let refreshing: Promise<void> | undefined;
function workerIdentityState(value: unknown): string {
  const source = value as { version?: number; users?: Array<{ id?: string }>; sessions?: Array<{ hash?: string; userId?: string; expiresAt?: number }>; workspaces?: Record<string, { ownerId?: string; members?: string[] }> };
  if (source?.version !== 1 || !Array.isArray(source.users) || !Array.isArray(source.sessions) || !source.workspaces || typeof source.workspaces !== 'object') throw new Error('Invalid account mirror from PostgreSQL.');
  // Runtime hosts need access decisions, never password hashes, invitations or audit history.
  return JSON.stringify({ version: 1, users: source.users.map(user => ({ id: user.id, email: 'worker@internal.invalid', salt: '', passwordHash: '' })), sessions: source.sessions.map(item => ({ hash: item.hash, userId: item.userId, expiresAt: item.expiresAt })), workspaces: source.workspaces, invitations: [], audit: [] });
}
const refresh = () => refreshing ??= (async () => {
  const [identity, rooms] = await Promise.all([
    pool.query<{ state: object }>("SELECT state FROM coderoom_identity WHERE key='main'"),
    pool.query<{ room: string; record: WorkspaceRecord }>(`SELECT workspace.room,workspace.record FROM coderoom_workspaces AS workspace
      JOIN coderoom_workspace_allocations AS allocation ON allocation.room=workspace.room WHERE allocation.worker_id=$1`, [workerId]),
  ]);
  for (const row of rooms.rows) save(join(root, `${row.room}.json`), JSON.stringify(row.record));
  if (identity.rows[0]) save(join(root, '_identity.json'), workerIdentityState(identity.rows[0].state));
  workspaces.sync(); identities.refresh(); refreshedAt = Date.now();
})().finally(() => { refreshing = undefined; });
await refresh();
await environments.whenRecovered();
const internal = createServer((request, response) => { void (async () => {
  const supplied = request.headers['x-coderoom-worker-secret'];
  const left = typeof supplied === 'string' ? Buffer.from(supplied) : Buffer.alloc(0), right = Buffer.from(secret);
  if (left.length !== right.length || !timingSafeEqual(left, right)) throw new AccessError('Worker authorization required.', 403);
  await refresh();
  const path = new URL(request.url ?? '/', 'http://worker.invalid').pathname;
  if (path === '/internal/revoke' && request.method === 'POST') {
    let text = ''; for await (const part of request) { text += part.toString(); if (text.length > 4096) throw new AccessError('Invalid revocation.', 413); }
    const filter = JSON.parse(text); if (!filter || typeof filter !== 'object') throw new AccessError('Invalid revocation.', 400);
    apps.revoke(filter); commands.revoke(filter); environments.revoke(filter);
    response.end('{}'); return;
  }
  const match = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/(environment|commands|app)(?:\/|$)/.exec(path);
  if (!match) throw new AccessError('Unknown worker operation.', 404);
  const assigned = await registry.assigned(match[1]);
  if (assigned?.id !== workerId) throw new AccessError('Workspace is assigned to another worker.', 409);
  const actor = identities.fromCookie(request.headers.cookie); identities.require(match[1], actor.id, request.method !== 'GET' || path.endsWith('/environment/changes') || path.endsWith('/environment/file') || path.endsWith('/environment/download'));
  if (path.endsWith('/environment/import-plan') && request.method === 'POST') {
    let text = ''; for await (const part of request) { text += part.toString(); if (text.length > 2 * 1024 * 1024) throw new AccessError('Import request too large.', 413); }
    const body = JSON.parse(text);
    const snapshot = environments.importSnapshot(match[1], body.generation, body.revision, workspaces.exportSnapshot(match[1]), body.choices);
    response.end(JSON.stringify({ snapshot })); return;
  }
  if (path.endsWith('/environment/import')) throw new AccessError('Import must be committed by the primary.', 409);
  if (await environmentRequest(request, response, workspaces, environments, identities)) return;
  if (await commandRequest(request, response, commands, identities, workspaces, apps)) return;
  if (await appRequest(request, response, apps, environments, identities)) return;
  throw new AccessError('Unknown worker operation.', 404);
})().catch(error => {
  if (!response.headersSent) response.writeHead(error instanceof AccessError ? error.status : 503, { 'Content-Type': 'application/json' });
  if (!response.writableEnded) response.end(JSON.stringify({ error: error instanceof AccessError ? error.message : 'Workspace worker unavailable.' }));
}); });
await new Promise<void>((done, reject) => { internal.once('error', reject); internal.listen(port, address, done); });
if (previewDomain) await apps.listenGateway(previewPort, address);
const control = `http://${address}:${port}/`, preview = previewDomain ? `http://${address}:${previewPort}/` : undefined;
await registry.heartbeat(workerId, nonce, control, preview);
const timer = setInterval(() => { void (async () => { await registry.heartbeat(workerId, nonce, control, preview); await refresh(); })().catch(error => { refreshedAt = 0; console.error('Workspace worker heartbeat failed', error); }); }, 1000);
timer.unref();
console.log(`Workspace worker ${workerId} listening at ${control}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { clearInterval(timer); void (async () => {
  await commands.shutdown(); apps.shutdown(); await environments.shutdown(); await new Promise<void>(done => internal.close(() => done()));
  await Promise.all([pool.end(), registry.shutdown()]); storage.close(); process.exit(0);
})().catch(error => { console.error('Workspace worker shutdown failed', error); process.exit(1); }); });
