import { createHash } from 'node:crypto';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { AccessError, type Identity, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import type { EnvironmentManager } from './environments';
import { workspaceSources } from '../src/workspace/source';
import { reactCheckCommand, nodeCheckCommand, packageScriptNames, packageScriptCommand } from '../src/workspace/project-check';
import { AppDocker } from './app-docker';
import { PreviewBudget } from './preview-budget';
import { viteHandshake } from './preview-hmr';
import { PreviewAccess, previewCookie, previewRoom } from './preview-access';

type AppAsset = { status: number; type: string; body: Buffer };
type Session = { generation: string; projectId: string; runtime: 'react' | 'node'; hmr: boolean; server: Server; url: string; revision: string; start: Promise<AppView>; status: 'starting' | 'ready' | 'failed'; error: string; cache: Map<string, AppAsset>; inflight: Map<string, Promise<AppAsset>>; cacheBytes: number; budget: PreviewBudget };
export type AppView = { status: 'stopped' | 'starting' | 'ready' | 'failed'; generation?: string; projectId?: string; runtime?: 'react' | 'node'; hmr?: boolean; revision?: string; url?: string; error?: string };
const uuid = /^[a-f0-9-]{36}$/;
const fixed = { react: '19.3.1', 'react-dom': '19.3.1', vite: '8.4.0', '@vitejs/plugin-react': '6.3.0', typescript: '7.0.2' };

export class AppManager {
  private readonly sessions = new Map<string, Session>();
  private readonly hmrSockets = new Map<Duplex, { room: string; user: string; sessionHash: string; close: () => void }>();
  private readonly launching = new Set<string>();
  private readonly syncing = new Set<string>();
  private readonly previewAccess = new PreviewAccess();
  private gateway?: Server;
  private readonly timer: ReturnType<typeof setInterval>;
  constructor(private readonly workspaces: WorkspaceStore, private readonly environments: EnvironmentManager, private readonly identities: IdentityStore, private readonly webPort: number, private readonly docker = new AppDocker(), private readonly extraWebPorts: number[] = [], private readonly previewDomain?: string, private readonly publicWebOrigin?: string) {
    this.timer = setInterval(() => void this.refresh(), 750); this.timer.unref();
  }
  private async refresh() {
    for (const item of this.hmrSockets.values()) try {
      const actor = this.identities.fromHash(item.sessionHash); this.identities.require(item.room, actor.id);
      const session = this.sessions.get(item.room);
      if (!session || this.environments.status(item.room).environment?.generation !== session.generation || this.environments.status(item.room).environment?.status !== 'ready') item.close();
    } catch { item.close(); }
    for (const [room, session] of this.sessions) {
      if (session.status !== 'ready' || this.syncing.has(room) || this.view(room).status !== 'ready') continue;
      this.syncing.add(room);
      try {
        const revision = this.environments.syncAppSource(room, session.generation, this.workspaces.exportSnapshot(room));
        if (revision !== session.revision) {
          session.cache.clear(); session.cacheBytes = 0;
          await new Promise(resolve => setTimeout(resolve, 700));
          if (this.sessions.get(room) === session) session.revision = revision;
        }
        session.error = '';
      } catch (error) {
        if (this.sessions.get(room) === session) session.error = error instanceof AccessError ? error.message : 'Live update failed. Restart with saved edits.';
      } finally { this.syncing.delete(room); }
    }
  }
  view(room: string): AppView {
    const session = this.sessions.get(room);
    if (!session || this.environments.status(room).environment?.generation !== session.generation || this.environments.status(room).environment?.status !== 'ready') return { status: 'stopped' };
    return { status: session.status, generation: session.generation, projectId: session.projectId, runtime: session.runtime, hmr: session.hmr, revision: session.revision, ...(session.status === 'ready' ? { url: session.url } : {}), ...(session.error ? { error: session.error } : {}) };
  }
  publicView(room: string, sessionHash: string): AppView {
    const view = this.view(room);
    if (!this.previewDomain || view.status !== 'ready' || !view.generation) return view;
    const ticket = this.previewAccess.ticket(room, view.generation, sessionHash);
    return { ...view, url: `https://preview-${room}.${this.previewDomain}/?ticket=${ticket}` };
  }
  async listenGateway(port: number, address = '127.0.0.1'): Promise<number> {
    if (!this.previewDomain || this.gateway) throw new Error('Preview gateway is not configured.');
    const gateway = createServer((request, response) => { void this.gatewayRequest(request, response); });
    gateway.on('upgrade', (request, socket, head) => { void this.gatewayUpgrade(request, socket, head); });
    try { await new Promise<void>((resolve, reject) => { gateway.once('error', reject); gateway.listen(port, address, resolve); }); }
    catch (error) { gateway.close(); throw error; }
    this.gateway = gateway;
    const listener = gateway.address();
    if (!listener || typeof listener === 'string') throw new Error('Invalid preview gateway address.');
    return listener.port;
  }
  private gatewayContext(request: IncomingMessage) {
    const room = previewRoom(request.headers.host, this.previewDomain ?? '');
    if (!room) throw new AccessError('Invalid preview host.', 403);
    const session = this.sessions.get(room);
    if (!session || this.view(room).status !== 'ready') throw new AccessError('Preview session ended.', 410);
    return { room, session };
  }
  private previewActor(room: string, generation: string, request: IncomingMessage): Identity {
    const hash = this.previewAccess.session(previewCookie(request.headers.cookie), room, generation);
    const actor = this.identities.fromHash(hash);
    this.identities.require(room, actor.id);
    return actor;
  }
  private async gatewayRequest(request: IncomingMessage, response: ServerResponse) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new AccessError('Preview is read-only.', 405);
      const { room, session } = this.gatewayContext(request);
      const url = new URL(request.url ?? '/', 'https://preview.invalid');
      if (url.pathname === '/' && url.searchParams.has('ticket')) {
        if (request.method !== 'GET') throw new AccessError('GET required.', 405);
        const grant = this.previewAccess.exchange(url.searchParams.get('ticket') ?? '', room, session.generation);
        const actor = this.identities.fromHash(grant.sessionHash);
        this.identities.require(room, actor.id);
        response.writeHead(303, { Location: '/', 'Set-Cookie': `coderoom_preview=${grant.token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800` }).end();
        return;
      }
      const actor = this.previewActor(room, session.generation, request);
      const address = session.server.address();
      if (!address || typeof address === 'string') throw new AccessError('Preview session ended.', 410);
      request.headers.host = `127.0.0.1:${address.port}`;
      await this.serve(room, session.generation, session.server, request, response, actor);
    } catch (error) {
      const status = error instanceof AccessError ? error.status : 502;
      response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(error instanceof AccessError ? error.message : 'Preview unavailable.');
    }
  }
  private async gatewayUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    try {
      const { room, session } = this.gatewayContext(request);
      if (request.headers.origin !== `https://preview-${room}.${this.previewDomain}`) throw new AccessError('Preview origin required.', 403);
      const actor = this.previewActor(room, session.generation, request);
      const address = session.server.address();
      if (!address || typeof address === 'string') throw new AccessError('Preview session ended.', 410);
      request.headers.host = `127.0.0.1:${address.port}`;
      request.headers.origin = `http://127.0.0.1:${address.port}`;
      await this.upgrade(room, session.generation, session.server, request, socket, head, actor);
    } catch (error) {
      socket.end(`HTTP/1.1 ${error instanceof AccessError ? error.status : 502} Denied\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    }
  }
  projectInfo(room: string, projectId: unknown): { runtime: 'react' | 'node'; checkCommand: string; debugFileId?: string; scripts: string[] } {
    if (typeof projectId !== 'string' || !uuid.test(projectId)) throw new AccessError('Choose a project folder.', 400);
    const snapshot = this.workspaces.exportSnapshot(room);
    const folder = snapshot.entries.find(item => item.id === projectId && item.parentId === null && item.kind === 'folder' && !item.deleted);
    if (!folder) throw new AccessError('Choose a top-level project folder.', 400);
    const sources = workspaceSources(snapshot);
    const packageFile = sources.find(item => item.path === `${folder.name}/package.json` && item.kind === 'file');
    if (!packageFile) throw new AccessError('This folder has no package.json.', 400);
    let manifest: any;
    try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(packageFile.data)); } catch { throw new AccessError('Invalid package.json.', 400); }
    const scripts = packageScriptNames(manifest);
    if (manifest && Object.entries(fixed).every(([name, version]) => (manifest.dependencies?.[name] ?? manifest.devDependencies?.[name]) === version)) return { runtime: 'react', checkCommand: reactCheckCommand(folder.name), scripts };
    const start = manifest?.scripts?.start;
    const match = typeof start === 'string' && /^node ([A-Za-z0-9][A-Za-z0-9._/-]*\.(?:js|mjs|cjs))$/.exec(start);
    const entry = match && !match[1].split('/').some(part => part === '.' || part === '..') ? sources.find(item => item.kind === 'file' && item.path === `${folder.name}/${match[1]}`) : undefined;
    if (entry && match) return { runtime: 'node', checkCommand: nodeCheckCommand(folder.name, match[1]), debugFileId: entry.id, scripts };
    throw new AccessError('Use a React starter or a Node project with a direct node start script.', 400);
  }
  projectScript(room: string, projectId: unknown, name: unknown, generation: unknown): string {
    if (typeof name !== 'string') throw new AccessError('Choose a package script.', 400);
    if (typeof generation !== 'string') throw new AccessError('Start the matching project environment first.', 409);
    const info = this.projectInfo(room, projectId);
    if (!info.scripts.includes(name)) throw new AccessError('Package script changed or is unavailable. Refresh the project.', 409);
    const snapshot = this.workspaces.exportSnapshot(room), sources = workspaceSources(snapshot);
    const hash = createHash('sha256');
    for (const item of [...sources].sort((a, b) => a.path.localeCompare(b.path))) hash.update(JSON.stringify([item.path, item.kind, createHash('sha256').update(item.data).digest('hex')]));
    if (hash.digest('hex') !== this.environments.execution(room, generation).sourceHash || this.environments.status(room).environment?.runtime !== info.runtime) throw new AccessError('Saved project files changed after the environment started. Restart the matching environment first.', 409);
    const folder = snapshot.entries.find(item => item.id === projectId)!.name;
    const packageFile = sources.find(item => item.path === `${folder}/package.json` && item.kind === 'file');
    let starterReactBuild = false;
    if (info.runtime === 'react' && name === 'build' && packageFile) {
      const manifest = JSON.parse(new TextDecoder().decode(packageFile.data));
      starterReactBuild = manifest.scripts?.build === 'tsc --noEmit && vite build';
    }
    return packageScriptCommand(folder, name, starterReactBuild);
  }
  private source(room: string, projectId: unknown, generation: string, runtime: 'react' | 'node') {
    if (typeof projectId !== 'string' || !uuid.test(projectId)) throw new AccessError('Choose a React project folder.', 400);
    const snapshot = this.workspaces.exportSnapshot(room);
    const sources = workspaceSources(snapshot);
    const hash = createHash('sha256');
    for (const item of [...sources].sort((a, b) => a.path.localeCompare(b.path))) hash.update(JSON.stringify([item.path, item.kind, createHash('sha256').update(item.data).digest('hex')]));
    if (hash.digest('hex') !== this.environments.execution(room, generation).sourceHash) throw new AccessError('Shared files changed after the environment started. Stop and restart it to include the latest files.', 409);
    const folder = snapshot.entries.find(item => item.id === projectId && item.parentId === null && item.kind === 'folder' && !item.deleted);
    if (!folder) throw new AccessError('Choose a top-level React project folder.', 400);
    const packageFile = sources.find(item => item.path === `${folder.name}/package.json` && item.kind === 'file');
    if (!packageFile) throw new AccessError('This folder has no package.json.', 400);
    let manifest: any;
    try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(packageFile.data)); } catch { throw new AccessError('Invalid React package.json.', 400); }
    if (runtime === 'react') {
      for (const [name, version] of Object.entries(fixed)) if ((manifest.dependencies?.[name] ?? manifest.devDependencies?.[name]) !== version) throw new AccessError('This project needs the fixed React/Vite starter dependencies. Create a React starter or restore its pinned versions.', 400);
      const config = sources.find(item => item.path === `${folder.name}/vite.config.ts` && item.kind === 'file');
      const hmr = !config || !/\bhmr\s*:\s*false\b/.test(new TextDecoder().decode(config.data));
      return { folder: folder.name, entry: undefined, hmr };
    }
    const start = manifest.scripts?.start;
    const match = typeof start === 'string' && /^node ([A-Za-z0-9][A-Za-z0-9._/-]*\.(?:js|mjs|cjs))$/.exec(start);
    if (!match || match[1].split('/').some(part => part === '.' || part === '..') || !sources.some(item => item.kind === 'file' && item.path === `${folder.name}/${match[1]}`)) throw new AccessError('Node preview needs a start script like "node src/server.js" and that file in the saved project.', 400);
    return { folder: folder.name, entry: match[1], hmr: false };
  }
  private async serve(room: string, generation: string, server: Server, request: IncomingMessage, response: ServerResponse, previewActor?: Identity) {
    response.setHeader('Cache-Control', 'no-store'); response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new AccessError('Preview is read-only.', 405);
      const actor = previewActor ?? this.identities.fromCookie(request.headers.cookie); this.identities.require(room, actor.id);
      const session = this.sessions.get(room);
      const environment = this.environments.status(room).environment;
      if (!session || session.server !== server || session.generation !== generation || environment?.runtime !== session.runtime || environment.status !== 'ready' || environment.generation !== generation) throw new AccessError('Preview session ended.', 410);
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host ?? '')) throw new AccessError('Invalid preview host.', 403);
      session.budget.charge(actor.id);
      const path = request.url ?? '/';
      const target = this.environments.execution(room, generation);
      const revision = session.revision;
      let result = session.cache.get(path);
      if (!result) {
        let pending = session.inflight.get(path);
        if (!pending) {
          const release = session.budget.acquireFetch(actor.id);
          pending = (async () => {
            try { return await this.docker.fetch(target.name, target.instance, path); }
            catch { await new Promise(resolve => setTimeout(resolve, 150)); return this.docker.fetch(target.name, target.instance, path); }
            finally { release(); }
          })();
          session.inflight.set(path, pending);
          void pending.finally(() => { if (session.inflight.get(path) === pending) session.inflight.delete(path); }).catch(() => {});
        }
        result = await pending;
        if (revision === session.revision && result.status === 200 && result.body.length + session.cacheBytes <= 16 * 1024 * 1024) { session.cache.set(path, result); session.cacheBytes += result.body.length; }
      }
      // The preview is a distinct origin and the iframe cannot navigate its parent.
      response.setHeader('Content-Type', result.type);
      response.setHeader('Content-Length', result.body.length);
      if (result.type.startsWith('text/html')) response.setHeader('Content-Security-Policy', `default-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:${port} ws://localhost:${port}${this.previewDomain ? ` wss://preview-${room}.${this.previewDomain}` : ''}; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors ${[this.webPort, ...this.extraWebPorts].flatMap(value => [`http://127.0.0.1:${value}`, `http://localhost:${value}`]).concat(this.publicWebOrigin ?? []).join(' ')}`);
      response.writeHead(result.status).end(request.method === 'HEAD' ? undefined : result.body);
    } catch (error) {
      const status = error instanceof AccessError ? error.status : 502;
      response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(status === 502 ? 'App preview unavailable.' : error instanceof Error ? error.message : 'Preview denied.');
    }
  }
  private async upgrade(room: string, generation: string, server: Server, request: IncomingMessage, socket: Duplex, head: Buffer, previewActor?: Identity) {
    const reject = (status: number) => { if (!socket.destroyed) socket.end(`HTTP/1.1 ${status} Denied\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
    try {
      const address = server.address(); const port = typeof address === 'object' && address ? address.port : 0;
      const handshake = viteHandshake(request, port);
      const actor = previewActor ?? this.identities.fromCookie(request.headers.cookie); this.identities.require(room, actor.id);
      const session = this.sessions.get(room), environment = this.environments.status(room).environment;
      if (!session || session.server !== server || session.generation !== generation || session.runtime !== 'react' || !session.hmr || session.status !== 'ready' || environment?.generation !== generation || environment.status !== 'ready') throw new AccessError('React HMR is not ready.', 410);
      if ([...this.hmrSockets.values()].filter(item => item.room === room).length >= 8 || [...this.hmrSockets.values()].filter(item => item.room === room && item.user === actor.id).length >= 2) throw new AccessError('Too many live preview connections.', 429);
      session.budget.charge(actor.id);
      const target = this.environments.execution(room, generation);
      const child = await this.docker.hmr(target.name, target.instance);
      if (socket.destroyed || this.sessions.get(room) !== session) { child.kill(); return; }
      let closed = false;
      const close = () => { if (closed) return; closed = true; this.hmrSockets.delete(socket); child.stdin.destroy(); child.kill(); socket.destroy(); };
      this.hmrSockets.set(socket, { room, user: actor.id, sessionHash: actor.sessionHash, close });
      socket.once('close', close); child.once('close', close); child.once('error', close);
      // Docker Desktop can abort a pipe while the browser closes its HMR socket.
      // Every stream in the bridge needs an error listener or Node exits the host.
      socket.on('error', close);
      child.stdin.on('error', close);
      child.stdout.on('error', close);
      child.stderr.on('error', close);
      child.stderr.resume();
      child.stdin.write(handshake);
      if (head.length) child.stdin.write(head);
      socket.pipe(child.stdin); child.stdout.pipe(socket);
    } catch (error) { reject(error instanceof AccessError ? error.status : 502); }
  }
  private closeHmr(room: string) { for (const item of this.hmrSockets.values()) if (item.room === room) item.close(); }
  revoke(filter: { sessionHash?: string; room?: string; userId?: string }) {
    this.previewAccess.revoke(filter);
    for (const item of this.hmrSockets.values()) if ((!filter.room || item.room === filter.room) && (!filter.userId || item.user === filter.userId) && (!filter.sessionHash || item.sessionHash === filter.sessionHash)) item.close();
  }
  private async listen(room: string, generation: string): Promise<{ server: Server; url: string }> {
    const server = createServer((request, response) => { void this.serve(room, generation, server, request, response); });
    server.on('upgrade', (request, socket, head) => { void this.upgrade(room, generation, server, request, socket, head); });
    try { await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); }); }
    catch (error) { server.close(); throw error; }
    const address = server.address();
    if (!address || typeof address === 'string') { server.close(); throw new Error('Invalid preview address.'); }
    return { server, url: `http://127.0.0.1:${address.port}/` };
  }
  async start(room: string, generation: unknown, projectId: unknown): Promise<AppView> {
    if (typeof generation !== 'string' || !uuid.test(generation)) throw new AccessError('Start the React environment first.', 400);
    const runtime = this.environments.status(room).environment?.runtime;
    if (runtime !== 'react' && runtime !== 'node') throw new AccessError('Choose a React or Node environment runtime.', 409);
    const target = this.environments.execution(room, generation);
    const { folder, entry, hmr } = this.source(room, projectId, generation, runtime);
    const prior = this.sessions.get(room);
    if (prior && prior.generation === generation) {
      if (prior.projectId !== projectId) throw new AccessError('Stop the environment before switching React projects.', 409);
      return prior.start;
    }
    if (this.launching.has(room)) throw new AccessError('App startup is already in progress. Retry after status refresh.', 409);
    this.launching.add(room);
    let server: Server, url: string;
    try { ({ server, url } = await this.listen(room, generation)); }
    finally { this.launching.delete(room); }
    if (prior) { this.closeHmr(room); prior.server.close(); this.sessions.delete(room); }
    const session: Session = { generation, projectId: projectId as string, runtime, hmr, server, url, revision: target.sourceHash, status: 'starting', error: '', start: Promise.resolve({ status: 'starting' }), cache: new Map(), inflight: new Map(), cacheBytes: 0, budget: new PreviewBudget() };
    this.sessions.set(room, session);
    session.start = (async () => {
      try {
        // A retry after an uncertain response checks an existing process first.
        let ready = false;
        try { ready = (await this.docker.fetch(target.name, target.instance, '/')).status === 200; } catch { /* Not listening yet. */ }
        if (!ready) await this.docker.start(target.name, target.instance, folder, entry);
        for (let attempt = 0; attempt < 30 && !ready; attempt++) {
          if (this.environments.status(room).environment?.generation !== generation) throw new Error('Environment changed while starting the app.');
          await new Promise(resolve => setTimeout(resolve, 350));
          try { ready = (await this.docker.fetch(target.name, target.instance, '/')).status === 200; } catch { /* Continue readiness polling. */ }
        }
        if (!ready) throw new Error('App did not start. Check app logs and restart the environment.');
        session.status = 'ready'; return this.view(room);
      } catch (error) { session.status = 'failed'; session.error = error instanceof Error ? error.message : 'App failed to start.'; return this.view(room); }
    })();
    return session.start;
  }
  async logs(room: string) {
    const session = this.sessions.get(room);
    if (!session || this.environments.status(room).environment?.generation !== session.generation) throw new AccessError('App not started.', 404);
    const target = this.environments.execution(room, session.generation);
    return this.docker.logs(target.name, target.instance);
  }
  shutdown() { clearInterval(this.timer); this.gateway?.close(); for (const item of this.hmrSockets.values()) item.close(); for (const session of this.sessions.values()) session.server.close(); this.sessions.clear(); }
}
