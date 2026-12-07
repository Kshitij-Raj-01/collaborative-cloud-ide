import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, relative, isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { EnvironmentManager } from '../../server/environments';
import { environmentCreateArgs, type EnvironmentEngine, type EnvironmentState } from '../../server/environment-docker';
import { ENVIRONMENT_LEASE_MS, environmentRuntime, environmentProfile, type EnvironmentRuntime } from './environment';
import { REACT_RUNTIME_IMAGE } from './run';
import type { WorkspaceSnapshot } from './snapshot';
const root = resolve('work/environment-models'); mkdirSync(root, { recursive: true });
const actor = { id: 'owner', email: 'owner@example.test', sessionHash: 'private-session', legacyOwner: false };
class FakeEngine implements EnvironmentEngine {
  states = new Map<string, EnvironmentState>(); created: string[] = []; removed: string[] = [];
  health = 'healthy'; failRemove = false; failCreate = false; imageGate?: Promise<string>; release?: () => void;
  capture?:()=>Promise<WorkspaceSnapshot>;
  imageRuntimes: (EnvironmentRuntime | undefined)[] = []; createRuntimes: (EnvironmentRuntime | undefined)[] = [];
  async image(runtime?: EnvironmentRuntime) { this.imageRuntimes.push(runtime); return this.imageGate ?? `sha256:${'a'.repeat(64)}`; }
  async create(name: string, _image: string, _source: string, _instance: string, runtime?: EnvironmentRuntime) { this.createRuntimes.push(runtime); this.created.push(name); this.states.set(name, { running: false }); if (this.failCreate) throw new Error('create failed after allocation'); }
  async start(name: string) { this.states.set(name, { running: true }); }
  async inspect(name: string) { const state = this.states.get(name); return state ? { ...state, health: this.health } : null; }
  async remove(name: string) { this.removed.push(name); if (this.failRemove) throw new Error('cleanup unavailable'); this.states.delete(name); }
}
const fixtures: { directory: string; manager: EnvironmentManager; engine: FakeEngine }[] = [];
function setup(engine = new FakeEngine()) { const directory = mkdtempSync(join(root, 'test-')); const manager = new EnvironmentManager(directory, engine); const fixture = { directory, manager, engine }; fixtures.push(fixture); return fixture; }
const snapshot = (text = 'console.log("Hello");'): WorkspaceSnapshot => ({ entries: [{ id: 'main', name: 'main.ts', kind: 'file', parentId: null, deleted: false }], contents: { main: text } });
async function status(manager: EnvironmentManager, expected: string, room = 'test-room') { await vi.waitFor(() => expect(manager.status(room).environment?.status).toBe(expected)); return manager.status(room).environment!; }
afterEach(async () => {
  vi.useRealTimers();
  const all = fixtures.splice(0);
  for (const fixture of all) { fixture.engine.failRemove = false; fixture.engine.release?.(); }
  await Promise.all(all.map(fixture => fixture.manager.shutdown()));
  for (const directory of new Set(all.map(fixture => fixture.directory))) {
    const rel = relative(root, resolve(directory)); if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Unsafe environment test cleanup'); rmSync(directory, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});
it('starts one health-checked generation, freezes its source and keeps retries from restarting or stopping a later generation', async () => {
  const { manager, engine, directory } = setup(); const source = snapshot(); const firstId = randomUUID();
  const first = manager.start('test-room', source, firstId, actor, () => {}); source.contents.main = 'Updated source';
  await status(manager, 'ready'); expect(readFileSync(join(directory, '_environments/test-room/source/main.ts'), 'utf8')).toBe('console.log("Hello");');
  expect(manager.start('test-room', source, firstId, actor, () => {}).generation).toBe(first.generation);
  expect(manager.start('test-room', source, randomUUID(), actor, () => {}).generation).toBe(first.generation); expect(engine.created).toHaveLength(1);
  expect(() => manager.stop('test-room', randomUUID(), randomUUID(), actor.id)).toThrow('Environment changed');
  const stopId = randomUUID(); manager.stop('test-room', first.generation, stopId, actor.id); await status(manager, 'stopped');
  expect(manager.start('test-room', source, firstId, actor, () => {}).status).toBe('stopped');
  const next = manager.start('test-room', source, randomUUID(), actor, () => {}); await status(manager, 'ready'); expect(next.generation).not.toBe(first.generation); expect(next.sourceHash).not.toBe(first.sourceHash);
  expect(manager.stop('test-room', first.generation, stopId, actor.id).generation).toBe(next.generation); expect(manager.status('test-room').environment?.status).toBe('ready');
  expect(() => manager.stop('test-room', first.generation, randomUUID(), actor.id)).toThrow('Environment changed');
  expect(JSON.stringify(manager.status('test-room'))).not.toContain(actor.sessionHash);
});
it('cancels preparation before container creation, prevents start during stop and caps active environments', async () => {
  const engine = new FakeEngine(); engine.imageGate = new Promise(resolve => { engine.release = () => resolve(`sha256:${'a'.repeat(64)}`); }); const { manager } = setup(engine);
  const first = manager.start('test-room', snapshot(), randomUUID(), actor, () => {});
  manager.start('other-room', snapshot(), randomUUID(), actor, () => {});
  expect(() => manager.start('third-room', snapshot(), randomUUID(), actor, () => {})).toThrow('Two environments');
  manager.stop('test-room', first.generation, randomUUID(), actor.id);
  expect(() => manager.start('test-room', snapshot(), randomUUID(), actor, () => {})).toThrow('Wait for');
  engine.release!(); await status(manager, 'stopped'); await status(manager, 'ready', 'other-room'); expect(engine.created).toHaveLength(1);
});
it('cleans partial startup failures and blocks new work when cleanup cannot be confirmed', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {}); const engine = new FakeEngine(); engine.failCreate = true; const { manager } = setup(engine);
  manager.start('test-room', snapshot(), randomUUID(), actor, () => {}); await status(manager, 'failed'); expect(engine.removed).toHaveLength(1); expect(engine.states.size).toBe(0);
  expect(manager.status('test-room').recoveryError).toContain('creation could not be confirmed');
  expect(() => manager.start('other-room', snapshot(), randomUUID(), actor, () => {})).toThrow('creation could not be confirmed');
  const second = setup(); second.engine.health = 'unhealthy'; second.engine.failRemove = true;
  second.manager.start('test-room', snapshot(), randomUUID(), actor, () => {}); await status(second.manager, 'failed'); expect(second.manager.status('test-room').recoveryError).toContain('cleanup');
  expect(() => second.manager.start('other-room', snapshot(), randomUUID(), actor, () => {})).toThrow('cleanup');
});
it('expires a lease and revokes only environments owned by the matching starting session', async () => {
  const { manager } = setup(); const first = manager.start('test-room', snapshot(), randomUUID(), actor, () => {}); await status(manager, 'ready');
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.parse(first.createdAt) + ENVIRONMENT_LEASE_MS + 1); await manager.reconcile(); await status(manager, 'stopped'); vi.useRealTimers();
  manager.start('test-room', snapshot(), randomUUID(), actor, () => {}); manager.start('other-room', snapshot(), randomUUID(), { ...actor, sessionHash: 'other-session' }, () => {});
  await status(manager, 'ready'); await status(manager, 'ready', 'other-room'); manager.revoke({ sessionHash: actor.sessionHash }); await status(manager, 'stopped'); expect(manager.status('other-room').environment?.status).toBe('ready');
});
it('still removes a ready container when the stop record cannot be written', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {}); const { manager, engine, directory } = setup();
  const run = manager.start('test-room', snapshot(), randomUUID(), actor, () => {}); await status(manager, 'ready'); mkdirSync(join(directory, '_environments/test-room/environment.json.tmp'));
  manager.stop('test-room', run.generation, randomUUID(), actor.id); await status(manager, 'stopped'); expect(engine.states.size).toBe(0); expect(manager.status('test-room').recoveryError).toContain('saved');
});
it('validates source, authorization and the fixed Docker policy before allocating a runtime', () => {
  const { manager, engine } = setup(); const source = snapshot(); source.entries[0].name = '../escape';
  expect(() => manager.start('test-room', source, randomUUID(), actor, () => {})).toThrow();
  expect(() => manager.start('test-room', snapshot(), randomUUID(), actor, () => { throw new Error('Denied'); })).toThrow('Denied'); expect(engine.created).toHaveLength(0);
  const args = environmentCreateArgs(`coderoom-env-${randomUUID()}`, `sha256:${'a'.repeat(64)}`, '/safe/source', 'instance');
  expect(args[args.indexOf('--network') + 1]).toBe('none'); expect(args).toContain('--read-only'); expect(args[args.indexOf('--user') + 1]).toBe('1000:1000'); expect(args[args.indexOf('--memory') + 1]).toBe('128m'); expect(args[args.indexOf('--health-cmd') + 1]).toBe('node -e "process.exit(0)"'); expect(args[args.indexOf('--mount') + 1]).toBe('type=bind,source=/safe/source,target=/workspace,readonly');
});
it('drains cancelled preparation on shutdown and preserves the stopped source snapshot after restart', async () => {
  const engine = new FakeEngine(); engine.imageGate = new Promise(resolve => { engine.release = () => resolve(`sha256:${'a'.repeat(64)}`); }); const { manager, directory } = setup(engine);
  manager.start('test-room', snapshot(), randomUUID(), actor, () => {}); const stopping = manager.shutdown();
  expect(() => manager.start('other-room', snapshot(), randomUUID(), actor, () => {})).toThrow('recovering'); engine.release!(); await stopping; expect(engine.created).toHaveLength(0);
  const recovered = new EnvironmentManager(directory, engine); fixtures.push({ directory, manager: recovered, engine });
  expect(recovered.status('test-room').environment?.status).toBe('stopped'); expect(readFileSync(join(directory, '_environments/test-room/source/main.ts'), 'utf8')).toContain('Hello');
});

