import { Server } from '@hocuspocus/server';
import * as Y from 'yjs';
import { WorkspaceStore, workspaceRequest } from './workspaces';
import { documentName as nameForFile } from '../src/workspace/files';
import { WorkspaceStorage } from './storage';
import { join } from 'node:path';
import { AccessError, IdentityStore } from './identity';
import { identityRequest, type Revoke } from './identity-http';
import { RunManager } from './runs';
import { runRequest } from './run-http';
import { WorkspaceGit } from './git';
import { gitRequest } from './git-http';
import { GithubPublisher } from './github';
import { GithubOAuth } from './github-oauth';
import { githubCallbackRequest, githubRequest } from './github-http';
import { searchRequest } from './search-http';
import { previewRequest } from './preview-http';
import { EnvironmentManager } from './environments';
import { environmentRequest } from './environment-http';
import { CommandManager } from './commands';
import { commandRequest } from './command-http';
import { AppManager } from './app-manager';
import { appRequest } from './app-http';
import { AgentBridge } from './agent-bridge';
import { agentMcpRequest, agentRequest } from './agent-http';
import { ChatGptConnection } from './chatgpt';
import { chatgptCallbackRequest, chatgptRequest } from './chatgpt-http';

// Accounts and membership are enforced on loopback HTTP and document sync.
// Origin checks also prevent unrelated web pages from using local cookies.
const port = Number(process.env.COLLABORATION_PORT ?? 1234);
const webPort = Number(process.env.COLLABORATION_WEB_PORT ?? 5173);
for (const value of [port, webPort]) {
  if (!Number.isInteger(value) || value < 1024 || value > 65535) throw new Error('Invalid local development port');
}
const origins = new Set([`http://127.0.0.1:${webPort}`, `http://localhost:${webPort}`]);
const storage = new WorkspaceStorage(process.env.WORKSPACE_DATA_DIR ?? 'data/workspaces');
const workspaces = new WorkspaceStore(storage);
// Existing editor regression tests explicitly use isolated, non-default ports.
const legacyTests = process.env.COLLABORATION_TEST_LEGACY === '1';
if (legacyTests && [1234, 43134].includes(port)) throw new Error('Legacy test mode is forbidden on the normal development ports.');
const identities = legacyTests ? undefined : new IdentityStore(join(storage.directory, '_identity.json'), workspaces.list().map(item => item.room));
const runs = new RunManager(storage.directory);
const workspaceGit = new WorkspaceGit(storage.directory);
const github = new GithubPublisher();
const githubOAuth = new GithubOAuth(process.env.GITHUB_CLIENT_ID, process.env.GITHUB_CLIENT_SECRET, port, webPort, process.env.GITHUB_APP_SLUG);
const chatgpt = identities ? new ChatGptConnection(storage.directory, port, webPort) : undefined;
const environments = new EnvironmentManager(storage.directory);
const commands = new CommandManager(storage.directory, environments);
const apps = identities ? new AppManager(workspaces, environments, identities, webPort) : undefined;
let agentBridge: AgentBridge | undefined;
type Context = { sessionHash?: string; userId?: string };
const active = new Map<string, { room: string; context: Context; close: () => void }>();
const MAX_USER_CONNECTIONS = 8;
const userConnectionCount = (userId: string) => [...active.values()].filter(item => item.context.userId === userId).length;
const revoke: Revoke = filter => {
  apps?.revoke(filter);
  if (filter.sessionHash) agentBridge?.disconnect(filter.sessionHash, filter.room);
  if (filter.sessionHash) github.disconnect(filter.sessionHash);
  if (filter.sessionHash) githubOAuth.revoke(filter.sessionHash);
  if (filter.sessionHash) chatgpt?.disconnect(filter.sessionHash);
  runs.revoke(filter);
  environments.revoke(filter);
  commands.revoke(filter);
  for (const item of active.values()) if ((!filter.room || item.room === filter.room) && (!filter.sessionHash || item.context.sessionHash === filter.sessionHash) && (!filter.userId || item.context.userId === filter.userId)) item.close();
};
let storageFailed = false;
const server = new Server<Context>({
  port,
  address: '127.0.0.1',
  quiet: true,
  stopOnSignals: false, // Our handler must finish Docker cleanup before exiting.
  debounce: 200,
  maxDebounce: 1000,
  websocketOptions: { maxPayload: 2 * 1024 * 1024 },
  async onUpgrade({ request, socket }) {
    if (!origins.has(request.headers.origin ?? '')) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      // Hocuspocus uses a null rejection to signal a handled upgrade response.
      throw null;
    }
  },
  async onConnect({ documentName, requestHeaders, instance }) {
    if (storageFailed) throw new Error('Workspace storage unavailable. Keep local copies and restart the server.');
    if (!origins.has(requestHeaders.get('origin') ?? '')) throw new Error('Local editor origin required');
    if (instance.getConnectionsCount() >= 16) throw new Error('Local connection limit reached');

  },
  async onAuthenticate({ documentName, requestHeaders }) {
    const room = documentName.split('~')[0];
    const actor = identities?.fromCookie(requestHeaders.get('cookie') ?? undefined);
    if (actor) identities!.require(room, actor.id);
    workspaces.resolveDocument(documentName);
    if (actor && userConnectionCount(actor.id) >= MAX_USER_CONNECTIONS) throw new Error('Too many open documents or tabs for this account. Close one to reconnect.');
    return actor ? { sessionHash: actor.sessionHash, userId: actor.id } : {};
  },
  async onRequest({ request, response, instance }) {
    try {
      if (identities && !agentBridge) agentBridge = new AgentBridge(identities, workspaces, (room, id) => instance.documents.get(nameForFile(room, id)));
      if (await agentMcpRequest(request, response, agentBridge, port)) throw null;
      if (await githubCallbackRequest(request, response, identities, githubOAuth, github)) throw null;
      if (await chatgptCallbackRequest(request, response, identities, chatgpt)) throw null;
      if (await identityRequest(request, response, identities, origins, revoke)) throw null;
      if (!(request.url ?? '').startsWith('/api/')) return;
      if (storageFailed) {
        response.writeHead(503).end(JSON.stringify({ error: 'Workspace storage unavailable. Keep local copies and restart the server.' }));
        throw null;
      }
      if (await runRequest(request, response, workspaces, runs, identities)) throw null;
      if (await environmentRequest(request, response, workspaces, environments, identities, { live: (room, id) => instance.documents.get(nameForFile(room, id)), removed: (room, id) => instance.closeConnections(nameForFile(room, id)) })) throw null;
      if (await commandRequest(request, response, commands, identities, workspaces)) throw null;
      if (apps && await appRequest(request, response, apps, environments, identities)) throw null;
      if (await gitRequest(request, response, workspaces, workspaceGit, identities)) throw null;
      if (await githubRequest(request, response, workspaces, workspaceGit, identities, github, githubOAuth)) throw null;
      if (await agentRequest(request, response, identities, agentBridge)) throw null;
      if (await chatgptRequest(request, response, identities, chatgpt, agentBridge)) throw null;
      if (await searchRequest(request, response, workspaces, identities)) throw null;
      if (previewRequest(request, response, workspaces, identities)) throw null;
      const actor = identities?.fromCookie(request.headers.cookie);
      if (await workspaceRequest(request, response, workspaces, origins, (room, id) => {
        instance.closeConnections(nameForFile(room, id));
      }, actor ? { actor, identities: identities! } : undefined)) throw null;
    } catch (error) {
      if (error === null) throw null;
      response.writeHead(error instanceof AccessError ? error.status : 500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: error instanceof AccessError ? error.message : 'Account service unavailable. Preserve open work and check the server.' }));
      throw null;
    }
  },
  async beforeHandleMessage({ documentName, context }) {
    if (storageFailed) throw new Error('Workspace storage unavailable.');
    if (identities) { const actor = identities.fromHash(context.sessionHash ?? ''); identities.require(documentName.split('~')[0], actor.id); }
    workspaces.resolveDocument(documentName);
  },
  async connected({ connection, context, socketId, documentName }) {
    // Two authentications can race while the eighth slot is still connecting.
    if (context.userId && userConnectionCount(context.userId) >= MAX_USER_CONNECTIONS) {
      connection.close({ code: 4429, reason: 'Account connection limit reached. Close another tab.' });
      return;
    }
    active.set(`${socketId}:${documentName}`, { room: documentName.split('~')[0], context, close: () => connection.close({ code: 4401, reason: 'Session or workspace access ended.' }) });
    // Ask each already connected peer to republish its own presence, instead of
    // trusting stale equal-clock entries on the reconnecting client.
    connection.document.broadcastStateless('presence:refresh');
  },
  async onDisconnect({ socketId, documentName }) { active.delete(`${socketId}:${documentName}`); },
  async onLoadDocument({ documentName, document }) {
    const state = workspaces.loadDocument(documentName);
    if (state?.length) Y.applyUpdate(document, state);
    // Empty shared documents start empty. Never seed a browser's local draft
    // into a shared room, which would duplicate/merge unrelated initial text.
  },
  async onChange({ documentName, document, instance }) {
    try {
      workspaces.saveDocument(documentName, Y.encodeStateAsUpdate(document));
    } catch (error) {
      // Hocuspocus does not await onChange for a durable acknowledgement.
      // Stop accepting work after a failed write instead of silently continuing.
      storageFailed = true;
      console.error('Workspace persistence failed. Preserve browser copies before restarting.', error);
      instance.closeConnections();
    }
  },
});

await server.listen();
const expiry = setInterval(() => {
  if (!identities) return;
  github.prune(session => { try { identities.fromHash(session); return true; } catch { return false; } });
  githubOAuth.prune(session => { try { identities.fromHash(session); return true; } catch { return false; } });
  runs.checkAccess();
  for (const item of active.values()) try { const actor = identities.fromHash(item.context.sessionHash ?? ''); identities.require(item.room, actor.id); } catch { item.close(); }
}, 5000);
expiry.unref();
console.log(`Local collaboration server: ws://127.0.0.1:${port}; workspace data: ${storage.directory}`);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGQUIT'] as const) {
  process.once(signal, () => { apps?.shutdown(); void commands.shutdown().then(() => Promise.all([runs.shutdown(), workspaceGit.shutdown(), environments.shutdown()])).then(() => server.destroy()).then(() => process.exit(0)); });
}
