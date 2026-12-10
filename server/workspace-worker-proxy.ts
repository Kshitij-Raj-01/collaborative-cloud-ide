import { request as httpRequest, createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import type * as Y from 'yjs';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import { WorkspaceWorkerRegistry } from './workspace-worker-registry';
import { previewRoom } from './preview-access';

const pathPattern = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/(environment|commands|app)(?:\/|$)/;
const maxBody = 2 * 1024 * 1024;

async function bodyOf(request: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = []; let size = 0;
  for await (const part of request) { size += part.length; if (size > maxBody) throw new AccessError('Workspace worker request too large.', 413); parts.push(Buffer.from(part)); }
  return Buffer.concat(parts);
}

export class WorkspaceWorkerProxy {
  private gateway?: Server;
  private readonly upgradeSockets = new Set<Duplex>();
  constructor(private readonly registry: WorkspaceWorkerRegistry, private readonly secret: string, private readonly identities: IdentityStore, private readonly workspaces: WorkspaceStore, private readonly previewDomain?: string) {}
  private async upstream(room: string, path: string, method: string, cookie: string | undefined, body?: Buffer, contentType?: string): Promise<Response> {
    const worker = await this.registry.allocate(room);
    const requested = new URL(path, 'http://coderoom.invalid');
    const target = new URL(worker.control);
    target.pathname = requested.pathname; target.search = requested.search;
    try {
      return await fetch(target, { method, redirect: 'manual', headers: { 'x-coderoom-worker-secret': this.secret, ...(cookie ? { cookie } : {}), ...(contentType ? { 'content-type': contentType } : {}) }, ...(body ? { body: body.toString('utf8') } : {}), signal: AbortSignal.timeout(60000) });
    } catch { throw new AccessError('Workspace worker is unavailable. Retry shortly.', 503); }
  }
  async request(request: IncomingMessage, response: ServerResponse, collaboration: { live: (room: string, id: string) => Y.Doc | undefined; removed: (room: string, id: string) => void }): Promise<boolean> {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    const match = pathPattern.exec(path); if (!match) return false;
    const room = match[1], actor = this.identities.fromCookie(request.headers.cookie);
    this.identities.require(room, actor.id, request.method !== 'GET' || path.endsWith('/environment/changes') || path.endsWith('/environment/file') || path.endsWith('/environment/download'));
    const payload = request.method === 'GET' || request.method === 'HEAD' ? undefined : await bodyOf(request);
    const contentType = request.headers['content-type'];
    let parsed: Record<string, unknown> | undefined;
    if (payload?.length && contentType?.startsWith('application/json')) {
      try { parsed = JSON.parse(payload.toString('utf8')); } catch { throw new AccessError('Invalid JSON.', 400); }
    }
    if (request.method === 'POST') {
      const action = path.endsWith('/environment/start') ? 'environment.start_requested' : path.endsWith('/environment/stop') ? 'environment.stop_requested' : path.endsWith('/environment/resume') ? 'environment.resume_requested' : path.endsWith('/app/start') ? 'app.start_requested' : path.endsWith('/commands') ? 'command.start_requested' : undefined;
      if (action) this.identities.recordAudit(room, actor, action, action === 'app.start_requested' ? parsed?.generation : parsed?.requestId);
    }
    if (path.endsWith('/environment/import') && request.method === 'POST') {
      const plan = await this.upstream(room, request.url!.replace('/environment/import', '/environment/import-plan'), 'POST', request.headers.cookie, payload, contentType);
      const result = await plan.json() as { snapshot?: unknown; error?: string };
      if (!plan.ok) throw new AccessError(result.error ?? 'Runtime import could not be prepared.', plan.status);
      this.workspaces.importRuntime(room, result.snapshot as Parameters<WorkspaceStore['importRuntime']>[1], id => collaboration.live(room, id), id => collaboration.removed(room, id));
      const discard = await this.upstream(room, `/api/workspaces/${room}/environment/discard`, 'POST', request.headers.cookie, Buffer.from(JSON.stringify({ generation: parsed?.generation })), 'application/json');
      const output = await discard.text();
      response.writeHead(discard.status, { 'Content-Type': 'application/json' }).end(output); return true;
    }
    const upstream = await this.upstream(room, request.url ?? '/', request.method ?? 'GET', request.headers.cookie, payload, contentType);
    response.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json', ...(upstream.headers.get('content-disposition') ? { 'Content-Disposition': upstream.headers.get('content-disposition')! } : {}) });
    response.end(Buffer.from(await upstream.arrayBuffer())); return true;
  }
  async revoke(filter: { room?: string; userId?: string; sessionHash?: string }) {
    const workers = await this.registry.workers();
    await Promise.allSettled(workers.map(async worker => {
      await fetch(new URL('/internal/revoke', worker.control), { method: 'POST', headers: { 'x-coderoom-worker-secret': this.secret, 'content-type': 'application/json' }, body: JSON.stringify(filter), signal: AbortSignal.timeout(3000) });
    }));
  }
  async listenPreview(port: number) {
    if (!this.previewDomain) return;
    const gateway = createServer((request, response) => { void this.forwardPreview(request, response); });
    gateway.on('upgrade', (request, socket, head) => { void this.forwardUpgrade(request, socket, head); });
    await new Promise<void>((done, reject) => { gateway.once('error', reject); gateway.listen(port, '127.0.0.1', done); });
    this.gateway = gateway;
    const address = gateway.address();
    if (!address || typeof address === 'string') throw new Error('Invalid worker preview gateway address.');
    return address.port;
  }
  async shutdown() { for (const socket of this.upgradeSockets) socket.destroy(); if (this.gateway) await new Promise<void>(done => this.gateway!.close(() => done())); }
  private room(request: IncomingMessage) {
    const room = previewRoom(request.headers.host, this.previewDomain ?? '');
    if (!room) throw new AccessError('Invalid preview host.', 403);
    return room;
  }
  private async forwardPreview(request: IncomingMessage, response: ServerResponse) {
    try {
      const worker = await this.registry.assigned(this.room(request));
      if (!worker?.preview) throw new AccessError('App preview is unavailable.', 503);
      const upstream = httpRequest({ hostname: worker.preview.hostname, port: worker.preview.port, path: request.url, method: request.method, headers: request.headers, timeout: 15000 }, result => {
        response.writeHead(result.statusCode ?? 502, result.headers); result.pipe(response);
      });
      upstream.once('error', () => { if (!response.headersSent) response.writeHead(502); response.end(); });
      upstream.once('timeout', () => upstream.destroy()); request.pipe(upstream);
    } catch (error) { response.writeHead(error instanceof AccessError ? error.status : 503).end('App preview unavailable.'); }
  }
  private async forwardUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    try {
      const worker = await this.registry.assigned(this.room(request));
      if (!worker?.preview) throw new AccessError('App preview is unavailable.', 503);
      const upstream = httpRequest({ hostname: worker.preview.hostname, port: worker.preview.port, path: request.url, method: request.method, headers: request.headers, timeout: 15000 });
      upstream.on('upgrade', (reply, remote, first) => {
        this.upgradeSockets.add(socket); this.upgradeSockets.add(remote);
        const close = () => { socket.destroy(); remote.destroy(); };
        socket.once('error', close); remote.once('error', close);
        socket.once('close', () => { this.upgradeSockets.delete(socket); remote.destroy(); });
        remote.once('close', () => { this.upgradeSockets.delete(remote); socket.destroy(); });
        socket.write(`HTTP/1.1 ${reply.statusCode ?? 101} Switching Protocols\r\n${Object.entries(reply.headers).map(([key, value]) => `${key}: ${value}`).join('\r\n')}\r\n\r\n`);
        if (first.length) socket.write(first); if (head.length) remote.write(head);
        remote.pipe(socket); socket.pipe(remote);
      });
      upstream.on('response', reply => { socket.end(`HTTP/1.1 ${reply.statusCode ?? 502} Denied\r\nConnection: close\r\n\r\n`); reply.resume(); });
      socket.once('error', () => upstream.destroy()); socket.once('close', () => upstream.destroy());
      upstream.once('error', () => socket.destroy()); upstream.once('timeout', () => upstream.destroy()); upstream.end();
    } catch { socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); }
  }
}
