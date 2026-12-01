import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import type { WorkspaceGit } from './git';

export async function gitRequest(request: IncomingMessage, response: ServerResponse, store: WorkspaceStore, git: WorkspaceGit, identities: IdentityStore | undefined): Promise<boolean> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const match = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/git(?:\/(commit|comparison|access))?$/.exec(url.pathname);
  if (!match) return false;
  if (!identities) throw new AccessError('Sign in to use workspace source control.');
  const actor = identities.fromCookie(request.headers.cookie); const room = match[1];
  const owner = match[2] === 'commit'; identities.require(room, actor.id, owner);
  const authorize = () => { const current = identities.fromHash(actor.sessionHash); identities.require(room, current.id, owner); };
  try {
    if (request.method === 'GET' && match[2] === 'access') { response.end(JSON.stringify({ allowed: true })); return true; }
    if (request.method === 'GET' && !owner) {
      const result = match[2] === 'comparison' ? await git.comparison(room, store.exportSnapshot(room), url.searchParams.get('path') ?? '') : { ...await git.status(room, store.exportSnapshot(room)), owner: identities.role(room, actor.id) === 'owner' };
      authorize(); response.end(JSON.stringify(result)); return true;
    }
    if (request.method !== 'POST' || !owner) throw new AccessError('Unsupported source control request.', 405);
    if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
    const chunks: Buffer[] = []; let size = 0;
    for await (const chunk of request) { size += chunk.length; if (size > 4096) throw new AccessError('Commit request too large.', 413); chunks.push(Buffer.from(chunk)); }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AccessError('Invalid JSON.', 400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AccessError('Invalid commit request.', 400);
    const result = await git.commit(room, store.exportSnapshot(room), body.message, body.requestId, authorize);
    authorize(); response.writeHead(201).end(JSON.stringify({ commit: result })); return true;
  } catch (error) {
    if (error instanceof AccessError) throw error;
    console.error('Workspace Git failed', error);
    throw new AccessError('Source control unavailable. Check that Git is installed and workspace storage is writable. See the server log for details.', 503);
  }
}
