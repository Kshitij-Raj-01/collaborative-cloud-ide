import { createServer } from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { holdResponseUntilFlush } from './postgres-response';

let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; });

it('returns a database error instead of acknowledging a failed mutation', async () => {
  let failed = false;
  const server = createServer((_request, response) => {
    holdResponseUntilFlush(response, () => Promise.reject(new Error('database offline')), () => { failed = true; });
    response.setHeader('Set-Cookie', 'coderoom_session=unsaved');
    response.writeHead(201, { 'Content-Type': 'application/json' }).end('{"ok":true}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  close = () => new Promise(resolve => server.close(() => resolve()));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No listener.');
  const response = await fetch(`http://127.0.0.1:${address.port}/`);
  expect(response.status).toBe(503);
  expect(response.headers.get('set-cookie')).toBeNull();
  expect(await response.json()).toEqual({ error: 'Database write failed. The change was not saved.' });
  expect(failed).toBe(true);
});
