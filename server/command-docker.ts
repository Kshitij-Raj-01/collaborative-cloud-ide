import { execFile } from 'node:child_process';
import { request } from 'node:http';
import { PROXY_VARIABLES } from './container-policy';

export type CommandTarget = { name: string; instance: string; generation: string; sourceHash: string; writable?: boolean };
export type DockerExec = { id: string; containerId: string };
export interface CommandEngine {
  create(target: CommandTarget, command: string, stdin?: string): Promise<DockerExec>;
  start(exec: DockerExec, output: (stream: 'stdout' | 'stderr', bytes: Buffer) => void): Promise<void>;
  inspect(exec: DockerExec): Promise<{ running: boolean; exitCode: number | null }>;
}
const hex = /^[a-f0-9]{64}$/;
const executable = process.platform === 'win32' ? 'docker.exe' : 'docker';
function cli(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => execFile(executable, args, { windowsHide: true, shell: false, timeout: 5000, maxBuffer: 32768, encoding: 'utf8' }, (error, stdout) => error ? reject(new Error('Could not resolve the local Docker context. Check Docker Desktop.')) : resolve(stdout.trim())));
}
export async function localDockerSocket() {
  const context = process.env.DOCKER_CONTEXT || await cli(['context', 'show']);
  const host = !process.env.DOCKER_CONTEXT && process.env.DOCKER_HOST ? process.env.DOCKER_HOST : JSON.parse(await cli(['context', 'inspect', context, '--format', '{{json .Endpoints.docker.Host}}']));
  if (typeof host !== 'string') throw new Error('Invalid Docker endpoint.');
  if (host.startsWith('unix:///')) return host.slice('unix://'.length);
  if (host.startsWith('npipe:////./pipe/')) return host.slice('npipe://'.length).replaceAll('/', '\\');
  throw new Error('Workspace commands require a local Docker Unix socket or Windows named pipe. Remote contexts are unsupported.');
}

// Docker's non-TTY stream has an eight-byte header before each payload. Parse
// incrementally so neither frame size nor UTF-8 boundaries require buffering it.
export class DockerOutput {
  private header = Buffer.alloc(0); private remaining = 0; private stream: 'stdout' | 'stderr' = 'stdout';
  constructor(private readonly output: (stream: 'stdout' | 'stderr', bytes: Buffer) => void) {}
  push(bytes: Buffer) {
    let offset = 0;
    while (offset < bytes.length) {
      if (!this.remaining) {
        const size = Math.min(8 - this.header.length, bytes.length - offset);
        this.header = Buffer.concat([this.header, bytes.subarray(offset, offset + size)]); offset += size;
        if (this.header.length < 8) return;
        if (![1, 2].includes(this.header[0]) || this.header[1] || this.header[2] || this.header[3]) throw new Error('Invalid Docker output frame.');
        this.stream = this.header[0] === 1 ? 'stdout' : 'stderr'; this.remaining = this.header.readUInt32BE(4); this.header = Buffer.alloc(0);
        if (this.remaining > 16 * 1024 * 1024) throw new Error('Oversized Docker output frame.');
      }
      const size = Math.min(this.remaining, bytes.length - offset);
      if (size) this.output(this.stream, bytes.subarray(offset, offset + size));
      this.remaining -= size; offset += size;
    }
  }
  finish() { if (this.remaining || this.header.length) throw new Error('Truncated Docker output.'); }
}

