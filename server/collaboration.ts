import { Server } from '@hocuspocus/server';
import { Redis } from '@hocuspocus/extension-redis';
import * as Y from 'yjs';
import { WorkspaceStore, workspaceRequest } from './workspaces';
import { documentName as nameForFile } from '../src/workspace/files';
import { WorkspaceStorage } from './storage';
import { PostgresStore } from './postgres-store';
import { holdResponseUntilFlush } from './postgres-response';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { writeFileSync, unlinkSync } from 'node:fs';
import { AccessError, IdentityStore } from './identity';
import { identityRequest, type Revoke } from './identity-http';
import { RunManager } from './runs';
import { RuntimeQueue } from './runtime-queue';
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
import { proxyToPrimary, proxyToRemotePrimary } from './cluster-proxy';
import { clusterRpcRequest, clusterSecret, ClusterRpcClient, mergeDocumentState, primaryEndpoint } from './cluster-rpc';
import { syncListenAddress } from './cluster-network';
import { LanguageManager, languageRequest } from './language';
import { controlResponseHeaders, localControlHost, registrationAllowlist, sameOriginSafeFetch } from './request-security';
import { publicOrigin, previewDomain as configuredPreviewDomain } from './public-origin';
import { sandboxRuntimeArgs } from './container-policy';
import { connectionQuota, GlobalAdmission, type AdmissionResult } from './global-admission';
import { WorkspaceWorkerRegistry } from './workspace-worker-registry';
import { WorkspaceWorkerProxy } from './workspace-worker-proxy';

