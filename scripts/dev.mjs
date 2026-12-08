import { createServer } from 'node:net';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { concurrently } from 'concurrently';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');

function port(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1024 || number > 65535) throw new Error('Development ports must be integers from 1024 to 65535.');
  return number;
}
function available(port) {
  return new Promise((resolve, reject) => {
    const server = createServer(); server.once('error', reject);
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => server.close(error => error ? reject(error) : resolve()));
  });
}
export async function developmentPorts(env = process.env) {
  const web = port(env.COLLABORATION_WEB_PORT ?? 5173); await available(web);
  let sync = port(env.COLLABORATION_PORT ?? 1234);
  try { await available(sync); }
  catch (error) {
    // EADDRINUSE may be another backend using the same data directory: fail
    // rather than starting a second server. Only an implicit reserved port falls back.
    if (env.COLLABORATION_PORT || error.code !== 'EACCES') throw error;
    sync = 43134; await available(sync);
  }
  if (sync === web) throw new Error('Frontend and backend ports must be different.');
  return { web, sync };
}
async function main() {
  const { web, sync } = await developmentPorts();
  console.log(`Editor: http://127.0.0.1:${web}/ · collaboration: ws://127.0.0.1:${sync}`);
  if (sync !== 1234 && !process.env.COLLABORATION_PORT) console.log('The default backend port is reserved by the OS; using the available local fallback.');
  if (process.argv.includes('--check')) return;
  const env = { COLLABORATION_PORT: String(sync), COLLABORATION_WEB_PORT: String(web), VITE_COLLABORATION_URL: `ws://127.0.0.1:${sync}`, COLLABORATION_TEST_LEGACY: '0' };
  const { result } = concurrently([{ name: 'web', command: `npm run dev:web -- --port ${web}`, env }, { name: 'sync', command: 'npm run dev:sync', env }], { killOthersOn: ['failure', 'success'], prefix: 'name' });
  await result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error instanceof Error ? error.message : 'Development services stopped.'); process.exitCode = 1; });