it('never acknowledges a new start request when its idempotency record cannot be saved', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {}); const { manager, directory, engine } = setup();
  manager.start('test-room', snapshot(), randomUUID(), actor, () => {}); await status(manager, 'ready');
  const target = join(directory, '_environments/test-room/environment.json'); mkdirSync(`${target}.tmp`); const requestId = randomUUID();
  expect(() => manager.start('test-room', snapshot(), requestId, actor, () => {})).toThrow('could not be saved'); expect(engine.created).toHaveLength(1);
  rmdirSync(`${target}.tmp`); await manager.shutdown();
  expect(JSON.parse(readFileSync(target, 'utf8')).operations.some((op: { id: string }) => op.id === requestId)).toBe(false);
});

it('selects only fixed profiles and retains accepted runtime on idempotent retries', async () => {
  const { manager, engine } = setup(); const request = randomUUID();
  for (const value of [null, 'ruby', {}, 'python;sh']) expect(() => manager.start('test-room', snapshot(), randomUUID(), actor, () => {}, value)).toThrow('supported environment');
  const first = manager.start('test-room', snapshot(), request, actor, () => {}, 'python'); await status(manager, 'ready');
  expect(manager.status('test-room').environment?.runtime).toBe('python'); expect(engine.imageRuntimes).toEqual(['python']); expect(engine.createRuntimes).toEqual(['python']);
  expect(manager.start('test-room', snapshot(), request, actor, () => {}, 'node').generation).toBe(first.generation);
  expect(() => manager.start('test-room', snapshot(), randomUUID(), actor, () => {}, 'node')).toThrow('Stop the current');
  manager.stop('test-room', first.generation, randomUUID(), actor.id); await status(manager, 'stopped');
  const next = manager.start('test-room', snapshot(), randomUUID(), actor, () => {}, 'node'); await status(manager, 'ready');
  expect(next.generation).not.toBe(first.generation); expect(next.runtime).toBe('node');
  expect(environmentRuntime()).toBe('node'); expect(environmentProfile('python').image).toBe('python:3.14-alpine');
  const args = environmentCreateArgs('name', 'image', '/safe/source', 'instance', 'python');
  expect(args[args.indexOf('--health-cmd') + 1]).toBe('python -E -s -B -c "pass"'); expect(args.slice(-7)).toEqual(['python', '-E', '-s', '-B', '-u', '-c', 'import time; time.sleep(86400)']);
  expect(args[args.indexOf('--network') + 1]).toBe('none'); expect(args).toContain('--read-only');
});
it('selects the fixed React image with stronger bounded resources and no network', () => {
  expect(environmentRuntime('react')).toBe('react');
  expect(environmentProfile('react').image).toBe(REACT_RUNTIME_IMAGE);
  const args = environmentCreateArgs('name', 'image', '/safe/source', 'instance', 'react');
  expect(args[args.indexOf('--network') + 1]).toBe('none');
  expect(args[args.indexOf('--memory') + 1]).toBe('384m');
  expect(args[args.indexOf('--memory-swap') + 1]).toBe('384m');
  expect(args[args.indexOf('--tmpfs') + 1]).toContain('size=64m');
  expect(args).toContain('--read-only');
  expect(args).toContain('--cap-drop');
  const withDependencies = environmentCreateArgs('name', 'image', '/safe/source', 'instance', 'react', false, `coderoom-deps-${'a'.repeat(40)}`);
  expect(withDependencies).toContain(`type=volume,source=coderoom-deps-${'a'.repeat(40)},target=/workspace/node_modules,readonly`);
  const writableDependencies = environmentCreateArgs('name', 'image', '/safe/source', 'instance', 'node', true, `coderoom-deps-${'a'.repeat(40)}`);
  expect(writableDependencies).toContain(`type=volume,source=coderoom-deps-${'a'.repeat(40)},target=/dependencies,readonly`);
  expect(writableDependencies.find(arg => arg.includes('ln -s'))).toContain('ln -s /dependencies /workspace/node_modules');
  expect(() => environmentCreateArgs('name', 'image', '/safe/source', 'instance', 'react', false, '../escape')).toThrow('Invalid dependency volume');
});
it('syncs added, renamed and removed source paths but requires restart for package changes', async () => {
  const { manager, directory } = setup();
  const first = manager.start('test-room', snapshot('first'), randomUUID(), actor, () => {}, 'node'); await status(manager, 'ready');
  const revision = manager.syncAppSource('test-room', first.generation, snapshot('second'));
  expect(revision).not.toBe(first.sourceHash);
  expect(readFileSync(join(directory, '_environments/test-room/source/main.ts'), 'utf8')).toBe('second');
  const renamed = snapshot('second'); renamed.entries[0].name = 'other.ts';
  expect(manager.syncAppSource('test-room', first.generation, renamed)).not.toBe(revision);
  expect(existsSync(join(directory, '_environments/test-room/source/main.ts'))).toBe(false);
  expect(readFileSync(join(directory, '_environments/test-room/source/other.ts'), 'utf8')).toBe('second');
  renamed.entries.push({ id: 'folder', name: 'lib', kind: 'folder', parentId: null, deleted: false }, { id: 'helper', name: 'helper.ts', kind: 'file', parentId: 'folder', deleted: false });
  renamed.contents.helper = 'export const value = 42;';
  manager.syncAppSource('test-room', first.generation, renamed);
  expect(readFileSync(join(directory, '_environments/test-room/source/lib/helper.ts'), 'utf8')).toBe('export const value = 42;');
  const removed = snapshot('third');
  manager.syncAppSource('test-room', first.generation, removed);
  expect(existsSync(join(directory, '_environments/test-room/source/lib'))).toBe(false);
  expect(readFileSync(join(directory, '_environments/test-room/source/main.ts'), 'utf8')).toBe('third');
  const project: WorkspaceSnapshot = { entries: [{ id: 'folder', name: 'app', kind: 'folder', parentId: null, deleted: false }, { id: 'package', name: 'package.json', kind: 'file', parentId: 'folder', deleted: false }], contents: { package: '{"name":"app"}' } };
  manager.stop('test-room', first.generation, randomUUID(), actor.id); await status(manager, 'stopped');
  const next = manager.start('test-room', project, randomUUID(), actor, () => {}, 'node'); await status(manager, 'ready');
  expect(() => manager.syncAppSource('test-room', next.generation, { ...project, contents: { package: '{"name":"changed"}' } })).toThrow('Package or Vite configuration changed');
  const added = structuredClone(project);
  added.entries.push({ id: 'config', name: 'vite.config.ts', kind: 'file', parentId: 'folder', deleted: false }); added.contents.config = 'export default {}';
  expect(() => manager.syncAppSource('test-room', next.generation, added)).toThrow('Package or Vite configuration changed');
});
it('persists Python runtime across restart and treats a legacy record as Node', async () => {
  const { manager, engine, directory } = setup(); const key = randomUUID();
  manager.start('test-room', snapshot(), key, actor, () => {}, 'python'); await status(manager, 'ready'); await manager.shutdown();
  const restored = new EnvironmentManager(directory, engine); fixtures.push({ manager: restored, engine, directory }); await restored.whenRecovered();
  expect(restored.status('test-room').environment?.runtime).toBe('python');
  expect(restored.start('test-room', snapshot(), key, actor, () => {}).runtime).toBe('python'); await restored.shutdown();
  const path = join(directory, '_environments/test-room/environment.json'); const record = JSON.parse(readFileSync(path, 'utf8')); delete record.runtime; writeFileSync(path, JSON.stringify(record));
  const legacy = new EnvironmentManager(directory, engine); fixtures.push({ manager: legacy, engine, directory }); await legacy.whenRecovered();
  expect(legacy.status('test-room').environment?.runtime).toBe('node'); await legacy.shutdown();
  record.runtime = 'arbitrary-image'; writeFileSync(path, JSON.stringify(record)); expect(() => new EnvironmentManager(directory, engine)).toThrow('supported environment');
});

