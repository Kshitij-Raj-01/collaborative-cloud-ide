import type * as Y from 'yjs';
import { workspaceZip } from '../src/workspace/archive';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import type { EnvironmentManager } from './environments';
import { semanticConflictReview, autoSemanticMerge } from './semantic-conflict';

export async function environmentRequest(request: IncomingMessage, response: ServerResponse, store: WorkspaceStore, environments: EnvironmentManager, identities: IdentityStore | undefined, collaboration?: { live: (room: string, id: string) => Y.Doc | undefined; removed: (room: string, id: string) => void }): Promise<boolean> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const match = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/environment(?:\/(start|stop|resume|changes|import|discard|download|file))?$/.exec(url.pathname);
  if (!match) return false;
  if (!identities) throw new AccessError('Sign in to use workspace environments.');
  const actor = identities.fromCookie(request.headers.cookie); const room = match[1]; identities.require(room, actor.id, request.method !== 'GET');
  if (request.method === 'GET' && !match[2]) { response.end(JSON.stringify({ ...environments.status(room), owner: identities.role(room, actor.id) === 'owner' })); return true; }
  if (['changes', 'download','file'].includes(match[2] ?? '')) {
    identities.require(room, actor.id, true);
    if (request.method !== 'GET') throw new AccessError('GET required.', 405);
    if (url.searchParams.has('generation') && url.searchParams.get('generation') !== environments.status(room).environment?.generation) throw new AccessError('Runtime changed. Review again.', 409);
    if (match[2] === 'file') {
      const comparison = environments.compare(room,url.searchParams.has('path') ? url.searchParams.get('path') : /^\d{1,2}$/.test(url.searchParams.get('entry') ?? '') ? Number(url.searchParams.get('entry')) : undefined,url.searchParams.get('generation'),url.searchParams.get('revision'),store.exportSnapshot(room));
      response.end(JSON.stringify({ ...comparison, semantic: semanticConflictReview(comparison), autoMerge: autoSemanticMerge(comparison) }));
    }
    else if (match[2] === 'download') { const bytes = workspaceZip(environments.captured(room)); response.setHeader('Content-Type', 'application/zip'); response.setHeader('Content-Disposition', 'attachment; filename=runtime-workspace.zip'); response.end(Buffer.from(bytes)); }
    else response.end(JSON.stringify(environments.review(room, store.exportSnapshot(room))));
    return true;
  }
  if (request.method !== 'POST' || !match[2]) throw new AccessError('Unsupported environment request.', 405);
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > (match[2] === 'import' ? 2 * 1024 * 1024 : 4096)) throw new AccessError('Environment request too large.', 413); chunks.push(Buffer.from(chunk)); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AccessError('Invalid JSON.', 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AccessError('Invalid environment request.', 400);
  const authorize = () => { const current = identities.fromHash(actor.sessionHash); identities.require(room, current.id, true); };
  authorize();
  if (match[2] === 'import' || match[2] === 'discard') {
    if (match[2] === 'import') {
      if (!collaboration) throw new AccessError('Editor synchronization is unavailable.', 503);
      const snapshot = environments.importSnapshot(room, body.generation, body.revision, store.exportSnapshot(room), body.choices);
      store.importRuntime(room, snapshot, id => collaboration.live(room, id), id => collaboration.removed(room, id));
    }
    environments.discard(room, body.generation); response.end(JSON.stringify({ environment: environments.status(room).environment })); return true;
  }
  if (match[2] === 'start' || match[2] === 'stop' || match[2] === 'resume') identities.recordAudit(room, actor, `environment.${match[2]}_requested`, body.requestId);
  const environment = match[2] === 'resume' ? environments.resume(room,body.generation,body.requestId,actor,authorize) : match[2] === 'start' ? environments.start(room, store.exportSnapshot(room), body.requestId, actor, authorize, body.runtime, body.writable) : environments.stop(room, body.generation, body.requestId, actor.id);
  response.writeHead(202).end(JSON.stringify({ environment })); return true;
}
