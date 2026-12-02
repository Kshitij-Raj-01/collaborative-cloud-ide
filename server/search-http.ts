import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import { searchWorkspace, validateSearchQuery } from '../src/workspace/search';

export async function searchRequest(request: IncomingMessage, response: ServerResponse, store: WorkspaceStore, identities: IdentityStore | undefined): Promise<boolean> {
  const match = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/search$/.exec(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
  if (!match) return false;
  const actor = identities?.fromCookie(request.headers.cookie);
  const authorize = () => { if (identities && actor) { const current = identities.fromHash(actor.sessionHash); identities.require(match[1], current.id); } };
  authorize();
  if (request.method !== 'POST') throw new AccessError('Search requires POST.', 405);
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > 4096) throw new AccessError('Search request too large.', 413); chunks.push(Buffer.from(chunk)); }
  let query;
  try { const body = JSON.parse(Buffer.concat(chunks).toString('utf8')); query = body?.query; validateSearchQuery(query); }
  catch { throw new AccessError('Enter literal text of 1–256 characters on one line.', 400); }
  authorize();
  if (!store.trees.has(match[1])) throw new AccessError('Workspace not found.', 404);
  const result = await searchWorkspace(store.exportSnapshot(match[1]), query);
  authorize(); response.end(JSON.stringify(result)); return true;
}
