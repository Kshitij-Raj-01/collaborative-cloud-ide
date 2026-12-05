import { proxyEnvironmentArgs } from './container-policy';
import { execFile, spawn } from 'node:child_process';
import { RUNTIME_IMAGE } from '../src/workspace/run';

export type ContainerState = { running: boolean; exitCode: number };
export interface RuntimeEngine {
  image(): Promise<string>;
  create(name: string, image: string, directory: string, path: string, instance: string): Promise<void>;
  attach(name: string, output: (stream: 'stdout' | 'stderr', bytes: Buffer) => void): Promise<void>;
  inspect(name: string, instance: string): Promise<ContainerState | null>;
  remove(name: string, instance: string): Promise<void>;
}
const executable = process.platform === 'win32' ? 'docker.exe' : 'docker';
function command(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => execFile(executable, args, { windowsHide: true, timeout: 10000, maxBuffer: 128 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
    if (error) { reject(new Error(stderr || error.message)); return; } resolve(stdout.trim());
  }));
}
export function dockerCreateArgs(name: string, image: string, directory: string, path: string, instance: string): string[] {
  return ['create', '--name', name, '--label', `com.coderoom.instance=${instance}`, '--network', 'none', ...proxyEnvironmentArgs(), '--ipc', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '64', '--memory', '128m', '--memory-swap', '128m', '--cpus', '1', '--user', '1000:1000', '--init', '--ulimit', 'nofile=128:128', '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m', '--mount', `type=bind,source=${directory},target=/workspace,readonly`, '--workdir', '/workspace', image, 'node', '--', `/workspace/${path}`];
}
export class DockerEngine implements RuntimeEngine {
  async image() {
    try {
      const id = await command(['image', 'inspect', '--format', '{{.Id}}', RUNTIME_IMAGE]);
      if (!/^sha256:[a-f0-9]{64}$/.test(id)) throw new Error('Invalid image ID');
      return id;
    } catch { throw new Error(`Docker or the runtime image is unavailable. Start Docker Desktop and run npm run runtime:setup (${RUNTIME_IMAGE}).`); }
  }
  async create(name: string, image: string, directory: string, path: string, instance: string) {
    if (!/^coderoom-run-[a-f0-9-]{36}$/.test(name) || !/^sha256:[a-f0-9]{64}$/.test(image) || directory.includes(',')) throw new Error('Invalid runtime configuration.');
    await command(dockerCreateArgs(name, image, directory, path, instance));
  }
  attach(name: string, output: (stream: 'stdout' | 'stderr', bytes: Buffer) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(executable, ['start', '--attach', name], { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', bytes => output('stdout', Buffer.from(bytes)));
      child.stderr.on('data', bytes => output('stderr', Buffer.from(bytes)));
      const limit = setTimeout(() => { child.kill(); reject(new Error('Docker attach exceeded its control timeout.')); }, 20000);
      child.once('error', error => { clearTimeout(limit); reject(error); }); child.once('close', () => { clearTimeout(limit); resolve(); });
    });
  }
  async inspect(name: string, instance: string): Promise<ContainerState | null> {
    let raw: string;
    try { raw = await command(['inspect', '--type', 'container', '--format', '{{json .}}', name]); }
    catch (error) { if (error instanceof Error && /No such (container|object)/i.test(error.message)) return null; throw error; }
    const info = JSON.parse(raw);
    if (info.Config?.Labels?.['com.coderoom.instance'] !== instance) throw new Error('Runtime container ownership could not be verified.');
    return { running: info.State.Running, exitCode: info.State.ExitCode };
  }
  async remove(name: string, instance: string) {
    if (await this.inspect(name, instance)) {
      try { await command(['rm', '--force', name]); }
      catch (error) { if (!(error instanceof Error && /No such (container|object)/i.test(error.message))) throw error; }
    }
  }
}