// Accounts and membership are enforced on loopback HTTP and document sync.
// Origin checks also prevent unrelated web pages from using local cookies.
const port = Number(process.env.COLLABORATION_PORT ?? 1234);
const webPort = Number(process.env.COLLABORATION_WEB_PORT ?? 5173);
for (const value of [port, webPort]) {
  if (!Number.isInteger(value) || value < 1024 || value > 65535) throw new Error('Invalid local development port');
}
const extraWebPorts = (process.env.COLLABORATION_EXTRA_WEB_PORTS ?? '').split(',').filter(Boolean).map(Number);
if (extraWebPorts.some(value => !Number.isInteger(value) || value < 1024 || value > 65535)) throw new Error('Invalid extra web port.');
const origins = new Set([webPort, ...extraWebPorts].flatMap(value => [`http://127.0.0.1:${value}`, `http://localhost:${value}`]));
const browserOrigin = publicOrigin(process.env.COLLABORATION_PUBLIC_ORIGIN);
if (browserOrigin) origins.add(browserOrigin);
const registrationEmails = registrationAllowlist(process.env.COLLABORATION_REGISTRATION_EMAILS);
if (process.env.COLLABORATION_SECURE_COOKIES !== undefined && !['0', '1'].includes(process.env.COLLABORATION_SECURE_COOKIES)) throw new Error('COLLABORATION_SECURE_COOKIES must be 0 or 1.');
const secureCookies = process.env.COLLABORATION_SECURE_COOKIES === '1';
// Validate before opening HTTP/WS ports, rather than waiting for the first job.
sandboxRuntimeArgs();
if (browserOrigin && (!secureCookies || registrationEmails === undefined)) throw new Error('Public origin requires secure cookies and an explicit registration allowlist.');
const previewDomain = configuredPreviewDomain(process.env.COLLABORATION_PREVIEW_DOMAIN, browserOrigin);
const previewPort = Number(process.env.COLLABORATION_PREVIEW_PORT ?? 1235);
if (previewDomain && (!Number.isInteger(previewPort) || previewPort < 1024 || previewPort > 65535 || previewPort === port)) throw new Error('Invalid public preview gateway port.');
const redisHost = process.env.COLLABORATION_REDIS_HOST;
const redisPort = Number(process.env.COLLABORATION_REDIS_PORT ?? 6379);
const maxConnections = Number(process.env.COLLABORATION_MAX_CONNECTIONS ?? 64);
if (!Number.isInteger(maxConnections) || maxConnections < 16 || maxConnections > 128) throw new Error('COLLABORATION_MAX_CONNECTIONS must be 16–128.');
const globalConnections = connectionQuota(process.env.COLLABORATION_GLOBAL_CONNECTIONS, 'COLLABORATION_GLOBAL_CONNECTIONS', 256, 10000);
const accountConnections = connectionQuota(process.env.COLLABORATION_ACCOUNT_CONNECTIONS, 'COLLABORATION_ACCOUNT_CONNECTIONS', 8, 32);
const primaryPort = process.env.COLLABORATION_PRIMARY_PORT ? Number(process.env.COLLABORATION_PRIMARY_PORT) : undefined;
const remotePrimary = primaryEndpoint(process.env.COLLABORATION_REMOTE_PRIMARY_URL);
const clusterKey = clusterSecret(process.env.COLLABORATION_CLUSTER_SECRET);
const clusterId = process.env.COLLABORATION_CLUSTER_ID;
if (clusterId !== undefined && !/^[a-z0-9][a-z0-9-]{2,63}$/.test(clusterId)) throw new Error('Invalid COLLABORATION_CLUSTER_ID.');
if (remotePrimary && (!redisHost || !clusterKey || !clusterId || primaryPort !== undefined)) throw new Error('Remote replica requires Redis, a cluster ID and secret, and no local primary port.');
const cluster = remotePrimary && clusterKey ? new ClusterRpcClient(remotePrimary, clusterKey) : undefined;
const listenAddress = syncListenAddress(process.env.COLLABORATION_LISTEN_ADDRESS, !!remotePrimary);
if (redisHost && (!Number.isInteger(redisPort) || redisPort < 1 || redisPort > 65535)) throw new Error('Invalid Redis port.');
if (primaryPort !== undefined && (!redisHost || !Number.isInteger(primaryPort) || primaryPort < 1024 || primaryPort > 65535 || primaryPort === port)) throw new Error('Replica needs Redis and a distinct primary port.');
const replica = primaryPort !== undefined || !!remotePrimary;
const languages = replica ? undefined : new LanguageManager();
const databaseMode = process.env.COLLABORATION_DATABASE ?? 'json';
if (!['json', 'sqlite', 'postgres'].includes(databaseMode)) throw new Error('COLLABORATION_DATABASE must be json, sqlite or postgres.');
const postgres = databaseMode === 'postgres' ? await PostgresStore.open(process.env.WORKSPACE_DATA_DIR ?? 'data/workspaces', process.env.COLLABORATION_DATABASE_URL ?? '') : undefined;
const storage = postgres ?? new WorkspaceStorage(process.env.WORKSPACE_DATA_DIR ?? 'data/workspaces', !!redisHost, databaseMode === 'sqlite');
// Servers sharing a workspace directory use the same Redis channel namespace.
const redisPrefix = clusterId ? `coderoom:${clusterId}` : `coderoom:${createHash('sha256').update(storage.directory.toLowerCase()).digest('hex').slice(0, 16)}`;
const admission = redisHost ? new GlobalAdmission(redisHost, redisPort, redisPrefix, globalConnections, accountConnections) : undefined;
const workspaces = new WorkspaceStore(storage);
// Existing editor regression tests explicitly use isolated, non-default ports.
const legacyTests = process.env.COLLABORATION_TEST_LEGACY === '1';
if (legacyTests && [1234, 43134].includes(port)) throw new Error('Legacy test mode is forbidden on the normal development ports.');
const identities = legacyTests || cluster ? undefined : new IdentityStore(join(storage.directory, '_identity.json'), workspaces.list().map(item => item.room), storage.database || postgres ? storage : undefined);
const queueMode = process.env.CODEROOM_RUNTIME_QUEUE === 'postgres';
if (process.env.CODEROOM_RUNTIME_QUEUE !== undefined && !queueMode) throw new Error('CODEROOM_RUNTIME_QUEUE must be postgres when set.');
if (queueMode && !postgres) throw new Error('PostgreSQL runtime queue requires COLLABORATION_DATABASE=postgres.');
const workerMode = process.env.CODEROOM_WORKSPACE_WORKERS === 'postgres';
if (process.env.CODEROOM_WORKSPACE_WORKERS !== undefined && !workerMode) throw new Error('CODEROOM_WORKSPACE_WORKERS must be postgres when set.');
if (workerMode && (!queueMode || !postgres || replica)) throw new Error('Workspace workers require the PostgreSQL runtime queue on the primary.');
if (queueMode && previewDomain && !workerMode) throw new Error('Public app preview requires workspace worker routing in queued mode.');
const workerSecret = process.env.CODEROOM_WORKER_SECRET;
if (workerMode && (!workerSecret || !/^[A-Za-z0-9_-]{43,128}$/.test(workerSecret))) throw new Error('Workspace workers require a random 32-byte CODEROOM_WORKER_SECRET.');
const workerRegistry = workerMode ? new WorkspaceWorkerRegistry(process.env.COLLABORATION_DATABASE_URL ?? '') : undefined;
await workerRegistry?.ready();
const runs = replica ? undefined : queueMode ? await RuntimeQueue.open(process.env.COLLABORATION_DATABASE_URL ?? '') : new RunManager(storage.directory);
const workspaceGit = replica ? undefined : new WorkspaceGit(storage.directory);
const github = new GithubPublisher();
const githubOAuth = new GithubOAuth(process.env.GITHUB_CLIENT_ID, process.env.GITHUB_CLIENT_SECRET, port, webPort, process.env.GITHUB_APP_SLUG, fetch, browserOrigin);
const chatgpt = identities && !replica ? new ChatGptConnection(storage.directory, port, webPort, fetch, ChatGptConnection.verifyIdToken, browserOrigin) : undefined;
const environments = replica || queueMode ? undefined : new EnvironmentManager(storage.directory);
const commands = environments ? new CommandManager(storage.directory, environments) : undefined;
const apps = identities && environments ? new AppManager(workspaces, environments, identities, webPort, undefined, extraWebPorts, previewDomain, browserOrigin) : undefined;
const workerProxy = workerRegistry && identities ? new WorkspaceWorkerProxy(workerRegistry, workerSecret!, identities, workspaces, previewDomain) : undefined;
let agentBridge: AgentBridge | undefined;
type Context = { sessionHash?: string; userId?: string; admission?: Extract<AdmissionResult, { status: 'accepted' }> };
const active = new Map<string, { room: string; documentName: string; context: Context; admission?: Extract<AdmissionResult, { status: 'accepted' }>; close: () => void; retry: () => void }>();
const userConnectionCount = (userId: string) => [...active.values()].filter(item => item.context.userId === userId).length;
const admit = async (userId: string) => {
  let result: AdmissionResult | undefined;
  try { result = await admission?.acquire(userId); }
  catch { throw Object.assign(new Error('Shared admission unavailable.'), { reason: 'admission-unavailable' }); }
  if (result && result.status !== 'accepted') throw Object.assign(new Error('Connection capacity reached.'), { reason: result.status === 'account_limit' ? 'account-capacity' : 'cluster-capacity' });
  return result;
};
const revoke: Revoke = async filter => {
  apps?.revoke(filter);
  if (filter.sessionHash) agentBridge?.disconnect(filter.sessionHash, filter.room);
  if (filter.sessionHash) github.disconnect(filter.sessionHash);
  if (filter.sessionHash) githubOAuth.revoke(filter.sessionHash);
  if (filter.sessionHash) chatgpt?.disconnect(filter.sessionHash);
  environments?.revoke(filter);
  commands?.revoke(filter);
  for (const item of active.values()) if ((!filter.room || item.room === filter.room) && (!filter.sessionHash || item.context.sessionHash === filter.sessionHash) && (!filter.userId || item.context.userId === filter.userId)) item.close();
  await runs?.revoke(filter);
  await workerProxy?.revoke(filter);
};
let storageFailed = false;
const server = new Server<Context>({
  name: `coderoom-${port}-${process.pid}`,
  extensions: redisHost ? [new Redis({ host: redisHost, port: redisPort, prefix: redisPrefix })] : [],
  port,
  address: listenAddress,
  quiet: true,
  stopOnSignals: false, // Our handler must finish Docker cleanup before exiting.
  debounce: 200,
  maxDebounce: 1000,
  websocketOptions: { maxPayload: 2 * 1024 * 1024 },
  async onUpgrade({ request, socket }) {
    if (!localControlHost(request.headers.host, port) || !origins.has(request.headers.origin ?? '')) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      // Hocuspocus uses a null rejection to signal a handled upgrade response.
      throw null;
    }
  },
  async onConnect({ documentName, requestHeaders, instance }) {
    if (storageFailed) throw new Error('Workspace storage unavailable. Keep local copies and restart the server.');
    postgres?.health();
    if (!origins.has(requestHeaders.get('origin') ?? '')) throw new Error('Local editor origin required');
    if (instance.getConnectionsCount() >= maxConnections) throw new Error('Server connection limit reached');

  },
  async onAuthenticate({ documentName, requestHeaders }) {
    postgres?.health();
    const room = documentName.split('~')[0];
    if (cluster) {
      const actor = await cluster.authorize(documentName, { cookie: requestHeaders.get('cookie') ?? '' });
      if (!admission && userConnectionCount(actor.userId) >= accountConnections) throw new Error('Too many open documents or tabs for this account. Close one to reconnect.');
      return { sessionHash: actor.sessionHash, userId: actor.userId, admission: await admit(actor.userId) };
    }
    if (replica) { identities?.refresh(); workspaces.sync(room); }
    const actor = identities?.fromCookie(requestHeaders.get('cookie') ?? undefined);
    if (actor) identities!.require(room, actor.id);
    workspaces.resolveDocument(documentName);
    if (!admission && actor && userConnectionCount(actor.id) >= accountConnections) throw new Error('Too many open documents or tabs for this account. Close one to reconnect.');
    return actor ? { sessionHash: actor.sessionHash, userId: actor.id, admission: await admit(actor.id) } : {};
  },
  async onRequest({ request, response, instance }) {
    try {
      if (postgres && request.method === 'POST') holdResponseUntilFlush(response, () => postgres.flush(), error => {
        storageFailed = true;
        console.error('PostgreSQL write failed. Stop serving and inspect the database.', error);
        instance.closeConnections();
      });
      controlResponseHeaders(response);
      postgres?.health();
      if (!localControlHost(request.headers.host, port)) throw new AccessError('Invalid local host.', 403);
      const inferredOrigin = sameOriginSafeFetch(request, browserOrigin);
      if (inferredOrigin) request.headers.origin = inferredOrigin;
      if (remotePrimary) { await proxyToRemotePrimary(request, response, remotePrimary); throw null; }
      if (replica) { await proxyToPrimary(request, response, primaryPort!); throw null; }
      if (await clusterRpcRequest(request, response, clusterKey, identities, workspaces)) throw null;
      if (identities && !agentBridge) agentBridge = new AgentBridge(identities, workspaces, (room, id) => instance.documents.get(nameForFile(room, id)));
      if (await agentMcpRequest(request, response, agentBridge, port)) throw null;
      if (await githubCallbackRequest(request, response, identities, githubOAuth, github)) throw null;
      if (await chatgptCallbackRequest(request, response, identities, chatgpt)) throw null;
      if (await identityRequest(request, response, identities, origins, revoke, registrationEmails, secureCookies)) throw null;
      if (!(request.url ?? '').startsWith('/api/')) return;
      if (storageFailed) {
        response.writeHead(503).end(JSON.stringify({ error: 'Workspace storage unavailable. Keep local copies and restart the server.' }));
        throw null;
      }
      if (await runRequest(request, response, workspaces, runs!, identities)) throw null;
      if (workerProxy && await workerProxy.request(request, response, { live: (room, id) => instance.documents.get(nameForFile(room, id)), removed: (room, id) => instance.closeConnections(nameForFile(room, id)) })) throw null;
      if (queueMode && /^\/api\/workspaces\/[a-z0-9-]+\/(?:environment|commands|app)(?:\/|$)/.test(new URL(request.url ?? '/', 'http://127.0.0.1').pathname)) throw new AccessError('This runtime needs a worker allocation. It is unavailable in queued file-run mode.', 503);
      if (await environmentRequest(request, response, workspaces, environments!, identities, { live: (room, id) => instance.documents.get(nameForFile(room, id)), removed: (room, id) => instance.closeConnections(nameForFile(room, id)) })) throw null;
      if (await commandRequest(request, response, commands!, identities, workspaces, apps)) throw null;
      if (apps && await appRequest(request, response, apps, environments!, identities)) throw null;
      if (await gitRequest(request, response, workspaces, workspaceGit!, identities)) throw null;
      if (await githubRequest(request, response, workspaces, workspaceGit!, identities, github, githubOAuth)) throw null;
      if (await agentRequest(request, response, identities, agentBridge)) throw null;
      if (await chatgptRequest(request, response, identities, chatgpt, agentBridge)) throw null;
      if (await searchRequest(request, response, workspaces, identities)) throw null;
      if (languages && await languageRequest(request, response, workspaces, identities, origins, languages)) throw null;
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
    postgres?.health();
    if (cluster) { await cluster.authorize(documentName, { sessionHash: context.sessionHash ?? '' }); return; }
    if (replica) identities?.refresh();
    if (identities) { const actor = identities.fromHash(context.sessionHash ?? ''); identities.require(documentName.split('~')[0], actor.id); }
    workspaces.resolveDocument(documentName);
  },
  async connected({ connection, context, socketId, documentName }) {
    const retry = () => connection.webSocket.close(4429, 'Connection capacity reached. Retry shortly.');
    if (active.size >= maxConnections) {
      retry();
      return;
    }
    // Two authentications can race while the eighth slot is still connecting.
    if (context.userId && userConnectionCount(context.userId) >= accountConnections) {
      retry();
      return;
    }
    active.set(`${socketId}:${documentName}`, { room: documentName.split('~')[0], documentName, context, admission: context.admission, close: () => connection.close({ code: 4401, reason: 'Session or workspace access ended.' }), retry });
    // Ask each already connected peer to republish its own presence, instead of
    // trusting stale equal-clock entries on the reconnecting client.
    connection.document.broadcastStateless('presence:refresh');
  },
  async onDisconnect({ socketId, documentName, context }) {
    const key = `${socketId}:${documentName}`;
    const item = active.get(key);
    active.delete(key);
    const lease = item?.admission ?? context.admission;
    if (lease) await admission?.release(lease.id, lease.userId).catch(() => { /* Lease expires if Redis is unavailable. */ });
  },
  async onLoadDocument({ documentName, document }) {
    postgres?.health();
    const state = cluster ? await cluster.load(documentName) : workspaces.loadDocument(documentName);
    if (state?.length) Y.applyUpdate(document, state);
    // Empty shared documents start empty. Never seed a browser's local draft
    // into a shared room, which would duplicate/merge unrelated initial text.
  },
  async onChange({ documentName, document, instance }) {
    try {
      if (cluster) await cluster.save(documentName, Y.encodeStateAsUpdate(document));
      else if (redisHost) mergeDocumentState(workspaces, documentName, Y.encodeStateAsUpdate(document));
      else workspaces.saveDocument(documentName, Y.encodeStateAsUpdate(document));
      await postgres?.flush();
    } catch (error) {
      // Hocuspocus does not await onChange for a durable acknowledgement.
      // Stop accepting work after a failed write instead of silently continuing.
      storageFailed = true;
      console.error('Workspace persistence failed. Preserve browser copies before restarting.', error);
      instance.closeConnections();
    }
  },
});

