import type { IncomingMessage } from 'node:http';
import { AccessError } from './identity';

// Only Vite's HMR protocol passes this gateway. Rebuild the handshake from
// validated fields so cookies and arbitrary browser headers never reach the
// project process.
export function viteHandshake(request: IncomingMessage, previewPort: number): string {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${previewPort}`);
  if (request.method !== 'GET') throw new AccessError('GET required.', 405);
  if (url.pathname !== '/' || (request.url?.length ?? 0) > 512) throw new AccessError('Unknown preview WebSocket path.', 404);
  if (![`http://127.0.0.1:${previewPort}`, `http://localhost:${previewPort}`].includes(request.headers.origin ?? '')) throw new AccessError('Preview origin required.', 403);
  if (![`127.0.0.1:${previewPort}`, `localhost:${previewPort}`].includes(request.headers.host ?? '')) throw new AccessError('Invalid preview host.', 403);
  if (request.headers.upgrade?.toLowerCase() !== 'websocket' || request.headers['sec-websocket-protocol'] !== 'vite-hmr' || request.headers['sec-websocket-version'] !== '13') throw new AccessError('Vite HMR protocol required.', 400);
  const key = request.headers['sec-websocket-key'];
  if (typeof key !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(key)) throw new AccessError('Invalid WebSocket key.', 400);
  return `GET ${url.pathname}${url.search} HTTP/1.1\r\nHost: 127.0.0.1:5173\r\nOrigin: http://127.0.0.1:5173\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Protocol: vite-hmr\r\n\r\n`;
}
