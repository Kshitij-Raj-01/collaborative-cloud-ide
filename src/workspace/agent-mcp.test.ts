import { expect, it } from 'vitest';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { AgentBridge } from '../../server/agent-bridge';
import { agentMcpRequest } from '../../server/agent-http';
import { AccessError, IdentityStore } from '../../server/identity';
import { WorkspaceStore } from '../../server/workspaces';
import { initialTree } from './files';

it('serves scoped MCP tools and queues edits until the CodeRoom user approves', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'coderoom-mcp-'));
  const workspaces = new WorkspaceStore();
  const room = workspaces.import({ entries: initialTree().entries, contents: { main: 'hello\n' } });
  const identities = new IdentityStore(join(directory, 'identity.json'), []);
  const owner = await identities.register('mcp-owner@example.test', 'password-for-mcp-test');
  const actor = identities.fromCookie(`coderoom_session=${owner.token}`);
  identities.own(room, actor);
  const live = new Y.Doc(); live.getText('code').insert(0, 'hello\n');
  const bridge = new AgentBridge(identities, workspaces, () => live);
  const { token } = bridge.create(actor.sessionHash, room);
  let port = 0;
  const server = createServer((request, response) => {
    void agentMcpRequest(request, response, bridge, port).catch(error => {
      const status = error instanceof AccessError ? error.status : 500;
      response.writeHead(status).end(JSON.stringify({ error: error instanceof Error ? error.message : 'MCP failed.' }));
    });
  });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('No test port');
    port = address.port;
    const endpoint = `http://127.0.0.1:${port}/mcp/${room}`;
    const call = async (id: number, method: string, params: object, bearer = token) => {
      const response = await fetch(endpoint, { method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
      return { status: response.status, body: await response.json() };
    };
    const init = await call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe('coderoom-workspace');
    const listed = await call(2, 'tools/list', {});
    expect(listed.body.result.tools.map((item: { name: string }) => item.name)).toEqual(['list_files', 'list_workspace', 'read_file', 'propose_file_edit', 'propose_new_entry']);
    const read = await call(3, 'tools/call', { name: 'read_file', arguments: { fileId: 'main' } });
    const file = JSON.parse(read.body.result.content[0].text);
    expect(file.text).toBe('hello\n');
    const secret = `ghp_${'a'.repeat(36)}`;
    live.getText('code').insert(0, `${secret}\n`);
    const blocked = await call(31, 'tools/call', { name: 'read_file', arguments: { fileId: 'main' } });
    expect(JSON.stringify(blocked.body)).not.toContain(secret);
    expect(JSON.stringify(blocked.body)).toMatch(/credential/);
    live.getText('code').delete(0, secret.length + 1);
    const queued = await call(4, 'tools/call', { name: 'propose_file_edit', arguments: { fileId: 'main', baseHash: file.hash, text: 'agent\n' } });
    expect(queued.status).toBe(200);
    expect(live.getText('code').toString()).toBe('hello\n');
    const proposal = bridge.pending(actor.sessionHash, room)[0];
    expect(proposal.text).toBe('agent\n');
    bridge.approve(actor.sessionHash, room, proposal.id);
    expect(live.getText('code').toString()).toBe('agent\n');
    const tree = JSON.parse((await call(5, 'tools/call', { name: 'list_workspace', arguments: {} })).body.result.content[0].text);
    const newFile = await call(6, 'tools/call', { name: 'propose_new_entry', arguments: { expectedVersion: tree.version, parentId: null, name: 'notes.md', kind: 'file', text: '# Agent notes\n' } });
    expect(newFile.status).toBe(200);
    expect(workspaces.exportSnapshot(room).entries.some(item => item.name === 'notes.md')).toBe(false);
    bridge.approve(actor.sessionHash, room, bridge.pending(actor.sessionHash, room)[0].id);
    expect(workspaces.exportSnapshot(room).entries.some(item => item.name === 'notes.md')).toBe(true);
    const client = new Client({ name: 'agent-test-client', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(endpoint), { requestInit: { headers: { Authorization: `Bearer ${token}` } } });
    try {
      await client.connect(transport);
      expect((await client.listTools()).tools.some(item => item.name === 'propose_new_entry')).toBe(true);
      const listedFiles = await client.callTool({ name: 'list_files', arguments: {} });
      expect(JSON.parse((listedFiles.content as { type: string; text: string }[])[0].text)).toHaveLength(2);
    } finally { await client.close(); }
    bridge.disconnect(actor.sessionHash, room);
    expect((await call(7, 'tools/list', {})).status).toBe(401);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    live.destroy(); rmSync(directory, { recursive: true, force: true });
  }
});
