import { expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import { initialTree } from './files';

it('serves the same imported workspace after an abrupt server process restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'coderoom-restart-'));
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  const port = address.port; await new Promise<void>(resolve => probe.close(() => resolve()));
  let child: ChildProcess | undefined;
  let output = '';
  const endpoint = `http://127.0.0.1:${port}`;
  const headers = { Origin: 'http://127.0.0.1:5174', 'Content-Type': 'application/json' };
  async function start() {
    child = spawn(process.execPath, ['--import', 'tsx', 'server/collaboration.ts'], {
      cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, COLLABORATION_PORT: String(port), COLLABORATION_WEB_PORT: '5174', WORKSPACE_DATA_DIR: directory, COLLABORATION_TEST_LEGACY: '1' },
    });
    child.stdout?.on('data', data => { output = (output + data).slice(-4000); });
    child.stderr?.on('data', data => { output = (output + data).slice(-4000); });
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error(`Test server exited: ${output}`);
      try { if ((await fetch(endpoint)).ok) return; } catch { /* Wait for this owned process only. */ }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Test server did not start: ${output}`);
  }
  async function stop() {
    if (!child || child.exitCode !== null) return;
    const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
  }
  try {
    await start();
    const response = await fetch(`${endpoint}/api/workspaces`, { method: 'POST', headers, body: JSON.stringify({ entries: initialTree().entries, contents: { main: 'survives process restart' } }) });
    expect(response.status).toBe(201);
    const { room } = await response.json() as { room: string };
    const renamed = await fetch(`${endpoint}/api/workspaces/${room}/files`, { method: 'POST', headers, body: JSON.stringify({ version: 1, operation: { type: 'rename', id: 'main', name: 'persisted.ts' } }) });
    expect(renamed.status).toBe(200);
    const named = await fetch(`${endpoint}/api/workspaces/${room}/name`, { method: 'POST', headers, body: JSON.stringify({ version: 0, name: 'Restart project' }) });
    expect(named.status).toBe(200);
    await stop();
    await start();
    const restored = await (await fetch(`${endpoint}/api/workspaces/${room}/files`, { headers })).json();
    expect(restored.version).toBe(2);
    expect(restored.entries[0].name).toBe('persisted.ts');
    expect(restored.workspace.name).toBe('Restart project');
    const catalog = await (await fetch(`${endpoint}/api/workspaces`, { headers })).json();
    expect(catalog.workspaces).toEqual([expect.objectContaining({ room, name: 'Restart project', fileCount: 1 })]);
    const record = JSON.parse(readFileSync(join(directory, `${room}.json`), 'utf8'));
    const doc = new Y.Doc(); Y.applyUpdate(doc, Buffer.from(record.documents.main, 'base64'));
    expect(doc.getText('code').toString()).toBe('survives process restart'); doc.destroy();
  } finally {
    await stop(); rmSync(directory, { recursive: true, force: true });
  }
}, 30000);
