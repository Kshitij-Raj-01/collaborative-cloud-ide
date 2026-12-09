import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { AccessError } from './identity';
import { EnvironmentDocker } from './environment-docker';

const docker = process.platform === 'win32' ? 'docker.exe' : 'docker';
const identifier = /^coderoom-env-[a-f0-9-]{36}$/;
const instancePattern = /^[a-f0-9]{24}$/;

function call(args: string[], timeout = 10000, maxBuffer = 8 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => execFile(docker, args, { shell: false, windowsHide: true, timeout, maxBuffer, encoding: 'utf8' }, (error, stdout, stderr) => error ? reject(new Error((stderr || error.message).slice(0, 1000))) : resolve(stdout)));
}

// A fixed program fetches only the container's loopback dev server. The browser
// never receives Docker credentials or a routable container network endpoint.
const fetchScript = `const http=require('node:http');const path=process.argv[1];let size=0;const request=http.get({host:'127.0.0.1',port:5173,path,timeout:5000},response=>{const parts=[];response.on('data',part=>{size+=part.length;if(size>4194304)request.destroy(new Error('App response too large'));else parts.push(part)});response.on('end',()=>process.stdout.write(JSON.stringify({status:response.statusCode,type:response.headers['content-type']||'application/octet-stream',body:Buffer.concat(parts).toString('base64')})))});request.on('timeout',()=>request.destroy(new Error('App response timed out')));request.on('error',error=>{console.error(error.message);process.exitCode=1})`;

// Docker Desktop bind mounts do not reliably deliver filesystem watch events.
// This bounded supervisor checks the small saved project and restarts only its
// Node child after an edit, leaving the environment and preview origin alive.
const nodeSupervisor = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const entry = process.argv[1];
const root = process.cwd();
const log = fs.createWriteStream('/tmp/coderoom-app.log', { flags: 'w' });
let child;
let restarting = false;
function fingerprint() {
  const hash = crypto.createHash('sha256');
  function walk(directory) {
    for (const item of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (item.name === 'node_modules') continue;
      const file = path.join(directory, item.name);
      if (item.isDirectory()) walk(file);
      else if (item.isFile()) { hash.update(path.relative(root, file)); hash.update(fs.readFileSync(file)); }
    }
  }
  walk(root);
  return hash.digest('hex');
}
let previous = fingerprint();
function launch() {
  const current = spawn(process.execPath, [entry], { cwd: root, env: { ...process.env, PORT: '5173' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child = current;
  current.stdout.pipe(log, { end: false });
  current.stderr.pipe(log, { end: false });
  current.once('exit', () => { if (child === current) child = undefined; if (restarting) { restarting = false; launch(); } });
}
launch();
setInterval(() => {
  try {
    const next = fingerprint();
    if (next === previous) return;
    previous = next;
    if (!child) { launch(); return; }
    restarting = true;
    const old = child;
    old.kill('SIGTERM');
    setTimeout(() => { if (child === old) old.kill('SIGKILL'); }, 1000).unref();
  } catch (error) { log.write('Source scan failed: ' + error.message + '\n'); }
}, 500);
`;

// A one-way Docker exec carries a raw TCP stream to Vite's loopback-only HMR
// endpoint. No container port or project network is exposed to the host.
const hmrRelay = `const net=require('node:net');const socket=net.connect({host:'127.0.0.1',port:5173});process.stdin.pipe(socket);socket.pipe(process.stdout);socket.on('error',()=>process.exit(1));socket.on('close',()=>process.exit(0))`;

export class AppDocker {
  private readonly engine = new EnvironmentDocker();
  private async verify(name: string, instance: string) {
    if (!identifier.test(name) || !instancePattern.test(instance)) throw new AccessError('Invalid app environment.', 400);
    const state = await this.engine.inspect(name, instance);
    if (!state?.running || state.health !== 'healthy') throw new AccessError('App environment is not ready.', 409);
  }
  async start(name: string, instance: string, folder: string, entry?: string) {
    await this.verify(name, instance);
    if (!folder || folder.includes('/') || folder.includes('\\') || folder.includes('\0')) throw new AccessError('Invalid project folder.', 400);
    // Workdir is a separate Docker argument. The shell source is fixed.
    if (entry) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*\.(?:js|mjs|cjs)$/.test(entry) || entry.split('/').some(part => part === '.' || part === '..')) throw new AccessError('Invalid Node entry file.', 400);
      await call(['exec', '--detach', '--workdir', `/workspace/${folder}`, name, 'node', '-e', nodeSupervisor, entry]);
    } else await call(['exec', '--detach', '--workdir', `/workspace/${folder}`, name, 'sh', '-c', 'exec vite --configLoader runner --host 127.0.0.1 --port 5173 --strictPort > /tmp/coderoom-app.log 2>&1']);
  }
  async fetch(name: string, instance: string, path: string) {
    await this.verify(name, instance);
    if (!path.startsWith('/') || path.length > 2048 || /[\r\n\0]/.test(path)) throw new AccessError('Invalid app path.', 400);
    const raw = await call(['exec', name, 'node', '-e', fetchScript, path], 12000);
    let value: { status: number; type: string; body: string };
    try { value = JSON.parse(raw); } catch { throw new Error('Invalid app response.'); }
    if (!Number.isInteger(value.status) || value.status < 100 || value.status > 599 || typeof value.type !== 'string' || typeof value.body !== 'string' || !/^(?:[a-z]+\/[a-z0-9.+-]+)(?:;\s*charset=[a-z0-9-]+)?$/i.test(value.type) || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.body)) throw new Error('Invalid app response.');
    const body = Buffer.from(value.body, 'base64');
    if (body.length > 4 * 1024 * 1024) throw new Error('App response too large.');
    return { status: value.status, type: value.type, body };
  }
  async hmr(name: string, instance: string): Promise<ChildProcessWithoutNullStreams> {
    await this.verify(name, instance);
    return spawn(docker, ['exec', '-i', name, 'node', '-e', hmrRelay], { shell: false, windowsHide: true, stdio: 'pipe' });
  }
  async logs(name: string, instance: string) {
    await this.verify(name, instance);
    return (await call(['exec', name, 'sh', '-c', 'tail -c 8192 /tmp/coderoom-app.log 2>/dev/null || true'], 7000, 10000)).slice(-8192);
  }
}
