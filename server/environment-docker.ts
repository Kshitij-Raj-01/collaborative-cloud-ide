import { proxyEnvironmentArgs, sandboxRuntimeArgs } from './container-policy';
import { execFile } from 'node:child_process';
import { environmentProfile, type EnvironmentRuntime } from '../src/workspace/environment';
import { runtimeSnapshot } from './runtime-files';
import { nodeRuntimeExport, pythonRuntimeExport } from './runtime-export';
import type { WorkspaceSnapshot } from '../src/workspace/snapshot';
import { DockerEngine } from './docker';

export type EnvironmentState = { running: boolean; health?: string };
export interface EnvironmentEngine {
  image(runtime?: EnvironmentRuntime): Promise<string>;
  create(name: string, image: string, source: string, instance: string, runtime?: EnvironmentRuntime, writable?: boolean, dependencyVolume?: string): Promise<void>;
  capture?(name: string, instance: string, runtime: EnvironmentRuntime, dependencyVolume?: string): Promise<WorkspaceSnapshot>;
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
export function environmentCreateArgs(name: string, image: string, source: string, instance: string, runtime: EnvironmentRuntime = 'node', writable = false, dependencyVolume?: string) {
  if (dependencyVolume && !/^coderoom-deps-[a-f0-9]{40}$/.test(dependencyVolume)) throw new Error('Invalid dependency volume.');
  const profile = environmentProfile(runtime);
  const memory = runtime === 'react' ? '384m' : '128m';
  const temporary = runtime === 'react' ? '64m' : '16m';
  return ['create', '--name', name, '--label', `com.coderoom.instance=${instance}`, ...sandboxRuntimeArgs(), '--network', 'none', ...proxyEnvironmentArgs(), '--ipc', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '64', '--memory', memory, '--memory-swap', memory, '--cpus', '1', '--user', '1000:1000', '--init', '--ulimit', 'nofile=128:128', '--tmpfs', `/tmp:rw,noexec,nosuid,size=${temporary}`, '--mount', `type=bind,source=${source},target=${writable ? '/source' : '/workspace'},readonly`, ...(dependencyVolume ? ['--mount', `type=volume,source=${dependencyVolume},target=${writable ? '/dependencies' : '/workspace/node_modules'},readonly`] : []), ...(writable ? ['--tmpfs', '/workspace:rw,nosuid,nodev,size=16m,uid=1000,gid=1000,mode=0770'] : []), '--workdir', '/workspace', '--log-driver', 'local', '--log-opt', 'max-size=1m', '--log-opt', 'max-file=1', '--log-opt', 'compress=false', '--health-cmd', writable ? `test -f /tmp/coderoom-workspace-ready && ${profile.health}` : profile.health, '--health-interval', '2s', '--health-timeout', '2s', '--health-retries', '2', '--health-start-period', '1s', image, ...(writable ? ['sh', '-c', `cp -R /source/. /workspace/ && ${dependencyVolume ? 'ln -s /dependencies /workspace/node_modules && ' : ''}touch /tmp/coderoom-workspace-ready && exec "$@"`, 'coderoom-init', ...profile.command] : profile.command)];
}
export class EnvironmentDocker implements EnvironmentEngine {
  private readonly docker = new DockerEngine();
  image(runtime: EnvironmentRuntime = 'node') { return this.docker.imageTag(environmentProfile(runtime).image); }
  remove(name: string, instance: string) { return this.docker.remove(name, instance); }
  async create(name: string, image: string, source: string, instance: string, runtime: EnvironmentRuntime = 'node', writable = false, dependencyVolume?: string) {
    if (!/^coderoom-env-[a-f0-9-]{36}$/.test(name) || !/^sha256:[a-f0-9]{64}$/.test(image) || source.includes(',')) throw new Error('Invalid environment configuration.');
    await command(environmentCreateArgs(name, image, source, instance, runtime, writable, dependencyVolume));
  }
  async capture(name: string, instance: string, runtime: EnvironmentRuntime, dependencyVolume?: string) {
    const state = await this.inspect(name, instance);
    if (!state?.running) throw new Error('Runtime is no longer running; changed files could not be captured.');
    const args = runtime === 'python' ? ['/usr/local/bin/python', '-I', '-B', '-c', pythonRuntimeExport] : ['/usr/local/bin/node', '--input-type=commonjs', '-e', nodeRuntimeExport, dependencyVolume ? 'with-dependencies' : ''];
    const raw = await new Promise<string>((resolve, reject) => execFile(executable, ['exec', '--workdir', '/', name, ...args], { windowsHide: true, shell: false, timeout: 10000, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => error ? reject(new Error(stderr.slice(-1500) || error.message)) : resolve(stdout)));
    return runtimeSnapshot(JSON.parse(raw));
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
