import { expect, it } from 'vitest';
import { createServer, request as httpRequest } from 'node:http';
import { AppManager } from './app-manager';
import { PreviewBudget } from './preview-budget';
import type { AppDocker } from './app-docker';
import type { EnvironmentManager } from './environments';
import type { IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';

it('exchanges a one-use preview ticket for a revocable host-only session', async () => {
  const room = 'room-one', generation = 'generation';
  let revoked = false;
  const identities = {
    fromHash: (hash: string) => { if (hash !== 'session' || revoked) throw Error('Session ended'); return { id: 'owner', sessionHash: hash }; },
    fromCookie: () => { throw Error('Editor cookies must not be used on the public preview host'); },
    require: () => { if (revoked) throw Error('Access ended'); },
  } as unknown as IdentityStore;
  const environments = { status: () => ({ environment: { generation, runtime: 'node', status: 'ready' } }), execution: () => ({ name: 'test', instance: 'test' }), syncAppSource: () => 'v1' } as unknown as EnvironmentManager;
  const docker = { fetch: async () => ({ status: 200, type: 'text/plain', body: Buffer.from('preview ok') }) } as unknown as AppDocker;
  const manager = new AppManager({ exportSnapshot: () => ({}) } as unknown as WorkspaceStore, environments, identities, 5173, docker, [], 'example.com', 'https://ide.example.com');
  const internals = manager as unknown as { sessions: Map<string, unknown> };
  const server = createServer();
  const send = (port: number, path: string, cookie?: string, host = 'preview-room-one.example.com') => new Promise<{ status: number; headers: Record<string, any>; body: string }>((resolve, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port, path, headers: { Host: host, ...(cookie ? { Cookie: cookie } : {}) } }, response => {
      const parts: Buffer[] = []; response.on('data', part => parts.push(Buffer.from(part)));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(parts).toString() }));
    });
    request.on('error', reject); request.end();
  });
  const upgrade = (port: number, cookie?: string, origin = 'https://preview-room-one.example.com') => new Promise<number>((resolve, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port, path: '/', headers: { Host: 'preview-room-one.example.com', Connection: 'Upgrade', Upgrade: 'websocket', Origin: origin, ...(cookie ? { Cookie: cookie } : {}) } }, response => {
      response.resume(); resolve(response.statusCode ?? 0);
    });
    request.on('upgrade', (_response, socket) => { socket.destroy(); resolve(101); });
    request.on('error', reject); request.end();
  });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); if (!address || typeof address === 'string') throw Error('No local preview port');
    internals.sessions.set(room, { generation, projectId: 'project', runtime: 'node', hmr: false, server, url: `http://127.0.0.1:${address.port}/`, revision: 'v1', status: 'ready', start: Promise.resolve({ status: 'ready' }), cache: new Map(), inflight: new Map(), cacheBytes: 0, budget: new PreviewBudget() });
    const gatewayPort = await manager.listenGateway(0);
    const view = manager.publicView(room, 'session');
    const ticket = new URL(view.url!).searchParams.get('ticket');
    expect(ticket).toBeTruthy();
    expect((await send(gatewayPort, '/')).status).toBe(403);
    expect((await send(gatewayPort, `/?ticket=${ticket}`, undefined, 'preview-room-one.example.com.evil')).status).toBe(403);
    const opened = await send(gatewayPort, `/?ticket=${ticket}`);
    expect(opened.status).toBe(303);
    expect(opened.headers.location).toBe('/');
    expect(opened.headers['set-cookie']?.[0]).toContain('HttpOnly; Secure; SameSite=Strict');
    const cookie = opened.headers['set-cookie']?.[0].split(';')[0];
    expect((await send(gatewayPort, '/', cookie)).body).toBe('preview ok');
    expect(await upgrade(gatewayPort)).toBe(403);
    expect(await upgrade(gatewayPort, cookie, 'https://untrusted.example.com')).toBe(403);
    expect((await send(gatewayPort, `/?ticket=${ticket}`)).status).toBe(403);
    manager.revoke({ room });
    expect((await send(gatewayPort, '/', cookie)).status).toBe(403);
    revoked = true;
  } finally {
    await new Promise<void>(resolve => { server.once('close', resolve); manager.shutdown(); });
  }
});
