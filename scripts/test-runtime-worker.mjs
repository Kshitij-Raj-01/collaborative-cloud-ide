import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Pool } from 'pg';

const root = resolve('.');
mkdirSync(join(root, 'work'), { recursive: true });
const directory = mkdtempSync(join(root, 'work', 'worker-test-'));
const docker = process.platform === 'win32' ? 'docker.exe' : 'docker';
const container = `coderoom-worker-postgres-${randomUUID()}`;
const password = 'coderoom-worker-test';
const children = [];
const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));
const port = () => new Promise(resolvePort => { const server = createServer(); server.listen(0, '127.0.0.1', () => { const value = server.address().port; server.close(() => resolvePort(value)); }); });
function launch(label, args, env) {
  const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk.toString()).slice(-6000); });
  const item = { child, label, logs: () => log }; children.push(item); return item;
}
async function waitFor(label, action, timeout = 30000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const result = await action().catch(() => null);
    if (result) return result;
    await delay(200);
  }
  throw new Error(`${label} timed out: ${children.map(item => `${item.label}: ${item.logs()}`).join('\n')}`);
}
try {
  execFileSync(docker, ['run', '-d', '--rm', '--name', container, '-e', `POSTGRES_PASSWORD=${password}`, '-e', 'POSTGRES_DB=coderoom', '-p', '127.0.0.1::5432', 'postgres:17-alpine'], { encoding: 'utf8', windowsHide: true });
  const published = execFileSync(docker, ['port', container, '5432/tcp'], { encoding: 'utf8', windowsHide: true }).trim();
  const databasePort = Number(published.match(/:(\d+)$/)?.[1]); if (!databasePort) throw new Error('No PostgreSQL port.');
  const url = `postgresql://postgres:${password}@127.0.0.1:${databasePort}/coderoom`;
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 1000 });
  await waitFor('PostgreSQL', async () => { await pool.query('SELECT 1'); return true; });
  const serverPort = await port(), webPort = await port();
  const api = launch('primary', ['--import', 'tsx', 'server/collaboration.ts'], { COLLABORATION_PORT: String(serverPort), COLLABORATION_WEB_PORT: String(webPort), COLLABORATION_DATABASE: 'postgres', COLLABORATION_DATABASE_URL: url, CODEROOM_RUNTIME_QUEUE: 'postgres', WORKSPACE_DATA_DIR: join(directory, 'primary') });
  const base = `http://127.0.0.1:${serverPort}`, headers = { Origin: `http://127.0.0.1:${webPort}`, 'Content-Type': 'application/json' };
  await waitFor('primary API', async () => { if (api.child.exitCode !== null) throw new Error(api.logs()); const response = await fetch(`${base}/api/auth/me`, { headers }); return response.status === 200; });
  const registered = await fetch(`${base}/api/auth/register`, { method: 'POST', headers, body: JSON.stringify({ email: 'owner@example.test', password: 'secure-worker-password' }) });
  if (registered.status !== 200) throw new Error(`Register failed: ${registered.status} ${await registered.text()}`);
  const cookie = registered.headers.get('set-cookie')?.split(';')[0]; if (!cookie) throw new Error('No session cookie.');
  const authHeaders = { ...headers, Cookie: cookie };
  const makeRoom = async source => {
    const response = await fetch(`${base}/api/workspaces`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ entries: [{ id: 'main', parentId: null, name: 'main.js', kind: 'file', deleted: false }], contents: { main: source } }) });
    if (response.status !== 201) throw new Error(`Workspace creation failed: ${response.status} ${await response.text()}`);
    return (await response.json()).room;
  };
  const room = await makeRoom('console.log("worker-ok")');
  const localRuntime = await fetch(`${base}/api/workspaces/${room}/environment`, { headers: authHeaders });
  if (localRuntime.status !== 503) throw new Error('Queued mode exposed an API-host Docker environment.');
  const requestId = randomUUID();
  const enqueue = await fetch(`${base}/api/workspaces/${room}/run`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ fileId: 'main', requestId }) });
  if (enqueue.status !== 202) throw new Error(`Enqueue failed: ${enqueue.status} ${await enqueue.text()}`);
  const job = (await enqueue.json()).run;
  const queued = await pool.query('SELECT status FROM coderoom_runtime_jobs WHERE id=$1', [job.id]);
  if (queued.rows[0]?.status !== 'queued') throw new Error('Run was not durably queued before worker start.');
  const duplicate = await fetch(`${base}/api/workspaces/${room}/run`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ fileId: 'main', requestId }) });
  if (duplicate.status !== 202 || (await duplicate.json()).run.id !== job.id) throw new Error('Idempotent enqueue failed.');
  const cancelledRoom = await makeRoom('console.log("must-not-run")');
  const cancelledRequest = await fetch(`${base}/api/workspaces/${cancelledRoom}/run`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ fileId: 'main', requestId: randomUUID() }) });
  const cancelledJob = (await cancelledRequest.json()).run;
  const cancel = await fetch(`${base}/api/workspaces/${cancelledRoom}/run/stop`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ runId: cancelledJob.id }) });
  if (cancel.status !== 200 || (await cancel.json()).run.status !== 'cancelled') throw new Error('Queued run cancellation failed.');
  const worker = launch('worker', ['--import', 'tsx', 'server/runtime-worker.ts'], { COLLABORATION_DATABASE_URL: url, CODEROOM_WORKER_DATA_DIR: join(directory, 'worker') });
  await waitFor('worker result', async () => {
    if (worker.child.exitCode !== null) throw new Error(worker.logs());
    const result = await fetch(`${base}/api/workspaces/${room}/run/${job.id}`, { headers: authHeaders });
    const view = (await result.json()).run;
    return view.status === 'succeeded' && view.stdout.includes('worker-ok') ? view : null;
  }, 45000);
  await waitFor('worker checkpoint cleanup', async () => readdirSync(join(directory, 'worker', '_runs')).filter(name => /^[a-f0-9-]{36}$/.test(name)).length === 0);
  const final = await pool.query('SELECT status FROM coderoom_runtime_jobs WHERE id=$1', [job.id]);
  if (final.rows[0]?.status !== 'succeeded') throw new Error('Worker result was not durable.');
  const crashRoom = await makeRoom('while (true) {}');
  const crashRequest = await fetch(`${base}/api/workspaces/${crashRoom}/run`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ fileId: 'main', requestId: randomUUID() }) });
  const crashJob = (await crashRequest.json()).run;
  await waitFor('worker lease', async () => {
    const result = await pool.query('SELECT status FROM coderoom_runtime_jobs WHERE id=$1', [crashJob.id]);
    return result.rows[0]?.status === 'leased';
  });
  worker.child.kill('SIGKILL');
  await waitFor('forced worker exit', async () => worker.child.exitCode !== null || worker.child.signalCode !== null);
  await pool.query("UPDATE coderoom_runtime_jobs SET lease_until=now()-interval '1 second' WHERE id=$1", [crashJob.id]);
  const recoveredWorker = launch('recovered worker', ['--import', 'tsx', 'server/runtime-worker.ts'], { COLLABORATION_DATABASE_URL: url, CODEROOM_WORKER_DATA_DIR: join(directory, 'worker') });
  await waitFor('expired lease recovery', async () => {
    if (recoveredWorker.child.exitCode !== null) throw new Error(recoveredWorker.logs());
    const result = await pool.query('SELECT status FROM coderoom_runtime_jobs WHERE id=$1', [crashJob.id]);
    return result.rows[0]?.status === 'interrupted';
  });
  await waitFor('crashed worker checkpoint cleanup', async () => readdirSync(join(directory, 'worker', '_runs')).filter(name => /^[a-f0-9-]{36}$/.test(name)).length === 0);
  const revokedRoom = await makeRoom('while (true) {}');
  const revokedRequest = await fetch(`${base}/api/workspaces/${revokedRoom}/run`, { method: 'POST', headers: authHeaders, body: JSON.stringify({ fileId: 'main', requestId: randomUUID() }) });
  const revokedJob = (await revokedRequest.json()).run;
  await waitFor('revocation lease', async () => {
    const result = await pool.query('SELECT status FROM coderoom_runtime_jobs WHERE id=$1', [revokedJob.id]);
    return result.rows[0]?.status === 'leased';
  });
  const logout = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: authHeaders, body: '{}' });
  if (logout.status !== 200) throw new Error(`Logout failed: ${logout.status} ${await logout.text()}`);
  await waitFor('revoked run cancellation', async () => {
    const result = await pool.query('SELECT status FROM coderoom_runtime_jobs WHERE id=$1', [revokedJob.id]);
    return result.rows[0]?.status === 'cancelled';
  });
  await pool.end();
  console.log('Durable enqueue, idempotency, separate worker execution, result persistence, cancellation, crash recovery and revocation passed.');
} catch (error) {
  console.error(children.map(item => `${item.label}: ${item.logs()}`).join('\n'));
  throw error;
} finally {
  for (const item of children.reverse()) if (item.child.exitCode === null) item.child.kill();
  try { execFileSync(docker, ['stop', container], { encoding: 'utf8', windowsHide: true, timeout: 10000 }); } catch { /* Already stopped. */ }
  console.log(`Worker test data: ${directory}`);
}
