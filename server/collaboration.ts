import { Server } from '@hocuspocus/server';
import * as Y from 'yjs';
import { WorkspaceStore, workspaceRequest } from './workspaces';
import { documentName as nameForFile } from '../src/workspace/files';
import { WorkspaceStorage } from './storage';

// This prototype is deliberately loopback-only and has no account system.
// Origin checks prevent ordinary unrelated web pages from joining local rooms.
const port = Number(process.env.COLLABORATION_PORT ?? 1234);
const webPort = Number(process.env.COLLABORATION_WEB_PORT ?? 5173);
for (const value of [port, webPort]) {
  if (!Number.isInteger(value) || value < 1024 || value > 65535) throw new Error('Invalid local development port');
}
const origins = new Set([`http://127.0.0.1:${webPort}`, `http://localhost:${webPort}`]);
const storage = new WorkspaceStorage(process.env.WORKSPACE_DATA_DIR ?? 'data/workspaces');
const workspaces = new WorkspaceStore(storage);
let storageFailed = false;
const server = new Server({
  port,
  address: '127.0.0.1',
  quiet: true,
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
    workspaces.resolveDocument(documentName);
    if (instance.getConnectionsCount() >= 16) throw new Error('Local connection limit reached');

  },
  async onRequest({ request, response, instance }) {
    if (storageFailed) {
      const origin = request.headers.origin ?? '';
      if (origins.has(origin)) response.setHeader('Access-Control-Allow-Origin', origin);
      response.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ error: 'Workspace storage unavailable. Keep local copies and restart the server.' }));
      throw null;
    }
    if (await workspaceRequest(request, response, workspaces, origins, (room, id) => {
      instance.closeConnections(nameForFile(room, id));
    })) throw null;
  },
  async beforeHandleMessage({ documentName }) {
    if (storageFailed) throw new Error('Workspace storage unavailable.');
    workspaces.resolveDocument(documentName);
  },
  async connected({ connection }) {
    // Ask each already connected peer to republish its own presence, instead of
    // trusting stale equal-clock entries on the reconnecting client.
    connection.document.broadcastStateless('presence:refresh');
  },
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
console.log(`Local collaboration server: ws://127.0.0.1:${port}; workspace data: ${storage.directory}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void server.destroy().then(() => process.exit(0)); });
}
