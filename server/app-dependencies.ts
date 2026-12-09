import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { AccessError } from './identity';
import { DockerEngine } from './docker';
import { RUNTIME_IMAGE } from '../src/workspace/run';
import type { SourceEntry } from '../src/workspace/source';
import type { EnvironmentRuntime } from '../src/workspace/environment';
import { sandboxRuntimeArgs } from './container-policy';

const executable = process.platform === 'win32' ? 'docker.exe' : 'docker';
const packageName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const version = /^(?:\^|~)?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const bakedReact = new Set(['react', 'react-dom', 'vite', '@vitejs/plugin-react', 'typescript', '@types/react', '@types/react-dom']);
export type DependencyPlan = { hash: string; volume: string; manifest: string; packages: number };

export function dependencyPlan(sources: SourceEntry[], runtime: EnvironmentRuntime): DependencyPlan | null {
  if (runtime === 'python') return null;
  const manifests = sources.filter(item => item.kind === 'file' && /^[^/]+\/package\.json$/.test(item.path));
  const dependencies = new Map<string, string>();
  let extra = false;
  for (const source of manifests) {
    let parsed: any;
    try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(source.data)); }
    catch { throw new AccessError(`Invalid ${source.path}.`, 400); }
    for (const group of ['dependencies', 'devDependencies']) {
      if (parsed[group] === undefined) continue;
      if (!parsed[group] || typeof parsed[group] !== 'object' || Array.isArray(parsed[group])) throw new AccessError(`Invalid ${group} in ${source.path}.`, 400);
      for (const [name, spec] of Object.entries(parsed[group])) {
        if (!packageName.test(name) || typeof spec !== 'string' || !version.test(spec)) throw new AccessError(`Use npm registry package names and exact, ^ or ~ semantic versions in ${source.path}.`, 400);
        const prior = dependencies.get(name);
        if (prior && prior !== spec) throw new AccessError(`Conflicting ${name} versions across projects.`, 400);
        dependencies.set(name, spec);
        if (runtime === 'node' || !bakedReact.has(name)) extra = true;
      }
    }
  }
  if (!extra) return null;
  if (dependencies.size > 24) throw new AccessError('At most 24 npm packages may be declared across projects.', 400);
  const sorted = Object.fromEntries([...dependencies].sort(([left], [right]) => left.localeCompare(right)));
  const manifest = JSON.stringify({ name: 'coderoom-project-dependencies', version: '1.0.0', private: true, dependencies: sorted });
  const hash = createHash('sha256').update(manifest).digest('hex');
  return { hash, volume: `coderoom-deps-${hash.slice(0, 40)}`, manifest, packages: dependencies.size };
}

function call(args: string[], timeout = 10000): Promise<string> {
  return new Promise((resolve, reject) => execFile(executable, args, { windowsHide: true, shell: false, timeout, maxBuffer: 64 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => error ? reject(new Error((stderr || error.message).slice(-1500))) : resolve(stdout.trim())));
}

export class DependencyDocker {
  private readonly pending = new Map<string, Promise<string>>();
  private readonly engine = new DockerEngine();
  prepare(plan: DependencyPlan): Promise<string> {
    const prior = this.pending.get(plan.hash);
    if (prior) return prior;
    const task = this.install(plan);
    this.pending.set(plan.hash, task);
    void task.finally(() => { if (this.pending.get(plan.hash) === task) this.pending.delete(plan.hash); }).catch(() => {});
    return task;
  }
  private async install(plan: DependencyPlan): Promise<string> {
    if (!/^coderoom-deps-[a-f0-9]{40}$/.test(plan.volume) || !/^[a-f0-9]{64}$/.test(plan.hash)) throw new Error('Invalid dependency volume.');
    const image = await this.engine.imageTag(RUNTIME_IMAGE);
    const names = Object.keys(JSON.parse(plan.manifest).dependencies);
    const verify = `const fs=require('node:fs');for(const name of ${JSON.stringify(names)})if(!fs.existsSync('/deps/node_modules/'+name+'/package.json')){console.error('Missing installed package: '+name);process.exit(1)}`;
    const existing = (await call(['volume', 'ls', '--filter', 'label=com.coderoom.dependencies=1', '--format', '{{.Name}}'])).split(/\r?\n/).filter(Boolean);
    if (!existing.includes(plan.volume) && existing.length >= 32) throw new Error('Local dependency cache limit reached (32 volumes). Remove an unused CodeRoom dependency volume before adding more packages.');
    await call(['volume', 'create', '--label', 'com.coderoom.dependencies=1', plan.volume]);
    const mount = `type=volume,source=${plan.volume},target=/deps/node_modules`;
    const check = await call(['run', '--rm', ...sandboxRuntimeArgs(), '--network', 'none', '--read-only', '--mount', `type=volume,source=${plan.volume},target=/node_modules,readonly`, image, 'node', '-e', `const fs=require('node:fs');const names=${JSON.stringify(names)};process.stdout.write(fs.existsSync('/node_modules/.coderoom-ready-${plan.hash}')&&names.every(name=>fs.existsSync('/node_modules/'+name+'/package.json'))?'ready':'missing')`]);
    if (check === 'ready') return plan.volume;
    try {
      const manifest = Buffer.from(plan.manifest).toString('base64');
      const output = await call(['run', '--rm', ...sandboxRuntimeArgs(), '--network', 'bridge', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '128', '--memory', '768m', '--memory-swap', '768m', '--cpus', '1', '--tmpfs', '/tmp:rw,nosuid,size=128m', '--tmpfs', '/deps:rw,nosuid,size=8m', '--mount', mount, '--workdir', '/deps', image, 'sh', '-c', `node -e "require('node:fs').writeFileSync('/deps/package.json',Buffer.from(process.argv[1],'base64'))" ${manifest} && npm install --ignore-scripts --no-audit --no-fund --package-lock=false --loglevel=error --registry=https://registry.npmjs.org --cache=/tmp/npm-cache && node -e ${JSON.stringify(verify)} && du -sm /deps/node_modules | cut -f1`], 180000);
      const size = Number(output.split(/\r?\n/).at(-1));
      if (!Number.isInteger(size) || size > 256) throw new Error('Installed dependencies exceed the 256 MiB limit.');
      await call(['run', '--rm', ...sandboxRuntimeArgs(), '--network', 'none', '--mount', mount, image, 'node', '-e', `require('node:fs').writeFileSync('/deps/node_modules/.coderoom-ready-${plan.hash}','ready')`]);
      return plan.volume;
    } catch (error) {
      await call(['volume', 'rm', plan.volume]).catch(() => {});
      throw error;
    }
  }
}
