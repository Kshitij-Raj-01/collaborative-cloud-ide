import { expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import { ChatGptConnection } from '../../server/chatgpt';
import { AgentBridge } from '../../server/agent-bridge';
import { IdentityStore, type Identity } from '../../server/identity';
import { WorkspaceStore } from '../../server/workspaces';
import { documentName, initialTree } from './files';

it('connects with one-time OAuth state and queues a reviewed ChatGPT edit', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'coderoom-chatgpt-'));
  const workspaces = new WorkspaceStore();
  const room = workspaces.import({ entries: initialTree().entries, contents: { main: 'hello\n' } });
  const identities = new IdentityStore(join(directory, 'identity.json'), []);
  const owner = await identities.register('owner@example.test', 'password-for-chatgpt-test');
  const actor = identities.fromCookie(`coderoom_session=${owner.token}`); identities.own(room, actor);
  const live = new Y.Doc(); live.getText('code').insert(0, 'hello\n');
  const bridge = new AgentBridge(identities, workspaces, (_room, id) => id === 'main' ? live : undefined);
  const calls: { url: string; init?: RequestInit }[] = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith('/oauth/token')) return Response.json({ access_token: 'access', refresh_token: 'refresh', id_token: 'signed-id-token', token_type: 'Bearer', scope: 'openid chatgpt.tokens.use.direct', expires_in: 3600 });
    if (String(url).endsWith('/models')) return Response.json({ models: [{ slug: 'gpt-test', display_name: 'Test model', visibility: 'list' }] });
    if (String(url).endsWith('/responses')) {
      const sent = JSON.parse(init?.body as string) as { instructions: string; input: { content: string }[] };
      const request = JSON.parse(sent.input[0].content) as { newFilePath?: string };
      const content = sent.instructions.startsWith('Answer the user question') ? 'The file exports a greeting. Check the caller for empty input.' : JSON.stringify({ summary: 'Changed greeting', code: request.newFilePath ? 'export const helper = 42;\n' : 'hello AI\n' });
      return new Response(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: content })}\n\ndata: ${JSON.stringify({ type: 'response.completed' })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return new Response(null, { status: 200 });
  }) as typeof fetch;
  try {
    const chatgpt = new ChatGptConnection(directory, 1234, 5173, fakeFetch, async (_token, clientId, nonce) => {
      expect(clientId).toBe('oaiapp_test'); expect(nonce).toHaveLength(43);
      return { sub: 'chatgpt-user', email: 'user@example.test' };
    });
    const started = new URL(chatgpt.start(actor.sessionHash, actor.id, room, 'http://127.0.0.1:5173'));
    expect(started.searchParams.get('client_id')).toBe('dynamic_agent_client');
    expect(started.searchParams.get('code_challenge')).toHaveLength(43);
    const query = new URLSearchParams({ state: started.searchParams.get('state')!, code: 'authorization-code', client_id: 'oaiapp_test' });
    const callback = await chatgpt.finish(query, identities);
    expect(new URL(callback).searchParams.get('chatgpt')).toBe('connected');
    await expect(chatgpt.finish(query, identities)).rejects.toThrow(/expired/);
    expect(chatgpt.status(actor.sessionHash)).toEqual({ connected: true, email: 'user@example.test', running: false });
    expect(await chatgpt.models(actor.sessionHash)).toEqual([{ slug: 'gpt-test', name: 'Test model' }]);
    const result = await chatgpt.ask(actor.sessionHash, room, 'main', 'Change the greeting', 'gpt-test', identities, bridge);
    expect(result.summary).toBe('Changed greeting');
    expect(live.getText('code').toString()).toBe('hello\n');
    expect(bridge.pending(actor.sessionHash, room)[0].text).toBe('hello AI\n');
    bridge.approve(actor.sessionHash, room, result.proposal!.id);
    expect(live.getText('code').toString()).toBe('hello AI\n');
    const created = await chatgpt.ask(actor.sessionHash, room, 'main', 'Add a helper', 'gpt-test', identities, bridge, 'helper.ts');
    expect(created.proposal!.path).toBe('helper.ts');
    expect(workspaces.exportSnapshot(room).entries.some(item => item.name === 'helper.ts')).toBe(false);
    bridge.approve(actor.sessionHash, room, created.proposal!.id);
    const helper = workspaces.exportSnapshot(room).entries.find(item => item.name === 'helper.ts');
    expect(helper && workspaces.exportSnapshot(room).contents[helper.id]).toBe('export const helper = 42;\n');
    await expect(chatgpt.ask(actor.sessionHash, room, 'main', 'Add another helper', 'gpt-test', identities, bridge, 'helper.ts')).rejects.toThrow(/already exists/i);
    const stale = await chatgpt.ask(actor.sessionHash, room, 'main', 'Add a late file', 'gpt-test', identities, bridge, 'late.ts');
    workspaces.mutate(room, workspaces.get(room).version, { type: 'create', parentId: null, name: 'teammate.ts', kind: 'file' });
    expect(() => bridge.approve(actor.sessionHash, room, stale.proposal!.id)).toThrow(/changed/);
    bridge.dismiss(actor.sessionHash, room, stale.proposal!.id);
    const explanation = await chatgpt.ask(actor.sessionHash, room, 'main', 'Explain the code', 'gpt-test', identities, bridge, undefined, true, [helper!.id]);
    expect(explanation).toEqual({ answer: 'The file exports a greeting. Check the caller for empty input.', path: 'main.ts' });
    expect(bridge.pending(actor.sessionHash, room)).toEqual([]);
    expect(live.getText('code').toString()).toBe('hello AI\n');
    const explanationRequest = JSON.parse(calls.filter(call => call.url.endsWith('/responses')).at(-1)!.init?.body as string);
    expect(JSON.parse(explanationRequest.input[0].content).relatedFiles).toEqual([{ path: 'helper.ts', code: 'export const helper = 42;\n' }]);
    const sent = calls.length;
    await expect(chatgpt.ask(actor.sessionHash, room, 'main', 'Explain', 'gpt-test', identities, bridge, undefined, true, ['main'])).rejects.toThrow(/different related files/);
    await expect(chatgpt.ask(actor.sessionHash, room, 'main', 'Explain', 'gpt-test', identities, bridge, undefined, true, ['a', 'b', 'c', 'd'])).rejects.toThrow(/different related files/);
    await expect(chatgpt.ask(actor.sessionHash, room, 'main', 'Explain', 'gpt-test', identities, bridge, undefined, true, [helper!.id, helper!.id])).rejects.toThrow(/different related files/);
    await expect(chatgpt.ask(actor.sessionHash, room, 'main', 'Explain', 'gpt-test', identities, bridge, undefined, true, ['missing'])).rejects.toThrow(/no longer exists/);
    await expect(chatgpt.ask(actor.sessionHash, room, 'main', `Explain ghp_${'a'.repeat(36)}`, 'gpt-test', identities, bridge, undefined, true)).rejects.toThrow(/appears to contain a credential/);
    const large = new Y.Doc(); large.getText('code').insert(0, 'x'.repeat(17 * 1024));
    workspaces.saveDocument(documentName(room, helper!.id), Y.encodeStateAsUpdate(large)); large.destroy();
    await expect(chatgpt.ask(actor.sessionHash, room, 'main', 'Explain', 'gpt-test', identities, bridge, undefined, true, [helper!.id])).rejects.toThrow(/context is too large/);
    expect(calls).toHaveLength(sent);
    expect(chatgpt.status(actor.sessionHash, actor.id)).toMatchObject({ requestLimit: 20, requestsRemaining: 16 });
    for (let index = 0; index < 16; index++) await chatgpt.ask(actor.sessionHash, room, 'main', 'Explain', 'gpt-test', identities, bridge, undefined, true);
    expect(chatgpt.status(actor.sessionHash, actor.id)).toMatchObject({ requestsRemaining: 0 });
    const afterLimit = calls.length;
    await expect(chatgpt.ask(actor.sessionHash, room, 'main', 'Explain', 'gpt-test', identities, bridge, undefined, true)).rejects.toThrow(/request limit reached/);
    expect(calls).toHaveLength(afterLimit);
    const inference = calls.find(call => call.url.endsWith('/responses'))!;
    expect(JSON.parse(inference.init?.body as string)).toMatchObject({ store: false, stream: true, model: 'gpt-test' });
    expect(inference.init?.headers).toMatchObject({ Authorization: 'Bearer access' });
    const again = new URL(chatgpt.start(actor.sessionHash, actor.id, room, 'http://127.0.0.1:5173'));
    expect(again.searchParams.get('client_id')).toBe('oaiapp_test');
  } finally { live.destroy(); rmSync(directory, { recursive: true, force: true }); }
});

