import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { CommandManager } from './commands';
import type { WorkspaceStore } from './workspaces';
import { workspaceSources } from '../src/workspace/source';
import { nodeDebugCommand } from '../src/workspace/project-check';
import type { AppManager } from './app-manager';

export async function commandRequest(request: IncomingMessage, response: ServerResponse, commands: CommandManager, identities: IdentityStore | undefined, workspaces: WorkspaceStore, apps?: AppManager): Promise<boolean> {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  const match = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/commands(?:\/(cancel|clear|input|resize|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}))?$/.exec(path);
  if (!match) return false;
  if (!identities) throw new AccessError('Sign in to use workspace commands.');
  const actor = identities.fromCookie(request.headers.cookie); const room = match[1]; identities.require(room, actor.id, request.method !== 'GET');
  if (request.method === 'GET' && !match[2]) { response.end(JSON.stringify({ ...commands.status(room,actor.sessionHash), owner: identities.role(room, actor.id) === 'owner' })); return true; }
  if (request.method === 'GET' && match[2] && !['cancel', 'clear','input','resize'].includes(match[2])) { response.end(JSON.stringify({ command: commands.result(room, match[2]) })); return true; }
  if (request.method !== 'POST' || (match[2] && !['cancel', 'clear','input','resize'].includes(match[2]))) throw new AccessError('Unsupported command request.', 405);
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > (!match[2] ? 32768 : match[2]==='input'?16384:4096)) throw new AccessError('Command request too large.', 413); chunks.push(Buffer.from(chunk)); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AccessError('Invalid JSON.', 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AccessError('Invalid command request.', 400);
  const authorize = () => { const current = identities.fromHash(actor.sessionHash); identities.require(room, current.id, true); }; authorize();
  if(match[2]==='input'){response.end(JSON.stringify(await commands.input(room,body.commandId,body.messageId,body.data,actor)));return true;}
  if(match[2]==='resize'){await commands.resize(room,body.commandId,body.columns,body.rows,actor);response.end('{}');return true;}
  if (match[2] === 'clear') { commands.clear(room); response.end(JSON.stringify({ command: null })); return true; }
  if (!match[2]) identities.recordAudit(room, actor, 'command.start_requested', body.requestId);
  let debug = false, script = false, text = body.command;
  if (!match[2] && body.scriptName !== undefined) {
    if (!apps || body.command || body.stdin || body.interactive || body.debugFileId !== undefined) throw new AccessError('Choose one saved package script without custom input.', 400);
    text = apps.projectScript(room, body.projectId, body.scriptName, body.generation);
    script = true;
  }
  if (!match[2] && body.debugFileId !== undefined) {
    if (typeof body.debugFileId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.debugFileId) || body.command || body.stdin || body.interactive !== true) throw new AccessError('Choose a Node source file for interactive debugging.', 400);
    const entry = workspaceSources(workspaces.exportSnapshot(room)).find(item => item.id === body.debugFileId && item.kind === 'file' && /\.[cm]?js$/.test(item.path));
    if (!entry) throw new AccessError('Node source file not found.', 404);
    text = nodeDebugCommand(entry.path); debug = true;
  }
  const command = match[2] === 'cancel' ? commands.cancel(room, body.commandId) : commands.start(room, body.generation, text, body.requestId, actor, authorize, body.stdin, body.interactive, debug, script);
  response.writeHead(202).end(JSON.stringify({ command })); return true;
}
