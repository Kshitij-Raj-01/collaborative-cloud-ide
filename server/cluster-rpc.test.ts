import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import * as Y from 'yjs';
import { AccessError, type IdentityStore } from './identity';
import { WorkspaceStore } from './workspaces';
import { ClusterRpcClient, clusterRpcRequest, clusterSecret, mergeDocumentState, primaryEndpoint } from './cluster-rpc';

const secret = randomBytes(32).toString('base64url');
const documentName = 'room-a';
let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; });

it('requires a strong cluster secret and an HTTPS or loopback primary', () => {
  expect(clusterSecret(secret)).toBe(secret);
  expect(() => clusterSecret('short')).toThrow();
  expect(primaryEndpoint('https://ide.example.com')?.origin).toBe('https://ide.example.com');
  expect(primaryEndpoint('http://127.0.0.1:1234')?.port).toBe('1234');
  for (const value of ['http://example.com', 'https://user:pass@example.com', 'https://example.com/path', 'https://example.com/']) expect(() => primaryEndpoint(value)).toThrow();
});

it('authorizes on the primary, merges concurrent snapshots and rejects revoked sessions', async () => {
  const workspaces = new WorkspaceStore();
  workspaces.get('room-a');
  let allowed = true;
  const identities = {
    fromCookie(cookie: string) { if (cookie !== 'session=good') throw new AccessError('denied'); return { id: 'user-a', sessionHash: 'hash-a' }; },
    fromHash(hash: string) { if (hash !== 'hash-a') throw new AccessError('denied'); return { id: 'user-a', sessionHash: 'hash-a' }; },
    require() { if (!allowed) throw new AccessError('revoked', 404); },
  } as unknown as IdentityStore;
  const server = createServer((request, response) => { void clusterRpcRequest(request, response, secret, identities, workspaces).catch(error => {
    response.writeHead(error instanceof AccessError ? error.status : 500).end();
  }); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  close = () => new Promise(resolve => server.close(() => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test listener.');
  const endpoint = new URL(`http://127.0.0.1:${address.port}`);
  const client = new ClusterRpcClient(endpoint, secret);
  expect(await client.authorize(documentName, { cookie: 'session=good' })).toEqual({ userId: 'user-a', sessionHash: 'hash-a' });
  const first = new Y.Doc(), second = new Y.Doc();
  first.getText('code').insert(0, 'hello');
  second.getText('code').insert(0, 'world');
  await client.save(documentName, Y.encodeStateAsUpdate(first));
  await client.save(documentName, Y.encodeStateAsUpdate(second));
  const merged = new Y.Doc(); Y.applyUpdate(merged, await client.load(documentName));
  expect(merged.getText('code').toString()).toContain('hello');
  expect(merged.getText('code').toString()).toContain('world');
  first.destroy(); second.destroy(); merged.destroy();
  expect((await fetch(new URL('/_cluster/rpc', endpoint), { method: 'POST', body: '{}' })).status).toBe(403);
  allowed = false;
  await expect(client.authorize(documentName, { sessionHash: 'hash-a' })).rejects.toThrow('404');
});

it('merges a stale local snapshot with newer persisted edits', () => {
  const workspaces = new WorkspaceStore(); workspaces.get('room-a');
  const a = new Y.Doc(), b = new Y.Doc();
  a.getText('code').insert(0, 'A'); b.getText('code').insert(0, 'B');
  mergeDocumentState(workspaces, documentName, Y.encodeStateAsUpdate(a));
  mergeDocumentState(workspaces, documentName, Y.encodeStateAsUpdate(b));
  const merged = new Y.Doc(); Y.applyUpdate(merged, workspaces.loadDocument(documentName)!);
  expect(merged.getText('code').toString()).toHaveLength(2);
  a.destroy(); b.destroy(); merged.destroy();
});
