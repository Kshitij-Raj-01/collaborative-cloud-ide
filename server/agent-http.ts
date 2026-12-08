import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import * as z from 'zod/v4';
import { AccessError, type IdentityStore } from './identity';
import { AgentBridge } from './agent-bridge';

async function jsonBody(request: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > limit) throw new AccessError('Request too large.', 413); chunks.push(Buffer.from(chunk)); }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Invalid JSON below. */ }
  throw new AccessError('Invalid JSON.', 400);
}

export async function agentRequest(request: IncomingMessage, response: ServerResponse, identities: IdentityStore | undefined, bridge: AgentBridge | undefined): Promise<boolean> {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  const match = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/agent(?:\/(connect|disconnect|approve|dismiss))?$/.exec(path);
  if (!match) return false;
  if (!identities || !bridge) throw new AccessError('Sign in to connect an AI agent.', 401);
  const room = match[1], action = match[2];
  const actor = identities.fromCookie(request.headers.cookie); identities.require(room, actor.id);
  response.setHeader('Cache-Control', 'no-store');
  if (request.method === 'GET' && !action) {
    response.end(JSON.stringify({ expiresAt: bridge.status(actor.sessionHash, room), proposals: bridge.pending(actor.sessionHash, room) })); return true;
  }
  if (request.method !== 'POST') throw new AccessError('Unsupported AI connection request.', 405);
  const body = await jsonBody(request, 4096);
  const current = identities.fromHash(actor.sessionHash); identities.require(room, current.id);
  if (action === 'connect') {
    const grant = bridge.create(actor.sessionHash, room);
    response.end(JSON.stringify(grant)); return true;
  }
  if (action === 'disconnect') { bridge.disconnect(actor.sessionHash, room); response.end(JSON.stringify({ ok: true })); return true; }
  if (typeof body.id !== 'string') throw new AccessError('Choose an AI proposal.', 400);
  if (action === 'dismiss') { bridge.dismiss(actor.sessionHash, room, body.id); response.end(JSON.stringify({ ok: true })); return true; }
  if (action === 'approve') { response.end(JSON.stringify(bridge.approve(actor.sessionHash, room, body.id))); return true; }
  throw new AccessError('Unknown AI connection request.', 404);
}

export async function agentMcpRequest(request: IncomingMessage, response: ServerResponse, bridge: AgentBridge | undefined, port: number): Promise<boolean> {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  const match = /^\/mcp\/([a-z0-9][a-z0-9-]{2,47})$/.exec(path);
  if (!match) return false;
  if (!bridge) throw new AccessError('AI connections are unavailable.', 503);
  response.setHeader('Cache-Control', 'no-store');
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host ?? '') || request.headers.origin) throw new AccessError('Local MCP client required.', 403);
  if (request.method !== 'POST') throw new AccessError('MCP POST required.', 405);
  const token = /^Bearer ([\w-]{43})$/.exec(request.headers.authorization ?? '')?.[1] ?? '';
  const grant = bridge.authorize(token, match[1]);
  const body = await jsonBody(request, 128 * 1024);
  const server = new McpServer({ name: 'coderoom-workspace', version: '1.0.0' }, { instructions: 'Use list_files and read_file before proposing edits. propose_file_edit only queues a change; the CodeRoom user reviews and approves it. Never assume a queued proposal was applied.' });
  const content = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });
  server.registerTool('list_files', { description: 'List text files in the authorized CodeRoom workspace.', inputSchema: {} }, async () => content(bridge.listFiles(grant)));
  server.registerTool('list_workspace', { description: 'List the current workspace tree, folder IDs and version before proposing a new file or folder.', inputSchema: {} }, async () => content(bridge.listWorkspace(grant)));
  server.registerTool('read_file', { description: 'Read one CodeRoom file and its SHA-256 hash before editing.', inputSchema: { fileId: z.string() } }, async ({ fileId }) => content(bridge.readFile(grant, fileId)));
  server.registerTool('propose_file_edit', { description: 'Queue a complete replacement for one file. The CodeRoom user must approve it; stale base hashes are rejected.', inputSchema: { fileId: z.string(), baseHash: z.string(), text: z.string().max(100 * 1024) } }, async ({ fileId, baseHash, text }) => content(bridge.propose(grant, fileId, baseHash, text)));
  server.registerTool('propose_new_entry', { description: 'Queue a new text file or empty folder for user approval. First call list_workspace for its current version and parent folder ID.', inputSchema: { expectedVersion: z.number().int().nonnegative(), parentId: z.string().nullable(), name: z.string(), kind: z.enum(['file', 'folder']), text: z.string().max(100 * 1024) } }, async ({ expectedVersion, parentId, name, kind, text }) => content(bridge.proposeCreate(grant, expectedVersion, parentId, name, kind, text)));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    await transport.handleRequest(request, response, body);
  } finally {
    await transport.close();
    await server.close();
  }
  return true;
}
