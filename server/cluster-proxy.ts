import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';

// Replica HTTP traffic goes to the single API owner. The target is a fixed
// loopback port; browser-supplied URLs cannot change the destination.
export async function proxyToPrimary(request: IncomingMessage, response: ServerResponse, port: number) {
  await new Promise<void>(resolve => {
    const upstream = httpRequest({ hostname: '127.0.0.1', port, path: request.url ?? '/', method: request.method, headers: { ...request.headers, host: `127.0.0.1:${port}` }, timeout: 10000 }, result => {
      response.writeHead(result.statusCode ?? 502, result.headers);
      result.pipe(response); result.once('end', resolve);
    });
    upstream.once('error', () => { if (!response.headersSent) response.writeHead(502); response.end(); resolve(); });
    upstream.once('timeout', () => upstream.destroy(new Error('Primary server timed out.')));
    request.pipe(upstream);
  });
}
