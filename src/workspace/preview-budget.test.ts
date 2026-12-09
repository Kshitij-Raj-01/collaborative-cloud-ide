import { expect, it } from 'vitest';
import { createServer } from 'node:http';
import { AppManager } from '../../server/app-manager';
import type { AppDocker } from '../../server/app-docker';
import type { EnvironmentManager } from '../../server/environments';
import type { IdentityStore } from '../../server/identity';
import type { WorkspaceStore } from '../../server/workspaces';
import { PreviewBudget } from '../../server/preview-budget';

it('limits each account to 120 preview requests per minute without charging peers', () => {
  const budget = new PreviewBudget();
  for (let index = 0; index < 120; index++) budget.charge('owner', 1000);
  expect(() => budget.charge('owner', 1000)).toThrow(/request limit/);
  expect(() => budget.charge('member', 1000)).not.toThrow();
  expect(() => budget.charge('owner', 61_000)).not.toThrow();
});

it('bounds distinct fetches per account and per preview and frees slots once', () => {
  const budget = new PreviewBudget();
  const owner = Array.from({ length: 8 }, () => budget.acquireFetch('owner'));
  expect(() => budget.acquireFetch('owner')).toThrow(/busy/);
  const other = [...Array.from({ length: 8 }, () => budget.acquireFetch('member')),
    ...Array.from({ length: 8 }, () => budget.acquireFetch('third'))];
  expect(() => budget.acquireFetch('fourth')).toThrow(/busy/);
  owner[0](); owner[0]();
  const replacement = budget.acquireFetch('owner');
  expect(() => budget.acquireFetch('fourth')).toThrow(/busy/);
  replacement(); other.forEach(release => release()); owner.slice(1).forEach(release => release());
  budget.acquireFetch('fourth')();
});

it('enforces the request budget at the protected preview HTTP boundary', async () => {
  const room = 'preview-test', generation = 'test-generation';
  const identities = { fromCookie: (cookie: string) => ({ id: cookie.includes('member') ? 'member' : 'owner' }), require: () => {} } as unknown as IdentityStore;
  const environments = { status: () => ({ environment: { generation, runtime: 'react', status: 'ready' } }), execution: () => ({ name: 'test', instance: 'test' }) } as unknown as EnvironmentManager;
  const docker = { fetch: async () => ({ status: 200, type: 'text/plain', body: Buffer.from('ok') }) } as unknown as AppDocker;
  const manager = new AppManager({} as WorkspaceStore, environments, identities, 5173, docker);
  const internals = manager as unknown as { serve: AppManager['serve']; sessions: Map<string, unknown> };
  const server = createServer((request, response) => { void internals.serve(room, generation, server, request, response); });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('No preview port');
    internals.sessions.set(room, { generation, projectId: 'project', runtime: 'react', server, url: `http://127.0.0.1:${address.port}/`, revision: 'v1', status: 'starting', error: '', start: Promise.resolve({ status: 'starting' }), cache: new Map(), inflight: new Map(), cacheBytes: 0, budget: new PreviewBudget() });
    const url = `http://127.0.0.1:${address.port}/`;
    for (let index = 0; index < 120; index++) expect((await fetch(url, { headers: { Cookie: 'owner' } })).status).toBe(200);
    const limited = await fetch(url, { headers: { Cookie: 'owner' } });
    expect(limited.status).toBe(429);
    expect(await limited.text()).toMatch(/request limit/);
    expect((await fetch(url, { headers: { Cookie: 'member' } })).status).toBe(200);
  } finally { await new Promise<void>(resolve => { server.once('close', resolve); manager.shutdown(); }); }
});
