import { createHash } from 'node:crypto';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import type { EnvironmentManager } from './environments';
import { workspaceSources } from '../src/workspace/source';
import { reactCheckCommand, nodeCheckCommand } from '../src/workspace/project-check';
import { AppDocker } from './app-docker';
import { PreviewBudget } from './preview-budget';

type AppAsset = { status: number; type: string; body: Buffer };
type Session = { generation: string; projectId: string; runtime: 'react' | 'node'; server: Server; url: string; revision: string; start: Promise<AppView>; status: 'starting' | 'ready' | 'failed'; error: string; cache: Map<string, AppAsset>; inflight: Map<string, Promise<AppAsset>>; cacheBytes: number; budget: PreviewBudget };
export type AppView = { status: 'stopped' | 'starting' | 'ready' | 'failed'; generation?: string; projectId?: string; runtime?: 'react' | 'node'; revision?: string; url?: string; error?: string };
const uuid = /^[a-f0-9-]{36}$/;
const fixed = { react: '19.3.1', 'react-dom': '19.3.1', vite: '8.4.0', '@vitejs/plugin-react': '6.3.0', typescript: '7.0.2' };

export class AppManager {
  private readonly sessions = new Map<string, Session>();
  private readonly launching = new Set<string>();
  private readonly syncing = new Set<string>();
  private readonly timer: ReturnType<typeof setInterval>;
  constructor(private readonly workspaces: WorkspaceStore, private readonly environments: EnvironmentManager, private readonly identities: IdentityStore, private readonly webPort: number, private readonly docker = new AppDocker()) {
    this.timer = setInterval(() => void this.refresh(), 750); this.timer.unref();
  }
  private async refresh() {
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
    return { status: session.status, generation: session.generation, projectId: session.projectId, runtime: session.runtime, revision: session.revision, ...(session.status === 'ready' ? { url: session.url } : {}), ...(session.error ? { error: session.error } : {}) };
  }
  projectInfo(room: string, projectId: unknown): { runtime: 'react' | 'node'; checkCommand: string } {
    if (typeof projectId !== 'string' || !uuid.test(projectId)) throw new AccessError('Choose a project folder.', 400);
    const snapshot = this.workspaces.exportSnapshot(room);
    const folder = snapshot.entries.find(item => item.id === projectId && item.parentId === null && item.kind === 'folder' && !item.deleted);
    if (!folder) throw new AccessError('Choose a top-level project folder.', 400);
    const sources = workspaceSources(snapshot);
    const packageFile = sources.find(item => item.path === `${folder.name}/package.json` && item.kind === 'file');
    if (!packageFile) throw new AccessError('This folder has no package.json.', 400);
    let manifest: any;
    try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(packageFile.data)); } catch { throw new AccessError('Invalid package.json.', 400); }
    if (manifest && Object.entries(fixed).every(([name, version]) => (manifest.dependencies?.[name] ?? manifest.devDependencies?.[name]) === version)) return { runtime: 'react', checkCommand: reactCheckCommand(folder.name) };
    const start = manifest?.scripts?.start;
    const match = typeof start === 'string' && /^node ([A-Za-z0-9][A-Za-z0-9._/-]*\.(?:js|mjs|cjs))$/.exec(start);
    if (match && !match[1].split('/').some(part => part === '.' || part === '..') && sources.some(item => item.kind === 'file' && item.path === `${folder.name}/${match[1]}`)) return { runtime: 'node', checkCommand: nodeCheckCommand(folder.name, match[1]) };
    throw new AccessError('Use a React starter or a Node project with a direct node start script.', 400);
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
      return { folder: folder.name, entry: undefined };
    }
    const start = manifest.scripts?.start;
    const match = typeof start === 'string' && /^node ([A-Za-z0-9][A-Za-z0-9._/-]*\.(?:js|mjs|cjs))$/.exec(start);
    if (!match || match[1].split('/').some(part => part === '.' || part === '..') || !sources.some(item => item.kind === 'file' && item.path === `${folder.name}/${match[1]}`)) throw new AccessError('Node preview needs a start script like "node src/server.js" and that file in the saved project.', 400);
    return { folder: folder.name, entry: match[1] };
  }
  private async serve(room: string, generation: string, server: Server, request: IncomingMessage, response: ServerResponse) {
    response.setHeader('Cache-Control', 'no-store'); response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new AccessError('Preview is read-only.', 405);
      const actor = this.identities.fromCookie(request.headers.cookie); this.identities.require(room, actor.id);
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
      if (result.type.startsWith('text/html')) response.setHeader('Content-Security-Policy', `default-src 'self' data: blob:; connect-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors http://127.0.0.1:${this.webPort} http://localhost:${this.webPort}`);
      response.writeHead(result.status).end(request.method === 'HEAD' ? undefined : result.body);
    } catch (error) {
      const status = error instanceof AccessError ? error.status : 502;
      response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(status === 502 ? 'App preview unavailable.' : error instanceof Error ? error.message : 'Preview denied.');
    }
  }
  private async listen(room: string, generation: string): Promise<{ server: Server; url: string }> {
    const server = createServer((request, response) => { void this.serve(room, generation, server, request, response); });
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
    const { folder, entry } = this.source(room, projectId, generation, runtime);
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
    if (prior) { prior.server.close(); this.sessions.delete(room); }
    const session: Session = { generation, projectId: projectId as string, runtime, server, url, revision: target.sourceHash, status: 'starting', error: '', start: Promise.resolve({ status: 'starting' }), cache: new Map(), inflight: new Map(), cacheBytes: 0, budget: new PreviewBudget() };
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
  shutdown() { clearInterval(this.timer); for (const session of this.sessions.values()) session.server.close(); this.sessions.clear(); }
}
