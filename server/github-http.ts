import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import type { WorkspaceGit } from './git';
import { GithubPublisher } from './github';
import type { GithubOAuth } from './github-oauth';

export async function githubCallbackRequest(request: IncomingMessage, response: ServerResponse, identities: IdentityStore | undefined, oauth: GithubOAuth, github: GithubPublisher): Promise<boolean> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (url.pathname !== '/api/github/oauth/callback') return false;
  if (request.method !== 'GET' || !identities) throw new AccessError('Unsupported GitHub callback.', 405);
  const location = await oauth.finish(url.searchParams, session => { identities.fromHash(session); }, github);
  response.writeHead(303, { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
  return true;
}

export async function githubRequest(request: IncomingMessage, response: ServerResponse, store: WorkspaceStore, git: WorkspaceGit, identities: IdentityStore | undefined, github: GithubPublisher, oauth: GithubOAuth): Promise<boolean> {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  const account = /^\/api\/github\/(connection|repositories|disconnect|oauth\/start)$/.exec(path);
  const publishing = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/github\/publish$/.exec(path);
  if (!account && !publishing) return false;
  if (!identities) throw new AccessError('Sign in to connect GitHub.', 401);
  const actor = identities.fromCookie(request.headers.cookie);
  const session = actor.sessionHash;
  if (account && request.method === 'GET') {
    if (account[1] === 'connection') { response.end(JSON.stringify({ connection: github.connection(session), configured: oauth.configured, installationUrl: oauth.installationUrl })); return true; }
    if (account[1] === 'repositories') { response.end(JSON.stringify({ repositories: await github.repositories(session) })); return true; }
  }
  if (request.method !== 'POST') throw new AccessError('Unsupported GitHub request.', 405);
  if (account?.[1] === 'disconnect') { github.disconnect(session); oauth.revoke(session); response.end(JSON.stringify({ connection: null })); return true; }
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > 4096) throw new AccessError('GitHub request too large.', 413); chunks.push(Buffer.from(chunk)); }
  let body: Record<string, unknown>;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AccessError('Invalid JSON.', 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AccessError('Invalid GitHub request.', 400);
  if (account?.[1] === 'oauth/start') {
    if (typeof body.room !== 'string') throw new AccessError('Choose a shared workspace.', 400);
    identities.require(body.room, actor.id);
    const url = oauth.start(session, request.headers.origin ?? '', body.room);
    response.end(JSON.stringify({ url })); return true;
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
