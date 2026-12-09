import { expect, it } from 'vitest';
import type { IncomingMessage } from 'node:http';
import { viteHandshake } from './preview-hmr';

const request = (changes: Record<string, string> = {}) => ({
  method: 'GET', url: '/?token=vite-token', headers: {
    host: '127.0.0.1:4567', origin: 'http://127.0.0.1:4567', upgrade: 'websocket',
    'sec-websocket-protocol': 'vite-hmr', 'sec-websocket-version': '13',
    'sec-websocket-key': 'MTIzNDU2Nzg5MDEyMzQ1Ng==', cookie: 'private-session', ...changes,
  },
}) as unknown as IncomingMessage;

it('forwards a narrow Vite handshake without session cookies', () => {
  const value = viteHandshake(request(), 4567);
  expect(value).toContain('GET /?token=vite-token HTTP/1.1');
  expect(value).toContain('Host: 127.0.0.1:5173');
  expect(value).toContain('Sec-WebSocket-Protocol: vite-hmr');
  expect(value).not.toContain('private-session');
});

it('rejects cross-origin and non-HMR socket attempts', () => {
  for (const changes of [{ origin: 'https://evil.example' }, { host: 'evil.example' }, { 'sec-websocket-protocol': 'inspector' }, { 'sec-websocket-key': 'invalid' }] as Record<string, string>[]) expect(() => viteHandshake(request(changes), 4567)).toThrow();
  expect(() => viteHandshake({ ...request(), url: '/api/terminal' } as IncomingMessage, 4567)).toThrow();
});