await admission?.ready();
await server.listen();
if (previewDomain) { if (workerProxy) await workerProxy.listenPreview(previewPort); else await apps?.listenGateway(previewPort); }
// Offline backups require a quiescent data directory. Keep a marker until the
// process finishes shutdown; a crash leaves it behind for operator inspection.
const activeMarker = join(storage.directory, `_active-${port}-${process.pid}.lock`);
writeFileSync(activeMarker, String(process.pid), { flag: 'wx', mode: 0o600 });
const expiry = setInterval(() => {
  try { postgres?.health(); } catch { storageFailed = true; server.hocuspocus.closeConnections(); return; }
  if (admission) for (const item of active.values()) if (item.admission) void admission.renew(item.admission.id, item.admission.userId).then(valid => { if (!valid) item.retry(); }).catch(() => item.retry());
  if (cluster) {
    for (const item of active.values()) void cluster.authorize(item.documentName, { sessionHash: item.context.sessionHash ?? '' }).catch(() => item.close());
    return;
  }
  if (!identities) return;
  if (replica) identities.refresh();
  github.prune(session => { try { identities.fromHash(session); return true; } catch { return false; } });
  githubOAuth.prune(session => { try { identities.fromHash(session); return true; } catch { return false; } });
  runs?.checkAccess();
  for (const item of active.values()) try { const actor = identities.fromHash(item.context.sessionHash ?? ''); identities.require(item.room, actor.id); workspaces.resolveDocument(item.documentName); } catch { item.close(); }
}, 5000);
expiry.unref();
// Imports can change a persisted document while it is open only on the other
// node. Reconcile the shared snapshot into each live Y.Doc; Yjs applies only
// missing updates and Redis forwards the resulting delta.
let refreshing = false;
const sharedRefresh = redisHost ? setInterval(() => {
  if (storageFailed) return;
  if (refreshing) return;
  refreshing = true;
  void (async () => { for (const documentName of new Set([...active.values()].map(item => item.documentName))) {
    try {
      const live = server.hocuspocus.documents.get(documentName), saved = cluster ? await cluster.load(documentName) : workspaces.loadDocument(documentName);
      if (live && saved) Y.applyUpdate(live, saved, 'shared-storage');
    } catch (error) {
      console.error('Shared document refresh failed', error);
      server.hocuspocus.closeConnections(documentName);
    }
  } })().finally(() => { refreshing = false; });
}, 1000) : undefined;
sharedRefresh?.unref();
console.log(`Local collaboration server: ws://127.0.0.1:${port}; workspace data: ${storage.directory}`);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGQUIT'] as const) {
  process.once(signal, () => { apps?.shutdown(); languages?.shutdown(); clearInterval(expiry); if (sharedRefresh) clearInterval(sharedRefresh); void (commands?.shutdown() ?? Promise.resolve()).then(() => Promise.all([runs?.shutdown(), workspaceGit?.shutdown(), environments?.shutdown(), workerProxy?.shutdown(), workerRegistry?.shutdown()])).then(async () => { try { await postgres?.shutdown(); } catch (error) { console.error('PostgreSQL shutdown failed', error); process.exitCode = 1; } }).then(() => server.destroy()).then(async () => { if (admission) { await Promise.allSettled([...active.values()].map(item => item.admission && admission.release(item.admission.id, item.admission.userId))); admission.close(); } storage.close(); try { unlinkSync(activeMarker); } catch (error) { console.error('Could not clear active-server marker', error); } process.exit(process.exitCode ?? 0); }).catch(error => { console.error('Shutdown failed', error); process.exitCode = 1; }); });
}
