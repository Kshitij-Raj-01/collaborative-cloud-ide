import { proxyEnvironmentArgs } from './container-policy';
import { execFile } from 'node:child_process';
import { environmentProfile, type EnvironmentRuntime } from '../src/workspace/environment';
import { DockerEngine } from './docker';

export type EnvironmentState = { running: boolean; health?: string };
export interface EnvironmentEngine {
  image(runtime?: EnvironmentRuntime): Promise<string>;
  create(name: string, image: string, source: string, instance: string, runtime?: EnvironmentRuntime): Promise<void>;
  start(name: string): Promise<void>;
  inspect(name: string, instance: string): Promise<EnvironmentState | null>;
  remove(name: string, instance: string): Promise<void>;
}
const executable = process.platform === 'win32' ? 'docker.exe' : 'docker';
function command(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => execFile(executable, args, { windowsHide: true, shell: false, timeout: 10000, maxBuffer: 128 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
    if (error) { reject(new Error(stderr || error.message)); return; } resolve(stdout.trim());
  }));
}
export function environmentCreateArgs(name: string, image: string, source: string, instance: string, runtime: EnvironmentRuntime = 'node') {
  const profile = environmentProfile(runtime);
  return ['create', '--name', name, '--label', `com.coderoom.instance=${instance}`, '--network', 'none', ...proxyEnvironmentArgs(), '--ipc', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '64', '--memory', '128m', '--memory-swap', '128m', '--cpus', '1', '--user', '1000:1000', '--init', '--ulimit', 'nofile=128:128', '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m', '--mount', `type=bind,source=${source},target=/workspace,readonly`, '--workdir', '/workspace', '--log-driver', 'local', '--log-opt', 'max-size=1m', '--log-opt', 'max-file=1', '--log-opt', 'compress=false', '--health-cmd', profile.health, '--health-interval', '2s', '--health-timeout', '2s', '--health-retries', '2', '--health-start-period', '1s', image, ...profile.command];
}
export class EnvironmentDocker implements EnvironmentEngine {
  private readonly docker = new DockerEngine();
  image(runtime: EnvironmentRuntime = 'node') { return this.docker.image(environmentProfile(runtime).runtime === 'python' ? 'main.py' : 'main.ts'); }
  remove(name: string, instance: string) { return this.docker.remove(name, instance); }
  async create(name: string, image: string, source: string, instance: string, runtime: EnvironmentRuntime = 'node') {
    if (!/^coderoom-env-[a-f0-9-]{36}$/.test(name) || !/^sha256:[a-f0-9]{64}$/.test(image) || source.includes(',')) throw new Error('Invalid environment configuration.');
    await command(environmentCreateArgs(name, image, source, instance, runtime));
  }
  async start(name: string) { await command(['start', name]); }
  async inspect(name: string, instance: string): Promise<EnvironmentState | null> {
    let raw;
    try { raw = await command(['inspect', '--type', 'container', '--format', '{{json .}}', name]); }
    catch (error) { if (error instanceof Error && /No such (container|object)/i.test(error.message)) return null; throw error; }
    const info = JSON.parse(raw);
    if (info.Config?.Labels?.['com.coderoom.instance'] !== instance) throw new Error('Environment ownership could not be verified.');
    return { running: info.State.Running, health: info.State.Health?.Status };
  }
}
