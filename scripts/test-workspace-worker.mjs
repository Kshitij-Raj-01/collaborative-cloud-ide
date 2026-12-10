import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { request as httpRequest } from 'node:http';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Pool } from 'pg';
import { initialTree } from '../src/workspace/files.ts';
import { planProjectImport } from '../src/workspace/import.ts';
import { projectTemplate } from '../src/workspace/project-templates.ts';

const root = resolve('.'); mkdirSync(join(root, 'work'), { recursive: true });
const directory = mkdtempSync(join(root, 'work', 'workspace-worker-test-'));
const docker = process.platform === 'win32' ? 'docker.exe' : 'docker';
const container = `coderoom-workspace-postgres-${randomUUID()}`;
const children = [], secret = randomBytes(32).toString('base64url');
const delay = ms => new Promise(done => setTimeout(done, ms));
const port = () => new Promise(done => { const server = createServer(); server.listen(0, '127.0.0.1', () => { const value = server.address().port; server.close(() => done(value)); }); });
const previewGet = (gatewayPort, path, host, cookie) => new Promise((done, reject) => {
  const request = httpRequest({ hostname: '127.0.0.1', port: gatewayPort, path, headers: { Host: host, ...(cookie ? { Cookie: cookie } : {}) } }, response => {
    const parts = []; response.on('data', part => parts.push(part)); response.on('end', () => done({ status: response.statusCode, headers: response.headers, body: Buffer.concat(parts).toString() }));
  }); request.once('error', reject); request.end();
});
const previewUpgrade = (gatewayPort, path, host, cookie) => new Promise((done, reject) => {
  const request = httpRequest({ hostname: '127.0.0.1', port: gatewayPort, path, headers: {
    Host: host, Origin: `https://${host}`, Cookie: cookie, Connection: 'Upgrade', Upgrade: 'websocket',
    'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': randomBytes(16).toString('base64'), 'Sec-WebSocket-Protocol': 'vite-hmr',
  } }, response => { response.resume(); done(response.statusCode); });
  request.on('upgrade', (_reply, socket) => { socket.destroy(); done(101); });
  request.setTimeout(15000, () => request.destroy(new Error('Preview HMR upgrade timed out.')));
  request.once('error', reject); request.end();
});
function launch(label, args, env) {
  const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { log = (log + data.toString()).slice(-9000); });
  const item = { child, label, logs: () => log }; children.push(item); return item;
}
async function waitFor(label, action, timeout = 45000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const value = await action().catch(() => null);
    if (value) return value;
    await delay(200);
  }
  throw new Error(`${label} timed out.\n${children.map(item => `${item.label}: ${item.logs()}`).join('\n')}`);
}
try {
  execFileSync(docker, ['run', '-d', '--rm', '--name', container, '-e', 'POSTGRES_PASSWORD=coderoom-test', '-e', 'POSTGRES_DB=coderoom', '-p', '127.0.0.1::5432', 'postgres:17-alpine'], { encoding: 'utf8', windowsHide: true });
  const published = execFileSync(docker, ['port', container, '5432/tcp'], { encoding: 'utf8', windowsHide: true }).trim();
  const dbPort = Number(published.match(/:(\d+)$/)?.[1]); if (!dbPort) throw new Error('PostgreSQL port unavailable.');
  const url = `postgresql://postgres:coderoom-test@127.0.0.1:${dbPort}/coderoom`;
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 1000 });
  await waitFor('PostgreSQL', async () => { await pool.query('SELECT 1'); return true; });
  const [apiPort, webPort, workerPort, previewPort, publicPreviewPort] = await Promise.all([port(), port(), port(), port(), port()]);
  const api = launch('primary', ['--import', 'tsx', 'server/collaboration.ts'], {
    COLLABORATION_PORT: String(apiPort), COLLABORATION_WEB_PORT: String(webPort), COLLABORATION_DATABASE: 'postgres', COLLABORATION_DATABASE_URL: url,
    COLLABORATION_PUBLIC_ORIGIN: 'https://ide.example.test', COLLABORATION_PREVIEW_DOMAIN: 'example.test', COLLABORATION_PREVIEW_PORT: String(publicPreviewPort),
    COLLABORATION_SECURE_COOKIES: '1', COLLABORATION_REGISTRATION_EMAILS: 'workspace-worker@example.test',
    CODEROOM_RUNTIME_QUEUE: 'postgres', CODEROOM_WORKSPACE_WORKERS: 'postgres', CODEROOM_WORKER_SECRET: secret, WORKSPACE_DATA_DIR: join(directory, 'primary'),
  });
  const base = `http://127.0.0.1:${apiPort}`, headers = { Origin: 'https://ide.example.test', 'Content-Type': 'application/json' };
  await waitFor('primary', async () => { if (api.child.exitCode !== null) throw new Error(api.logs()); return (await fetch(`${base}/api/auth/me`, { headers })).status === 200; });
  let worker = launch('workspace worker', ['--import', 'tsx', 'server/workspace-worker.ts'], {
    COLLABORATION_DATABASE_URL: url, CODEROOM_WORKER_DATA_DIR: join(directory, 'worker'), CODEROOM_WORKER_SECRET: secret,
    CODEROOM_WORKSPACE_WORKER_PORT: String(workerPort), CODEROOM_WORKSPACE_PREVIEW_PORT: String(previewPort), COLLABORATION_WEB_PORT: String(webPort),
    COLLABORATION_PUBLIC_ORIGIN: 'https://ide.example.test', COLLABORATION_PREVIEW_DOMAIN: 'example.test',
  });
  await waitFor('worker registry', async () => { if (worker.child.exitCode !== null) throw new Error(worker.logs()); const result = await pool.query('SELECT 1 FROM coderoom_workspace_workers WHERE lease_until > now()'); return result.rowCount === 1; });
  const directControl = await fetch(`http://127.0.0.1:${workerPort}/api/workspaces/room-one/environment`);
  if (directControl.status !== 403) throw new Error('Worker accepted direct control traffic without its secret.');
  const registered = await fetch(`${base}/api/auth/register`, { method: 'POST', headers, body: JSON.stringify({ email: 'workspace-worker@example.test', password: 'secure-worker-password' }) });
  if (registered.status !== 200) throw new Error(`Register failed: ${registered.status} ${await registered.text()}`);
  const cookie = registered.headers.get('set-cookie')?.split(';')[0]; if (!cookie) throw new Error('Missing session cookie.');
  const auth = { ...headers, Cookie: cookie };
  const project = planProjectImport(initialTree(), { main: '' }, projectTemplate('node'), 'worker-project');
  const created = await fetch(`${base}/api/workspaces`, { method: 'POST', headers: auth, body: JSON.stringify({ entries: project.tree.entries, contents: project.contents }) });
  if (created.status !== 201) throw new Error(`Workspace creation failed: ${created.status} ${await created.text()}`);
  const room = (await created.json()).room, route = `${base}/api/workspaces/${room}`;
  const start = await fetch(`${route}/environment/start`, { method: 'POST', headers: auth, body: JSON.stringify({ requestId: randomUUID(), runtime: 'node' }) });
  if (start.status !== 202) throw new Error(`Worker environment failed: ${start.status} ${await start.text()}`);
  const generation = (await start.json()).environment.generation;
  await waitFor('worker environment ready', async () => {
    const result = await fetch(`${route}/environment`, { headers: auth }); const view = (await result.json()).environment;
    if (view?.status === 'failed') throw new Error(view.error);
    return view?.status === 'ready';
  }, 70000);
  const command = await fetch(`${route}/commands`, { method: 'POST', headers: auth, body: JSON.stringify({ generation, command: 'node -e "console.log(7*6)"', requestId: randomUUID() }) });
  if (command.status !== 202) throw new Error(`Worker command failed: ${command.status} ${await command.text()}`);
  const commandId = (await command.json()).command.id;
  await waitFor('worker command output', async () => {
    const result = await fetch(`${route}/commands/${commandId}`, { headers: auth }); const view = (await result.json()).command;
    if (view.status === 'failed') throw new Error(view.error || view.stderr);
    return view.status === 'succeeded' && view.stdout.includes('42');
  });
  const appStart = await fetch(`${route}/app/start`, { method: 'POST', headers: auth, body: JSON.stringify({ generation, projectId: project.folderId }) });
  if (appStart.status !== 200) throw new Error(`Worker app failed: ${appStart.status} ${await appStart.text()}`);
  const app = await waitFor('worker app ready', async () => {
    const result = await fetch(`${route}/app`, { headers: auth }); const view = (await result.json()).app;
    if (view.status === 'failed') throw new Error(view.error);
    return view.status === 'ready' ? view : null;
  }, 70000);
  const publicUrl = new URL(app.url);
  if (publicUrl.host !== `preview-${room}.example.test`) throw new Error('App did not return the public preview host.');
  const anonymousPreview = await previewGet(publicPreviewPort, '/', publicUrl.host);
  if (anonymousPreview.status !== 403) throw new Error('Preview gateway served an unauthenticated request.');
  const ticket = await previewGet(publicPreviewPort, `${publicUrl.pathname}${publicUrl.search}`, publicUrl.host);
  if (ticket.status !== 303) throw new Error(`Preview ticket exchange failed: ${ticket.status} ${ticket.body}`);
  const previewCookie = ticket.headers['set-cookie']?.[0]?.split(';')[0]; if (!previewCookie) throw new Error('Preview session cookie missing.');
  const preview = await previewGet(publicPreviewPort, '/', publicUrl.host, previewCookie);
  if (preview.status !== 200 || !preview.body.includes('Hello from CodeRoom Node')) throw new Error(`Worker app preview proxy failed: ${preview.status} ${preview.body}`);
  const allocation = await pool.query('SELECT worker_id FROM coderoom_workspace_allocations WHERE room=$1', [room]);
  if (allocation.rowCount !== 1) throw new Error('Workspace allocation was not durable.');
  const stopped = await fetch(`${route}/environment/stop`, { method: 'POST', headers: auth, body: JSON.stringify({ generation, requestId: randomUUID() }) });
  if (stopped.status !== 202) throw new Error(`Worker stop failed: ${stopped.status} ${await stopped.text()}`);
  await waitFor('worker environment stopped', async () => { const result = await fetch(`${route}/environment`, { headers: auth }); return (await result.json()).environment?.status === 'stopped'; });
  console.log('Node environment, command and preview passed; starting React worker checks.');
  const [secondControlPort, secondPreviewPort] = await Promise.all([port(), port()]);
  const secondWorker = launch('second workspace worker', ['--import', 'tsx', 'server/workspace-worker.ts'], {
    COLLABORATION_DATABASE_URL: url, CODEROOM_WORKER_DATA_DIR: join(directory, 'worker-two'), CODEROOM_WORKER_SECRET: secret,
    CODEROOM_WORKSPACE_WORKER_PORT: String(secondControlPort), CODEROOM_WORKSPACE_PREVIEW_PORT: String(secondPreviewPort), COLLABORATION_WEB_PORT: String(webPort),
    COLLABORATION_PUBLIC_ORIGIN: 'https://ide.example.test', COLLABORATION_PREVIEW_DOMAIN: 'example.test',
  });
  await waitFor('two workspace workers registered', async () => { if (secondWorker.child.exitCode !== null) throw new Error(secondWorker.logs()); const result = await pool.query('SELECT count(*) AS count FROM coderoom_workspace_workers WHERE lease_until > now()'); return Number(result.rows[0].count) === 2; });
  const react = planProjectImport(initialTree(), { main: '' }, projectTemplate('react'), 'react-worker');
  const reactCreated = await fetch(`${base}/api/workspaces`, { method: 'POST', headers: auth, body: JSON.stringify({ entries: react.tree.entries, contents: react.contents }) });
  if (reactCreated.status !== 201) throw new Error(`React workspace failed: ${reactCreated.status} ${await reactCreated.text()}`);
  const reactRoom = (await reactCreated.json()).room, reactRoute = `${base}/api/workspaces/${reactRoom}`;
  const reactStart = await fetch(`${reactRoute}/environment/start`, { method: 'POST', headers: auth, body: JSON.stringify({ requestId: randomUUID(), runtime: 'react' }) });
  if (reactStart.status !== 202) throw new Error(`React environment failed: ${reactStart.status} ${await reactStart.text()}`);
  const reactGeneration = (await reactStart.json()).environment.generation;
  const reactAllocation = await pool.query('SELECT worker_id FROM coderoom_workspace_allocations WHERE room=$1', [reactRoom]);
  if (reactAllocation.rows[0]?.worker_id === allocation.rows[0]?.worker_id) throw new Error('Second workspace was not assigned to the less loaded worker.');
  await waitFor('React environment ready', async () => {
    const result = await fetch(`${reactRoute}/environment`, { headers: auth }); const view = (await result.json()).environment;
    if (view?.status === 'failed') throw new Error(view.error);
    return view?.status === 'ready';
  }, 90000);
  console.log('React environment ready.');
  const reactAppStart = await fetch(`${reactRoute}/app/start`, { method: 'POST', headers: auth, body: JSON.stringify({ generation: reactGeneration, projectId: react.folderId }) });
  if (reactAppStart.status !== 200) throw new Error(`React app failed: ${reactAppStart.status} ${await reactAppStart.text()}`);
  const reactApp = await waitFor('React preview ready', async () => {
    const result = await fetch(`${reactRoute}/app`, { headers: auth }); const view = (await result.json()).app;
    if (view.status === 'failed') throw new Error(view.error);
    return view.status === 'ready' ? view : null;
  }, 90000);
  console.log('React preview ready.');
  const reactUrl = new URL(reactApp.url);
  const reactTicket = await previewGet(publicPreviewPort, `${reactUrl.pathname}${reactUrl.search}`, reactUrl.host);
  if (reactTicket.status !== 303) throw new Error(`React preview ticket failed: ${reactTicket.status}`);
  const reactCookie = reactTicket.headers['set-cookie']?.[0]?.split(';')[0];
  const reactPreview = await previewGet(publicPreviewPort, '/', reactUrl.host, reactCookie);
  if (reactPreview.status !== 200 || !reactPreview.body.includes('id="root"')) throw new Error(`React preview proxy failed: ${reactPreview.status}`);
  if (reactApp.hmr) {
    const viteClient = await previewGet(publicPreviewPort, '/@vite/client', reactUrl.host, reactCookie);
    const token = /const wsToken = ["']([^"']+)["']/.exec(viteClient.body)?.[1];
    if (viteClient.status !== 200 || !token) throw new Error('React preview did not provide its Vite HMR token.');
    const hmrPath = `/?token=${encodeURIComponent(token)}`;
    const directHmr = await previewUpgrade(secondPreviewPort, hmrPath, reactUrl.host, reactCookie);
    if (directHmr !== 101) throw new Error(`Worker HMR upgrade failed: ${directHmr}`);
    const routedHmr = await previewUpgrade(publicPreviewPort, hmrPath, reactUrl.host, reactCookie);
    if (routedHmr !== 101) throw new Error(`React HMR upgrade did not reach its workspace worker: ${routedHmr}`);
  }
  const terminal = await fetch(`${reactRoute}/commands`, { method: 'POST', headers: auth, body: JSON.stringify({ generation: reactGeneration, command: 'cat', interactive: true, requestId: randomUUID() }) });
  if (terminal.status !== 202) throw new Error(`Interactive terminal failed: ${terminal.status} ${await terminal.text()}`);
  const terminalId = (await terminal.json()).command.id;
  await waitFor('interactive terminal ready', async () => { const result = await fetch(`${reactRoute}/commands`, { headers: auth }); return (await result.json()).inputReady; });
  console.log('Interactive terminal ready.');
  const input = await fetch(`${reactRoute}/commands/input`, { method: 'POST', headers: auth, body: JSON.stringify({ commandId: terminalId, messageId: randomUUID(), data: 'worker-terminal-42\n' }) });
  if (input.status !== 200) throw new Error(`Terminal input failed: ${input.status} ${await input.text()}`);
  await waitFor('terminal output', async () => { const result = await fetch(`${reactRoute}/commands/${terminalId}`, { headers: auth }); return (await result.json()).command.stdout.includes('worker-terminal-42'); });
  const terminalStop = await fetch(`${reactRoute}/commands/cancel`, { method: 'POST', headers: auth, body: JSON.stringify({ commandId: terminalId }) });
  if (terminalStop.status !== 202) throw new Error(`Terminal cancel failed: ${terminalStop.status}`);
  await waitFor('React environment stopped after terminal cancellation', async () => { const result = await fetch(`${reactRoute}/environment`, { headers: auth }); return (await result.json()).environment?.status === 'stopped'; });
  worker.child.kill('SIGKILL'); await waitFor('worker exit', async () => worker.child.exitCode !== null || worker.child.signalCode !== null);
  await waitFor('expired worker lease', async () => { const result = await pool.query('SELECT lease_until < now() AS expired FROM coderoom_workspace_workers'); return result.rows[0]?.expired; }, 25000);
  const offline = await fetch(`${route}/environment`, { headers: auth });
  if (offline.status !== 503) throw new Error(`Offline allocation was reassigned or served: ${offline.status}`);
  worker = launch('restarted workspace worker', ['--import', 'tsx', 'server/workspace-worker.ts'], {
    COLLABORATION_DATABASE_URL: url, CODEROOM_WORKER_DATA_DIR: join(directory, 'worker'), CODEROOM_WORKER_SECRET: secret,
    CODEROOM_WORKSPACE_WORKER_PORT: String(workerPort), CODEROOM_WORKSPACE_PREVIEW_PORT: String(previewPort), COLLABORATION_WEB_PORT: String(webPort),
    COLLABORATION_PUBLIC_ORIGIN: 'https://ide.example.test', COLLABORATION_PREVIEW_DOMAIN: 'example.test',
  });
  await waitFor('restarted worker', async () => { if (worker.child.exitCode !== null) throw new Error(worker.logs()); const result = await fetch(`${route}/environment`, { headers: auth }); return result.status === 200; });
  await pool.end();
  console.log('Two dedicated worker allocations, Node and React environments, command and terminal I/O, public preview and HMR proxy, stop, offline refusal and restart routing passed.');
} catch (error) { console.error(children.map(item => `${item.label}: ${item.logs()}`).join('\n')); throw error; }
finally {
  for (const item of children.reverse()) if (item.child.exitCode === null) item.child.kill();
  try { execFileSync(docker, ['stop', container], { encoding: 'utf8', windowsHide: true, timeout: 10000 }); } catch { /* Already stopped. */ }
  console.log(`Workspace worker test data: ${directory}`);
}