class DockerApi {
  private readonly socket = localDockerSocket();
  async call(path: string, body?: unknown, output?: (stream: 'stdout' | 'stderr', bytes: Buffer) => void): Promise<any> {
    const socketPath = await this.socket; const payload = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = request({ socketPath, path, method: payload === undefined ? 'GET' : 'POST', agent: false, headers: { 'Content-Type': 'application/json', ...(payload === undefined ? {} : { 'Content-Length': Buffer.byteLength(payload) }) } });
      const timer = setTimeout(() => req.destroy(new Error('Docker API control timeout.')), output ? 20000 : 5000);
      const fail = (error: Error) => { clearTimeout(timer); reject(error); };
      req.on('error', fail);
      req.on('upgrade', (_response, socket) => { socket.destroy(); fail(new Error('Unexpected Docker transport upgrade.')); });
      req.on('response', response => {
        const chunks: Buffer[] = []; let size = 0; const parser = output && response.statusCode === 200 ? new DockerOutput(output) : null;
        response.on('error', fail); response.on('aborted', () => fail(new Error('Docker stream was interrupted.')));
        response.on('data', (bytes: Buffer) => {
          try { if (parser) parser.push(bytes); else { size += bytes.length; if (size > 128 * 1024) throw new Error('Docker response exceeds its bound.'); chunks.push(bytes); } }
          catch (error) { req.destroy(error instanceof Error ? error : new Error('Docker output failed.')); }
        });
        response.on('end', () => {
          clearTimeout(timer);
          try {
            if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) throw new Error(`Docker API request failed (${response.statusCode}).`);
            if (parser) { parser.finish(); resolve(undefined); }
            else { const text = Buffer.concat(chunks).toString('utf8'); resolve(text ? JSON.parse(text) : undefined); }
          } catch (error) { reject(error); }
        });
      });
      req.end(payload);
    });
  }
}
// Input is data in a separate argv slot, never interpolated into shell source.
// Use a bounded private tmpfs file to deliver EOF without changing Engine transport.
export function commandArguments(command: string, stdin = ''): string[] {
  if (!stdin) return ['/bin/sh','-c',command];
  return ['/bin/sh','-c', 'mask=$(umask); umask 077; input=$(mktemp /tmp/coderoom-input.XXXXXX) || exit 125; trap \'rm -f "$input"\' EXIT; if ! printf "%s" "$1" | base64 -d > "$input"; then exit 125; fi; umask "$mask"; /bin/sh -c "$2" < "$input"; result=$?; exit "$result"', 'coderoom-input', Buffer.from(stdin,'utf8').toString('base64'), command];
}
export class CommandDocker implements CommandEngine {
  private api?: DockerApi;
  private client() { return this.api ??= new DockerApi(); }
  async create(target: CommandTarget, command: string, stdin?: string): Promise<DockerExec> {
    const api = this.client(); const container = await api.call(`/containers/${encodeURIComponent(target.name)}/json`);
    if (!hex.test(container.Id) || container.Config?.Labels?.['com.coderoom.instance'] !== target.instance || !container.State?.Running || container.State.Health?.Status !== 'healthy') throw new Error('Command environment ownership/readiness could not be verified.');
    if ((container.Config.Env ?? []).some((entry: string) => PROXY_VARIABLES.some(key => entry.startsWith(`${key}=`) && entry !== `${key}=`))) throw new Error('Restart the environment to apply proxy isolation before running commands.');
    const result = await api.call(`/containers/${container.Id}/exec`, { AttachStdin: false, AttachStdout: true, AttachStderr: true, Tty: false, User: '1000:1000', WorkingDir: '/workspace', Cmd: commandArguments(command, stdin) });
    if (!result || typeof result.Id !== 'string' || !hex.test(result.Id)) throw new Error('Invalid Docker exec ID.');
    return { id: result.Id, containerId: container.Id };
  }
  async start(exec: DockerExec, output: (stream: 'stdout' | 'stderr', bytes: Buffer) => void) { await this.client().call(`/exec/${exec.id}/start`, { Detach: false, Tty: false }, output); }
  async inspect(exec: DockerExec) {
    const result = await this.client().call(`/exec/${exec.id}/json`);
    if (result.ID !== exec.id || result.ContainerID !== exec.containerId || typeof result.Running !== 'boolean' || (result.ExitCode !== null && (!Number.isInteger(result.ExitCode) || result.ExitCode < 0 || result.ExitCode > 255))) throw new Error('Docker exec result could not be verified.');
    return { running: result.Running as boolean, exitCode: result.ExitCode as number | null };
  }
}
