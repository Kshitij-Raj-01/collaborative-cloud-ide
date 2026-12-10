import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import * as Y from 'yjs';
import { WorkspaceStorage } from '../server/storage.ts';
import { WorkspaceStore } from '../server/workspaces.ts';

const root = resolve('.');
mkdirSync(join(root, 'work'), { recursive: true });
const directory = mkdtempSync(join(root, 'work', 'cluster-'));
const remote = process.argv.includes('--remote');
const replicaDirectory = remote ? mkdtempSync(join(root, 'work', 'replica-')) : directory;
const clusterSecret = randomBytes(32).toString('base64url');
const clusterId = `test-${crypto.randomUUID()}`;
const sqlite = process.env.DATABASE_TEST === '1';
const docker = process.platform === 'win32' ? 'docker.exe' : 'docker';
const container = `coderoom-redis-${crypto.randomUUID()}`;
const children = [];
let browser;
let main, secondary;
const port = () => new Promise((resolvePort, reject) => { const server = createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const value = server.address().port; server.close(() => resolvePort(value)); }); });
const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));
function launch(label, args, env) {
  const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk.toString()).slice(-6000); });
  children.push(child); return { child, label, logs: () => log };
}
async function ready(url, process, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (process.child.exitCode !== null) throw new Error(`${process.label} exited: ${process.logs()}`);
    try { const response = await fetch(url); if (response.status < 500) return; } catch { /* Start pending. */ }
    await delay(150);
  }
  throw new Error(`${process.label} did not start: ${process.logs()}`);
}
function server(portValue, webPort, extraWebPort, redisPort, primaryPort) {
  return launch(primaryPort ? 'replica' : 'primary', ['--import', 'tsx', 'server/collaboration.ts'], {
    COLLABORATION_PORT: String(portValue), COLLABORATION_WEB_PORT: String(webPort), COLLABORATION_EXTRA_WEB_PORTS: String(extraWebPort),
    COLLABORATION_REDIS_HOST: '127.0.0.1', COLLABORATION_REDIS_PORT: String(redisPort),
    ...(process.env.GLOBAL_ADMISSION_TEST === '1' ? { COLLABORATION_GLOBAL_CONNECTIONS: '2', COLLABORATION_ACCOUNT_CONNECTIONS: '2' } : {}),
    ...(remote ? { COLLABORATION_CLUSTER_SECRET: clusterSecret, COLLABORATION_CLUSTER_ID: clusterId } : {}),
    ...(sqlite ? { COLLABORATION_DATABASE: 'sqlite' } : {}),
    ...(primaryPort ? remote ? { COLLABORATION_REMOTE_PRIMARY_URL: `http://127.0.0.1:${primaryPort}` } : { COLLABORATION_PRIMARY_PORT: String(primaryPort) } : {}), WORKSPACE_DATA_DIR: primaryPort ? replicaDirectory : directory,
  });
}
try {
  execFileSync(docker, ['run', '-d', '--rm', '--name', container, '-p', '127.0.0.1::6379', 'redis:7.4-alpine'], { encoding: 'utf8', windowsHide: true });
  const published = execFileSync(docker, ['port', container, '6379/tcp'], { encoding: 'utf8', windowsHide: true }).trim();
  const redisPort = Number(published.match(/:(\d+)$/)?.[1]); if (!redisPort) throw new Error('Redis port not assigned.');
  const [primaryPort, replicaPort, primaryWeb, replicaWeb] = await Promise.all([port(), port(), port(), port()]);
  main = server(primaryPort, primaryWeb, replicaWeb, redisPort);
  secondary = server(replicaPort, replicaWeb, primaryWeb, redisPort, primaryPort);
  const webA = launch('primary web', ['node_modules/vite/bin/vite.js', '--port', String(primaryWeb), '--strictPort', '--bypass-lock'], { VITE_COLLABORATION_URL: `ws://127.0.0.1:${primaryPort}` });
  const webB = launch('replica web', ['node_modules/vite/bin/vite.js', '--port', String(replicaWeb), '--strictPort', '--bypass-lock'], { VITE_COLLABORATION_URL: `ws://127.0.0.1:${replicaPort}` });
  await Promise.all([ready(`http://127.0.0.1:${primaryPort}/`, main), ready(`http://127.0.0.1:${replicaPort}/`, secondary), ready(`http://127.0.0.1:${primaryWeb}/`, webA), ready(`http://127.0.0.1:${replicaWeb}/`, webB)]);
  browser = await chromium.launch();
  const owner = await browser.newContext(), member = await browser.newContext();
  const base = `http://127.0.0.1:${primaryPort}`, headers = { Origin: `http://127.0.0.1:${primaryWeb}` };
  async function register(context) {
    const email = `cluster-${crypto.randomUUID()}@example.test`;
    const result = await context.request.post(`${base}/api/auth/register`, { headers, data: { email, password: `Cluster-${crypto.randomUUID()}` } });
    if (result.status() !== 200) throw new Error(`Registration failed: ${await result.text()}`);
    return (await result.json()).user;
  }
  await register(owner); const teammate = await register(member);
  const created = await owner.request.post(`${base}/api/workspaces`, { headers, data: { entries: [{ id: 'main', name: 'main.ts', parentId: null, kind: 'file', deleted: false }], contents: { main: 'base' } } });
  if (created.status() !== 201) throw new Error(`Workspace failed: ${await created.text()}`);
  const room = (await created.json()).room;
  const invited = await owner.request.post(`${base}/api/workspaces/${room}/members`, { headers, data: { email: teammate.email } });
  if (invited.status() !== 200) throw new Error(`Invite failed: ${await invited.text()}`);
  const a = await owner.newPage(); let b = await member.newPage();
  await Promise.all([a.goto(`http://127.0.0.1:${primaryWeb}/?room=${room}`), b.goto(`http://127.0.0.1:${replicaWeb}/?room=${room}`)]);
  await Promise.all([expect(a.getByTestId('connection-status')).toHaveText('Synced to local server', { timeout: 20000 }), expect(b.getByTestId('connection-status')).toHaveText('Synced to local server', { timeout: 20000 })]);
  await Promise.all([expect(a.getByLabel('Collaborators')).toContainText('2 in this session', { timeout: 10000 }), expect(b.getByLabel('Collaborators')).toContainText('2 in this session', { timeout: 10000 })]);
  if (process.env.GLOBAL_ADMISSION_TEST === '1') {
    const overGlobal = await owner.newPage();
    await overGlobal.goto(`http://127.0.0.1:${replicaWeb}/?room=${room}`);
    await expect(overGlobal.getByTestId('connection-status')).toHaveText('Connection limit reached - retrying shortly', { timeout: 15000 });
    await overGlobal.close();
    await b.close();
    const secondOwner = await owner.newPage();
    await secondOwner.goto(`http://127.0.0.1:${replicaWeb}/?room=${room}`);
    await expect(secondOwner.getByTestId('connection-status')).toHaveText('Synced to local server', { timeout: 15000 });
    const overAccount = await owner.newPage();
    await overAccount.goto(`http://127.0.0.1:${primaryWeb}/?room=${room}`);
    await expect(overAccount.getByTestId('connection-status')).toHaveText('Connection limit reached - retrying shortly', { timeout: 15000 });
    await overAccount.close();
    await secondOwner.close();
    b = await member.newPage();
    await b.goto(`http://127.0.0.1:${replicaWeb}/?room=${room}`);
    await expect(b.getByTestId('connection-status')).toHaveText('Synced to local server', { timeout: 15000 });
  }
  await a.getByRole('textbox', { name: 'Code editor' }).fill('const greeting = 1;\ngree');
  await expect(a.getByRole('listbox', { name: 'Code suggestions' })).toContainText('greeting', { timeout: 15000 });
  await a.getByRole('option').filter({ hasText: 'greeting' }).first().click();
  await expect(a.getByRole('textbox', { name: 'Code editor' })).toHaveValue('const greeting = 1;\ngreeting');
  await expect(b.getByRole('textbox', { name: 'Code editor' })).toHaveValue('const greeting = 1;\ngreeting');
  await a.getByRole('textbox', { name: 'Code editor' }).fill('owner edit');
  await b.getByRole('textbox', { name: 'Code editor' }).waitFor();
  await expect(b.getByRole('textbox', { name: 'Code editor' })).toHaveValue('owner edit', { timeout: 10000 });
  if (process.env.TEAM_LOAD_TEST === '1') {
    const peers = [];
    for (let index = 0; index < 22; index++) {
      const context = await browser.newContext(), user = await register(context);
      const added = await owner.request.post(`${base}/api/workspaces/${room}/members`, { headers, data: { email: user.email } });
      if (added.status() !== 200) throw new Error(`Team member ${index + 1} could not join: ${await added.text()}`);
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${index % 2 ? primaryWeb : replicaWeb}/?room=${room}`);
      peers.push({ context, page });
    }
    await expect(a.getByLabel('Collaborators')).toContainText('24 in this session', { timeout: 20000 });
    await a.getByRole('textbox', { name: 'Code editor' }).fill('24-user convergence');
    await Promise.all(peers.map(({ page }) => expect(page.getByRole('textbox', { name: 'Code editor' })).toHaveValue('24-user convergence', { timeout: 20000 })));
    await Promise.all(peers.map(({ context }) => context.close()));
    await expect(a.getByLabel('Collaborators')).toContainText('2 in this session', { timeout: 20000 });
  }
  await b.getByRole('textbox', { name: 'Code editor' }).fill('member edit');
  await expect(a.getByRole('textbox', { name: 'Code editor' })).toHaveValue('member edit', { timeout: 10000 });
  await Promise.all([a.getByRole('textbox', { name: 'Code editor' }).press('End'), b.getByRole('textbox', { name: 'Code editor' }).press('End')]);
  await Promise.all([a.getByRole('textbox', { name: 'Code editor' }).press('A'), b.getByRole('textbox', { name: 'Code editor' }).press('B')]);
  await expect.poll(async () => {
    const left = await a.getByRole('textbox', { name: 'Code editor' }).inputValue(), right = await b.getByRole('textbox', { name: 'Code editor' }).inputValue();
    return left === right && left.includes('A') && left.includes('B');
  }, { timeout: 10000 }).toBe(true);
  const external = new WorkspaceStorage(directory, true, sqlite);
  const imported = new Y.Doc(); Y.applyUpdate(imported, new WorkspaceStore(external).loadDocument(room));
  imported.getText('code').delete(0, imported.getText('code').length);
  imported.getText('code').insert(0, 'server import');
  external.writeDocument(room, 'main', Y.encodeStateAsUpdate(imported)); imported.destroy(); external.close();
  await Promise.all([expect(a.getByRole('textbox', { name: 'Code editor' })).toHaveValue('server import', { timeout: 10000 }), expect(b.getByRole('textbox', { name: 'Code editor' })).toHaveValue('server import', { timeout: 10000 })]);
  secondary.child.kill(); await delay(1000);
  secondary = server(replicaPort, replicaWeb, primaryWeb, redisPort, primaryPort);
  await ready(`http://127.0.0.1:${replicaPort}/`, secondary);
  await expect(b.getByTestId('connection-status')).toHaveText('Synced to local server', { timeout: process.env.GLOBAL_ADMISSION_TEST === '1' ? 30000 : 20000 });
  await a.getByRole('textbox', { name: 'Code editor' }).fill('after restart');
  await expect(b.getByRole('textbox', { name: 'Code editor' })).toHaveValue('after restart', { timeout: 10000 });
  const removed = await owner.request.post(`${base}/api/workspaces/${room}/members/remove`, { headers, data: { userId: teammate.id } });
  if (removed.status() !== 200) throw new Error(`Removal failed: ${await removed.text()}`);
  await expect(b.getByTestId('connection-status')).toHaveText('Room connection rejected', { timeout: 15000 });
  const forbidden = await member.request.get(`http://127.0.0.1:${replicaPort}/api/workspaces/${room}/files`, { headers: { Origin: `http://127.0.0.1:${replicaWeb}` } });
  if (forbidden.status() !== 404) throw new Error(`Replica allowed revoked access: ${forbidden.status()}`);
  await delay(300);
  const checkStorage = new WorkspaceStorage(directory, true, sqlite);
  const record = checkStorage.read(room); checkStorage.close();
  const document = new Y.Doc(); Y.applyUpdate(document, Buffer.from(record.documents.main, 'base64'));
  if (document.getText('code').toString() !== 'after restart') throw new Error('Shared document was not durable after replica restart.');
  document.destroy();
  main.child.kill(); await delay(1000);
  main = server(primaryPort, primaryWeb, replicaWeb, redisPort);
  await ready(`http://127.0.0.1:${primaryPort}/`, main);
  await expect(a.getByTestId('connection-status')).toHaveText('Synced to local server', { timeout: 20000 });
  await expect(a.getByRole('textbox', { name: 'Code editor' })).toHaveValue('after restart');
  console.log(`Two-server ${remote ? 'remote replica ' : ''}${sqlite ? 'SQLite ' : ''}sync, LSP completion, restart, persistence and revocation passed${process.env.TEAM_LOAD_TEST === '1' ? ' with 24 concurrent users' : ''}${process.env.GLOBAL_ADMISSION_TEST === '1' ? ' with shared connection quotas' : ''}.`);
} catch (error) {
  console.error('Primary log:', main?.logs()); console.error('Replica log:', secondary?.logs());
  throw error;
} finally {
  await browser?.close();
  for (const child of children.reverse()) if (child.exitCode === null) child.kill();
  try { execFileSync(docker, ['stop', container], { encoding: 'utf8', windowsHide: true, timeout: 10000 }); } catch { /* Already stopped. */ }
  console.log(`Cluster test data: ${directory}`);
}
