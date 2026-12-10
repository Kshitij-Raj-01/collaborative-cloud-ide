import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import * as Y from 'yjs';

type Reply = { userId?: string; sessionHash?: string; state?: string };

export function clusterSecret(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(value)) throw new Error('COLLABORATION_CLUSTER_SECRET must be a random base64url secret of at least 32 bytes.');
  return value;
}

export function primaryEndpoint(value: string | undefined): URL | undefined {
  if (value === undefined) return undefined;
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Invalid COLLABORATION_REMOTE_PRIMARY_URL.'); }
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname);
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.pathname !== '/' || url.search || url.hash || url.origin !== value) throw new Error('Remote primary must be an HTTPS origin (or loopback HTTP for tests).');
  return url;
}

function authorized(request: IncomingMessage, secret: string): boolean {
  const supplied = request.headers.authorization;
  if (!supplied?.startsWith('Bearer ')) return false;
  const actual = Buffer.from(supplied.slice(7)); const expected = Buffer.from(secret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function clusterRpcRequest(request: IncomingMessage, response: ServerResponse, secret: string | undefined, identities: IdentityStore | undefined, workspaces: WorkspaceStore): Promise<boolean> {
  if (request.url !== '/_cluster/rpc') return false;
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json');
  if (!secret || !authorized(request, secret) || request.headers.origin || request.method !== 'POST' || !identities) throw new AccessError('Cluster request denied.', 403);
  const parts: Buffer[] = []; let size = 0;
  for await (const part of request) { size += part.length; if (size > 3 * 1024 * 1024) throw new AccessError('Cluster request too large.', 413); parts.push(Buffer.from(part)); }
  let input: any;
  try { input = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new AccessError('Invalid cluster request.', 400); }
  if (!input || typeof input !== 'object' || typeof input.documentName !== 'string' || input.documentName.length > 150) throw new AccessError('Invalid cluster document.', 400);
  const room = input.documentName.split('~')[0];
  const result: Reply = {};
  if (input.operation === 'authorize') {
    if ((typeof input.cookie === 'string') === (typeof input.sessionHash === 'string')) throw new AccessError('Choose one cluster credential.', 400);
    const actor = typeof input.cookie === 'string' ? identities.fromCookie(input.cookie) : identities.fromHash(input.sessionHash);
    identities.require(room, actor.id);
    workspaces.resolveDocument(input.documentName);
    result.userId = actor.id; result.sessionHash = actor.sessionHash;
  } else if (input.operation === 'load') {
    const state = workspaces.loadDocument(input.documentName);
    result.state = state ? Buffer.from(state).toString('base64') : '';
  } else if (input.operation === 'save') {
    if (typeof input.state !== 'string' || input.state.length > 3 * 1024 * 1024 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.state)) throw new AccessError('Invalid cluster document state.', 400);
    mergeDocumentState(workspaces, input.documentName, Buffer.from(input.state, 'base64'));
  } else throw new AccessError('Unknown cluster operation.', 404);
  response.end(JSON.stringify(result));
  return true;
}

export function mergeDocumentState(workspaces: WorkspaceStore, documentName: string, update: Uint8Array): void {
  const current = workspaces.loadDocument(documentName);
  const document = new Y.Doc();
  try {
    if (current?.length) Y.applyUpdate(document, current);
    if (update.length) Y.applyUpdate(document, update);
    workspaces.saveDocument(documentName, Y.encodeStateAsUpdate(document));
  } finally { document.destroy(); }
}

export class ClusterRpcClient {
  constructor(private readonly endpoint: URL, private readonly secret: string) {}
  private async call(input: object): Promise<Reply> {
    const response = await fetch(new URL('/_cluster/rpc', this.endpoint), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000), headers: { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    if (!response.ok) throw new Error(`Primary cluster RPC failed (${response.status}).`);
    return await response.json() as Reply;
  }
  async authorize(documentName: string, credential: { cookie?: string; sessionHash?: string }): Promise<{ userId: string; sessionHash: string }> {
    const reply = await this.call({ operation: 'authorize', documentName, ...credential });
    if (!reply.userId || !reply.sessionHash) throw new Error('Primary returned invalid authorization.');
    return { userId: reply.userId, sessionHash: reply.sessionHash };
  }
  async load(documentName: string): Promise<Uint8Array> {
    const reply = await this.call({ operation: 'load', documentName });
    if (typeof reply.state !== 'string') throw new Error('Primary returned invalid document state.');
    return Buffer.from(reply.state, 'base64');
  }
  async save(documentName: string, state: Uint8Array): Promise<void> {
    await this.call({ operation: 'save', documentName, state: Buffer.from(state).toString('base64') });
  }
}
