import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import type { EnvironmentManager } from './environments';

export async function environmentRequest(request: IncomingMessage, response: ServerResponse, store: WorkspaceStore, environments: EnvironmentManager, identities: IdentityStore | undefined): Promise<boolean> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const match = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/environment(?:\/(start|stop))?$/.exec(url.pathname);
  if (!match) return false;
  if (!identities) throw new AccessError('Sign in to use workspace environments.');
  const actor = identities.fromCookie(request.headers.cookie); const room = match[1]; identities.require(room, actor.id, request.method !== 'GET');
  if (request.method === 'GET' && !match[2]) { response.end(JSON.stringify({ ...environments.status(room), owner: identities.role(room, actor.id) === 'owner' })); return true; }
  if (request.method !== 'POST' || !match[2]) throw new AccessError('Unsupported environment request.', 405);
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > 4096) throw new AccessError('Environment request too large.', 413); chunks.push(Buffer.from(chunk)); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AccessError('Invalid JSON.', 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AccessError('Invalid environment request.', 400);
  const authorize = () => { const current = identities.fromHash(actor.sessionHash); identities.require(room, current.id, true); };
  authorize();
  const environment = match[2] === 'start' ? environments.start(room, store.exportSnapshot(room), body.requestId, actor, authorize, body.runtime) : environments.stop(room, body.generation, body.requestId, actor.id);
  response.writeHead(202).end(JSON.stringify({ environment })); return true;
}
