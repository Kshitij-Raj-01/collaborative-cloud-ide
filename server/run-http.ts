import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import type { RunManager } from './runs';
import type { RuntimeQueue } from './runtime-queue';

export async function runRequest(request: IncomingMessage, response: ServerResponse, store: WorkspaceStore, runs: RunManager | RuntimeQueue, identities: IdentityStore | undefined): Promise<boolean> {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  const match = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/run(?:\/(stop|clear|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}))?$/.exec(path);
  if (!match) return false;
  if (!identities) throw new AccessError('Sign in to run code. Execution is disabled in legacy editor tests.');
  const actor = identities.fromCookie(request.headers.cookie); const room = match[1];
  identities.require(room, actor.id, request.method !== 'GET');
  if (request.method === 'GET' && !match[2]) {
    response.end(JSON.stringify({ ...await runs.status(room), owner: identities.role(room, actor.id) === 'owner' })); return true;
  }
  if (request.method === 'GET' && match[2] && !['stop', 'clear'].includes(match[2])) { response.end(JSON.stringify({ run: await runs.result(room, match[2]) })); return true; }
  if (request.method !== 'POST' || (match[2] && !['stop', 'clear'].includes(match[2]))) throw new AccessError('Unsupported run request.', 405);
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > 16384) throw new AccessError('Run request too large.', 413); chunks.push(Buffer.from(chunk)); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AccessError('Invalid JSON.', 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AccessError('Invalid run request.', 400);
  if (match[2] === 'clear') { await runs.clear(room); response.end(JSON.stringify({ run: null })); return true; }
  if (match[2] === 'stop') { response.end(JSON.stringify({ run: await runs.cancel(room, body.runId) })); return true; }
  const authorize = () => { const current = identities.fromHash(actor.sessionHash); identities.require(room, current.id, true); };
  identities.recordAudit(room, actor, 'file_run.start_requested', body.requestId);
  const run = await runs.start(room, body.fileId, body.requestId, store.exportSnapshot(room), actor, authorize, body.stdin);
  response.writeHead(202).end(JSON.stringify({ run })); return true;
}
