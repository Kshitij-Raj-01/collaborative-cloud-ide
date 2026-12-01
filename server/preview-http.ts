import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import { previewSource } from '../src/workspace/preview';

export function previewRequest(request: IncomingMessage, response: ServerResponse, store: WorkspaceStore, identities: IdentityStore | undefined): boolean {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const match = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/preview$/.exec(url.pathname);
  if (!match) return false;
  if (!identities) throw new AccessError('Sign in to preview a shared workspace.');
  const actor = identities.fromCookie(request.headers.cookie); identities.require(match[1], actor.id);
  if (request.method !== 'GET') throw new AccessError('Unsupported preview request.', 405);
  const fileId = url.searchParams.get('fileId');
  if (fileId === null) { response.end(JSON.stringify({ allowed: true })); return true; }
  try { response.end(JSON.stringify(previewSource(store.exportSnapshot(match[1]), fileId))); }
  catch (error) { if (error instanceof AccessError) throw error; throw new AccessError(error instanceof Error ? error.message : 'Invalid preview source.', 400); }
  return true;
}
