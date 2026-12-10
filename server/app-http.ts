import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { EnvironmentManager } from './environments';
import type { AppManager } from './app-manager';

export async function appRequest(request: IncomingMessage, response: ServerResponse, apps: AppManager, environments: EnvironmentManager, identities: IdentityStore | undefined): Promise<boolean> {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  const match = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/app(?:\/(start|logs|project))?$/.exec(path);
  if (!match) return false;
  if (!identities) throw new AccessError('Sign in to use app preview.');
  const room = match[1], actor = identities.fromCookie(request.headers.cookie);
  identities.require(room, actor.id, match[2] === 'start');
  if (request.method === 'GET' && !match[2]) { response.end(JSON.stringify({ app: apps.publicView(room, actor.sessionHash), owner: identities.role(room, actor.id) === 'owner' })); return true; }
  if (request.method === 'GET' && match[2] === 'logs') { response.end(JSON.stringify({ logs: await apps.logs(room) })); return true; }
  if (request.method === 'GET' && match[2] === 'project') { const projectId = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams.get('projectId'); response.end(JSON.stringify(apps.projectInfo(room, projectId))); return true; }
  if (request.method !== 'POST' || match[2] !== 'start') throw new AccessError('Unsupported app request.', 405);
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > 4096) throw new AccessError('App request too large.', 413); chunks.push(Buffer.from(chunk)); }
  let body: any;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AccessError('Invalid JSON.', 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AccessError('Invalid app request.', 400);
  const authorize = () => { const current = identities.fromHash(actor.sessionHash); identities.require(room, current.id, true); };
  authorize();
  if (environments.status(room).environment?.writable) throw new AccessError('Start a read-only environment for app preview. Stop this environment first.', 409);
  environments.bindCommandSession(room, body.generation, actor, authorize);
  identities.recordAudit(room, actor, 'app.start_requested', body.generation);
  const app = await apps.start(room, body.generation, body.projectId);
  authorize();
  response.end(JSON.stringify({ app: app.status === 'ready' ? apps.publicView(room, actor.sessionHash) : app })); return true;
}
