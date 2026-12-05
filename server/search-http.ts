import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import { searchWorkspace, validateSearchQuery, searchOptions } from '../src/workspace/search';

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
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new AccessError('Invalid search request JSON.', 400); }
  const query = body?.query; let options;
  try { validateSearchQuery(query); options = searchOptions(body?.options); }
  catch (error) { throw new AccessError(error instanceof Error ? error.message : 'Invalid search request.', 400); }
  authorize();
  if (!store.trees.has(match[1])) throw new AccessError('Workspace not found.', 404);
  const result = await searchWorkspace(store.exportSnapshot(match[1]), query, options);
  authorize(); response.end(JSON.stringify(result)); return true;
}
