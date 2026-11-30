import { Server } from '@hocuspocus/server';
import * as Y from 'yjs';

// This prototype is deliberately loopback-only and has no account system.
// Origin checks prevent ordinary unrelated web pages from joining local rooms.
const origins = new Set(['http://127.0.0.1:5173', 'http://localhost:5173']);
const rooms = new Map<string, Uint8Array>();
const server = new Server({
  port: 1234,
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
    if (!origins.has(requestHeaders.get('origin') ?? '')) throw new Error('Local editor origin required');
    if (!/^[a-z0-9][a-z0-9-]{2,47}$/.test(documentName)) throw new Error('Invalid room name');
    if (!rooms.has(documentName) && rooms.size >= 32) throw new Error('Local room limit reached; restart server');
    if (instance.getConnectionsCount() >= 16) throw new Error('Local connection limit reached');
    // Reserve the room synchronously so parallel first joins cannot bypass limit.
    if (!rooms.has(documentName)) rooms.set(documentName, new Uint8Array());
  },
  async onLoadDocument({ documentName, document }) {
    const state = rooms.get(documentName);
    if (state?.length) Y.applyUpdate(document, state);
    // Empty shared documents start empty. Never seed a browser's local draft
    // into a shared room, which would duplicate/merge unrelated initial text.
  },
  async onChange({ documentName, document }) {
    rooms.set(documentName, Y.encodeStateAsUpdate(document));
  },
});

await server.listen();
console.log('Local collaboration server: ws://127.0.0.1:1234 (memory only)');
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void server.destroy().then(() => process.exit(0)); });
}
