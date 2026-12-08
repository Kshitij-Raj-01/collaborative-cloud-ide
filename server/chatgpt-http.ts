import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { AgentBridge } from './agent-bridge';
import type { ChatGptConnection } from './chatgpt';

async function body(request: IncomingMessage) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
  const parts: Buffer[] = []; let size = 0;
  for await (const part of request) { size += part.length; if (size > 4096) throw new AccessError('Request too large.', 413); parts.push(Buffer.from(part)); }
  try { const data: unknown = JSON.parse(Buffer.concat(parts).toString('utf8')); if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>; } catch { /* rejected below */ }
  throw new AccessError('Invalid JSON.', 400);
}

export async function chatgptCallbackRequest(request: IncomingMessage, response: ServerResponse, identities: IdentityStore | undefined, chatgpt: ChatGptConnection | undefined) {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (url.pathname !== '/auth/callback') return false;
  if (!identities || !chatgpt || request.method !== 'GET') throw new AccessError('Unsupported ChatGPT callback.', 405);
  const location = await chatgpt.finish(url.searchParams, identities);
  response.writeHead(303, { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
  return true;
}

export async function chatgptRequest(request: IncomingMessage, response: ServerResponse, identities: IdentityStore | undefined, chatgpt: ChatGptConnection | undefined, bridge: AgentBridge | undefined) {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  const match = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/chatgpt(?:\/(start|disconnect|models|ask|cancel))?$/.exec(path);
  if (!match) return false;
  if (!identities || !chatgpt || !bridge) throw new AccessError('ChatGPT is unavailable.', 503);
  const room = match[1], action = match[2];
  const actor = identities.fromCookie(request.headers.cookie); identities.require(room, actor.id);
  response.setHeader('Cache-Control', 'no-store');
  if (request.method === 'GET' && !action) { response.end(JSON.stringify(chatgpt.status(actor.sessionHash, actor.id))); return true; }
  if (request.method === 'GET' && action === 'models') { response.end(JSON.stringify({ models: await chatgpt.models(actor.sessionHash) })); return true; }
  if (request.method !== 'POST') throw new AccessError('Unsupported ChatGPT request.', 405);
  const data = await body(request);
  if (action === 'start') { response.end(JSON.stringify({ url: chatgpt.start(actor.sessionHash, actor.id, room, request.headers.origin ?? '') })); return true; }
  if (action === 'disconnect') { const revoked = await chatgpt.disconnect(actor.sessionHash); response.end(JSON.stringify({ ok: true, revoked })); return true; }
  if (action === 'cancel') { response.end(JSON.stringify({ canceled: chatgpt.cancel(actor.sessionHash) })); return true; }
  if (action === 'ask') {
    if (typeof data.fileId !== 'string' || typeof data.prompt !== 'string' || typeof data.model !== 'string') throw new AccessError('Choose a file, model and request.', 400);
    const mode = data.mode ?? (data.newFileName === undefined ? 'edit' : 'create');
    if (!['edit', 'create', 'explain'].includes(String(mode))) throw new AccessError('Choose a supported AI task.', 400);
    if (data.newFileName !== undefined && typeof data.newFileName !== 'string') throw new AccessError('Enter a valid new file name.', 400);
    if (mode === 'create' && typeof data.newFileName !== 'string') throw new AccessError('Enter a new file name.', 400);
    if (mode !== 'create' && data.newFileName !== undefined) throw new AccessError('A new file name needs the create task.', 400);
    if (data.contextFileIds !== undefined && (!Array.isArray(data.contextFileIds) || data.contextFileIds.length > 3 || data.contextFileIds.some(id => typeof id !== 'string'))) throw new AccessError('Choose up to three related files.', 400);
    response.end(JSON.stringify(await chatgpt.ask(actor.sessionHash, room, data.fileId, data.prompt, data.model, identities, bridge, data.newFileName, mode === 'explain', data.contextFileIds as string[] | undefined))); return true;
  }
  throw new AccessError('Unknown ChatGPT request.', 404);
}
