import { createServer, request as httpRequest } from 'node:http';
import { afterEach, expect, test } from 'vitest';
import { WorkspaceWorkerProxy } from './workspace-worker-proxy';
import type { WorkspaceWorkerRegistry } from './workspace-worker-registry';
import type { IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';

const servers: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => { for (const item of servers.splice(0).reverse()) await item.close(); });

test('preview upgrades reach the assigned worker and early client close does not break later routing', async () => {
  const worker = createServer((_request, response) => response.end('preview worker'));
  const sockets = new Set<import('node:net').Socket>();
  worker.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  worker.on('upgrade', (_request, socket) => {
    socket.on('error', () => socket.destroy());
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.on('data', data => socket.write(data));
  });
  await new Promise<void>(done => worker.listen(0, '127.0.0.1', done));
  servers.push({ close: () => new Promise<void>(done => { for (const socket of sockets) socket.destroy(); worker.close(() => done()); }) });
  const address = worker.address(); if (!address || typeof address === 'string') throw new Error('Missing test listener.');
  const registry = { assigned: async () => ({ id: 'worker', control: new URL('http://127.0.0.1:1/'), preview: new URL(`http://127.0.0.1:${address.port}/`) }) } as unknown as WorkspaceWorkerRegistry;
  const proxy = new WorkspaceWorkerProxy(registry, 'unused', {} as IdentityStore, {} as WorkspaceStore, 'example.test');
  const port = await proxy.listenPreview(0); if (!port) throw new Error('Missing preview proxy listener.');
  servers.push({ close: () => proxy.shutdown() });
  const upgraded = await new Promise<number>((done, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port, path: '/', headers: { Host: 'preview-room-one.example.test', Connection: 'Upgrade', Upgrade: 'websocket' } }, response => { response.resume(); done(response.statusCode ?? 0); });
    request.on('upgrade', (response, socket) => { const status = response.statusCode ?? 0; socket.destroy(); done(status); });
    request.once('error', reject); request.end();
  });
  expect(upgraded).toBe(101);
  const next = await new Promise<{ status: number; body: string }>((done, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port, path: '/', headers: { Host: 'preview-room-one.example.test' } }, response => {
      const parts: Buffer[] = []; response.on('data', part => parts.push(part)); response.on('end', () => done({ status: response.statusCode ?? 0, body: Buffer.concat(parts).toString() }));
    }); request.once('error', reject); request.end();
  });
  expect(next).toEqual({ status: 200, body: 'preview worker' });
});

test('runtime import is prepared on the worker and committed by the primary', async () => {
  const called: string[] = [], snapshot = { entries: [], contents: {} };
  const worker = createServer((request, response) => {
    called.push(request.url ?? '');
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(request.url?.endsWith('/import-plan') ? { snapshot } : { environment: null }));
  });
  await new Promise<void>(done => worker.listen(0, '127.0.0.1', done));
  servers.push({ close: () => new Promise<void>(done => worker.close(() => done())) });
  const address = worker.address(); if (!address || typeof address === 'string') throw new Error('Missing worker listener.');
  const registry = { allocate: async () => ({ id: 'worker', control: new URL(`http://127.0.0.1:${address.port}/`) }) } as unknown as WorkspaceWorkerRegistry;
  const identities = { fromCookie: () => ({ id: 'owner', sessionHash: 'session' }), require: () => {} } as unknown as IdentityStore;
  const applied: unknown[] = [];
  const workspaces = { importRuntime: (_room: string, value: unknown) => { applied.push(value); } } as unknown as WorkspaceStore;
  const proxy = new WorkspaceWorkerProxy(registry, 'secret', identities, workspaces);
  const primary = createServer((request, response) => {
    void proxy.request(request, response, { live: () => undefined, removed: () => {} }).catch(error => response.writeHead(500).end(String(error)));
  });
  await new Promise<void>(done => primary.listen(0, '127.0.0.1', done));
  servers.push({ close: () => new Promise<void>(done => primary.close(() => done())) });
  const listener = primary.address(); if (!listener || typeof listener === 'string') throw new Error('Missing primary listener.');
  const result = await new Promise<{ status: number; body: string }>((done, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port: listener.port, path: '/api/workspaces/room-one/environment/import', method: 'POST', headers: { Cookie: 'test', 'Content-Type': 'application/json' } }, response => {
      const parts: Buffer[] = []; response.on('data', part => parts.push(part)); response.on('end', () => done({ status: response.statusCode ?? 0, body: Buffer.concat(parts).toString() }));
    }); request.once('error', reject); request.end(JSON.stringify({ generation: 'generation', revision: 'revision', choices: [] }));
  });
  expect(result.status).toBe(200);
  expect(applied).toEqual([snapshot]);
  expect(called).toEqual(['/api/workspaces/room-one/environment/import-plan', '/api/workspaces/room-one/environment/discard']);
});
