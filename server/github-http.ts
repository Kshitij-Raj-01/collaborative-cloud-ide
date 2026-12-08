import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import type { WorkspaceGit } from './git';
import { GithubPublisher } from './github';

export async function githubRequest(request: IncomingMessage, response: ServerResponse, store: WorkspaceStore, git: WorkspaceGit, identities: IdentityStore | undefined, github: GithubPublisher): Promise<boolean> {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  const account = /^\/api\/github\/(connection|repositories|disconnect)$/.exec(path);
  const publishing = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/github\/publish$/.exec(path);
  if (!account && !publishing) return false;
  if (!identities) throw new AccessError('Sign in to connect GitHub.', 401);
  const actor = identities.fromCookie(request.headers.cookie);
  const session = actor.sessionHash;
  if (account && request.method === 'GET') {
    if (account[1] === 'connection') { response.end(JSON.stringify({ connection: github.connection(session) })); return true; }
    if (account[1] === 'repositories') { response.end(JSON.stringify({ repositories: await github.repositories(session) })); return true; }
  }
  if (request.method !== 'POST') throw new AccessError('Unsupported GitHub request.', 405);
  if (account?.[1] === 'disconnect') { github.disconnect(session); response.end(JSON.stringify({ connection: null })); return true; }
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > 4096) throw new AccessError('GitHub request too large.', 413); chunks.push(Buffer.from(chunk)); }
  let body: Record<string, unknown>;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AccessError('Invalid JSON.', 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AccessError('Invalid GitHub request.', 400);
  if (account?.[1] === 'connection') {
    const connection = await github.connect(session, body.token);
    identities.fromHash(session);
    response.end(JSON.stringify({ connection })); return true;
  }
  if (!publishing) throw new AccessError('Unknown GitHub request.', 404);
  const room = publishing[1]; identities.require(room, actor.id, true);
  const authorize = () => { const current = identities.fromHash(session); identities.require(room, current.id, true); };
  const snapshot = store.exportSnapshot(room);
  const status = await git.status(room, snapshot);
  authorize();
  if (!status.head || status.changes.length) throw new AccessError('Commit all saved workspace changes before publishing to GitHub.', 409);
  const result = await github.publish(session, room, body.repository, body.projectId, snapshot, status.head, status.history[0]?.message ?? '', authorize);
  authorize(); response.writeHead(201).end(JSON.stringify({ publication: result })); return true;
}
