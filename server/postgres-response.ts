import type { ServerResponse } from 'node:http';

// Hold mutation responses until the queued PostgreSQL writes have committed.
// A failed write must never be acknowledged as a successful API mutation.
export function holdResponseUntilFlush(response: ServerResponse, flush: () => Promise<void>, failed: (error: unknown) => void) {
  const writeHead = response.writeHead;
  const end = response.end;
  let head: unknown[] | undefined;
  let ending = false;
  response.writeHead = ((...args: unknown[]) => { head = args; return response; }) as typeof response.writeHead;
  response.end = ((...args: unknown[]) => {
    if (ending) return response;
    ending = true;
    void flush().then(() => {
      response.writeHead = writeHead;
      response.end = end;
      if (head) (writeHead as (...values: unknown[]) => ServerResponse).apply(response, head);
      (end as (...values: unknown[]) => ServerResponse).apply(response, args);
    }).catch(error => {
      failed(error);
      if (response.headersSent) { response.destroy(); return; }
      response.writeHead = writeHead;
      response.end = end;
      response.removeHeader('Set-Cookie');
      response.statusCode = 503;
      response.setHeader('Content-Type', 'application/json');
      response.setHeader('Cache-Control', 'no-store');
      (end as (...values: unknown[]) => ServerResponse).apply(response, [JSON.stringify({ error: 'Database write failed. The change was not saved.' })]);
    });
    return response;
  }) as typeof response.end;
}