it('rejects a mismatched account and never creates a connection', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'coderoom-chatgpt-reject-'));
  const identities = new IdentityStore(join(directory, 'identity.json'), []);
  const registered = await identities.register('owner@example.test', 'password-for-chatgpt-test');
  const actor = identities.fromCookie(`coderoom_session=${registered.token}`);
  identities.own('room-test', actor);
  const fakeFetch = (async () => Response.json({ access_token: 'access', refresh_token: 'refresh', id_token: 'id', token_type: 'Bearer', scope: 'openid', expires_in: 3600 })) as typeof fetch;
  try {
    const chatgpt = new ChatGptConnection(directory, 1234, 5173, fakeFetch, async () => ({ sub: 'user', email: 'user@example.test' }));
    const url = new URL(chatgpt.start(actor.sessionHash, actor.id, 'room-test', 'http://127.0.0.1:5173'));
    const result = await chatgpt.finish(new URLSearchParams({ state: url.searchParams.get('state')!, code: 'code', client_id: 'oaiapp_test' }), identities);
    expect(new URL(result).searchParams.get('chatgpt')).toBe('error');
    expect(chatgpt.status(actor.sessionHash).connected).toBe(false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('allows two simultaneous users and rejects a third before contacting the model', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'coderoom-chatgpt-concurrency-'));
  const workspaces = new WorkspaceStore();
  const room = workspaces.import({ entries: initialTree().entries, contents: { main: 'hello\n' } });
  const identities = new IdentityStore(join(directory, 'identity.json'), []);
  const actors: Identity[] = [];
  for (let index = 0; index < 3; index++) {
    const registered = await identities.register(`user${index}@example.test`, 'password-for-chatgpt-test');
    const actor = identities.fromCookie(`coderoom_session=${registered.token}`);
    if (index === 0) identities.own(room, actor); else identities.add(room, actors[0], actor.email);
    actors.push(actor);
  }
  const live = new Y.Doc(); live.getText('code').insert(0, 'hello\n');
  const bridge = new AgentBridge(identities, workspaces, () => live);
  const pending: ((response: Response) => void)[] = [];
  const fakeFetch = (async (url: string | URL | Request) => {
    if (String(url).endsWith('/oauth/token')) return Response.json({ access_token: 'access', refresh_token: 'refresh', id_token: 'id', token_type: 'Bearer', scope: 'openid chatgpt.tokens.use.direct', expires_in: 3600 });
    if (String(url).endsWith('/responses')) return new Promise<Response>(resolve => pending.push(resolve));
    return new Response(null, { status: 200 });
  }) as typeof fetch;
  try {
    const chatgpt = new ChatGptConnection(directory, 1234, 5173, fakeFetch, async () => ({ sub: 'chatgpt-user', email: 'user@example.test' }));
    for (const actor of actors) {
      const started = new URL(chatgpt.start(actor.sessionHash, actor.id, room, 'http://127.0.0.1:5173'));
      const callback = await chatgpt.finish(new URLSearchParams({ state: started.searchParams.get('state')!, code: 'code', client_id: 'oaiapp_test' }), identities);
      expect(new URL(callback).searchParams.get('chatgpt')).toBe('connected');
    }
    const ask = (index: number) => chatgpt.ask(actors[index].sessionHash, room, 'main', index === 0 ? 'Edit' : 'Explain', 'gpt-test', identities, bridge, undefined, index !== 0);
    const first = ask(0), second = ask(1);
    await expect(ask(2)).rejects.toThrow(/local AI server is busy/);
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    expect(chatgpt.status(actors[2].sessionHash, actors[2].id)).toMatchObject({ requestsRemaining: 20 });
    expect(chatgpt.status(actors[0].sessionHash, actors[0].id)).toMatchObject({ running: true, requestsRemaining: 19 });
    expect(chatgpt.cancel(actors[0].sessionHash)).toBe(true);
    expect(chatgpt.cancel(actors[2].sessionHash)).toBe(false);
    const stream = `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'A short explanation.' })}\n\ndata: ${JSON.stringify({ type: 'response.completed' })}\n\n`;
    for (const resolve of pending) resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }));
    await expect(first).rejects.toThrow(/canceled/);
    expect((await second).answer).toBe('A short explanation.');
    expect(chatgpt.status(actors[0].sessionHash, actors[0].id).running).toBe(false);
    expect(bridge.pending(actors[0].sessionHash, room)).toEqual([]);
  } finally { live.destroy(); rmSync(directory, { recursive: true, force: true }); }
});