it('resumes a capture once, keeps its runtime/profile and preserves the original conflict baseline',async()=>{
  const {manager,engine,directory}=setup();let captured=snapshot('runtime v1');engine.capture=async()=>structuredClone(captured);
  const first=manager.start('test-room',snapshot('base'),randomUUID(),actor,()=>{},'python',true);await status(manager,'ready');manager.stop('test-room',first.generation,randomUUID(),actor.id);await status(manager,'stopped');
  const request=randomUUID();const next=manager.resume('test-room',first.generation,request,actor,()=>{});await status(manager,'ready');expect(next.generation).not.toBe(first.generation);expect(next.runtime).toBe('python');expect(next.writable).toBe(true);expect(next.resumedFrom).toBe(first.generation);
  expect(readFileSync(join(directory,'_environments/test-room/source/main.ts'),'utf8')).toBe('runtime v1');expect(manager.status('test-room').environment?.pendingChanges).toBe(false);
  expect(manager.resume('test-room',first.generation,request,actor,()=>{}).generation).toBe(next.generation);expect(engine.created).toHaveLength(2);expect(()=>manager.resume('test-room',first.generation,randomUUID(),actor,()=>{})).toThrow('current generation');expect(()=>manager.start('test-room',snapshot(),request,actor,()=>{})).toThrow('another action');
  captured=snapshot('runtime v2');manager.stop('test-room',next.generation,randomUUID(),actor.id);await status(manager,'stopped');
  const review=manager.review('test-room',snapshot('editor v2'));expect(review.conflicts).toBe(true);const compare=manager.compare('test-room','main.ts',review.generation,review.revision,snapshot('editor v2'));expect(compare.baseline?.text).toBe('base');expect(compare.runtime?.text).toBe('runtime v2');
});
it('retains the previous capture when resumed preparation fails and can resume it after restart',async()=>{
  const {manager,engine,directory}=setup();engine.capture=async()=>snapshot('retained');const first=manager.start('test-room',snapshot('base'),randomUUID(),actor,()=>{},'node',true);await status(manager,'ready');manager.stop('test-room',first.generation,randomUUID(),actor.id);await status(manager,'stopped');
  const image=engine.image.bind(engine);engine.image=async()=>{throw new Error('missing image');};const failed=manager.resume('test-room',first.generation,randomUUID(),actor,()=>{});await status(manager,'failed');expect(manager.captured('test-room').contents.main).toBe('retained');expect(manager.status('test-room').environment?.pendingChanges).toBe(true);await manager.shutdown();
  engine.image=image;const restored=new EnvironmentManager(directory,engine);fixtures.push({manager:restored,engine,directory});await restored.whenRecovered();const next=restored.resume('test-room',failed.generation,randomUUID(),actor,()=>{});await status(restored,'ready');expect(next.generation).not.toBe(failed.generation);expect(readFileSync(join(directory,'_environments/test-room/source/main.ts'),'utf8')).toBe('retained');
});
it('rejects unauthorized, read-only, stale and discarded capture resumes before creating containers',async()=>{
  const {manager,engine}=setup();expect(()=>manager.resume('test-room',randomUUID(),randomUUID(),actor,()=>{throw new Error('denied');})).toThrow('denied');expect(()=>manager.resume('test-room',randomUUID(),randomUUID(),actor,()=>{})).toThrow('current generation');
  const first=manager.start('test-room',snapshot(),randomUUID(),actor,()=>{});await status(manager,'ready');manager.stop('test-room',first.generation,randomUUID(),actor.id);await status(manager,'stopped');expect(()=>manager.resume('test-room',first.generation,randomUUID(),actor,()=>{})).toThrow('safely captured');expect(engine.created).toHaveLength(1);
});

it('keeps captured files after interrupted resume preparation without publishing editor changes',async()=>{
  const {manager,engine}=setup();engine.capture=async()=>snapshot('captured');const first=manager.start('test-room',snapshot('base'),randomUUID(),actor,()=>{},'node',true);await status(manager,'ready');manager.stop('test-room',first.generation,randomUUID(),actor.id);await status(manager,'stopped');
  engine.imageGate=new Promise(resolve=>{engine.release=()=>resolve(`sha256:${'a'.repeat(64)}`);});const next=manager.resume('test-room',first.generation,randomUUID(),actor,()=>{});manager.stop('test-room',next.generation,randomUUID(),actor.id);engine.release!();await status(manager,'stopped');expect(manager.captured('test-room').contents.main).toBe('captured');expect(manager.review('test-room',snapshot('peer edit')).conflicts).toBe(true);
});
