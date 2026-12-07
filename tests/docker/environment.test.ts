import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve, relative, isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { EnvironmentManager } from '../../server/environments';
import { EnvironmentDocker } from '../../server/environment-docker';
import type { WorkspaceSnapshot } from '../../src/workspace/snapshot';
const root = resolve('work/environment-docker'); mkdirSync(root, { recursive: true });
const directories: string[] = []; const managers: EnvironmentManager[] = [];
const executable = process.platform === 'win32' ? 'docker.exe' : 'docker';
const actor = { id: 'owner', email: 'test@example.test', sessionHash: 'test-session', legacyOwner: false };
function setup() { const directory = mkdtempSync(join(root, 'test-')); directories.push(directory); const manager = new EnvironmentManager(directory); managers.push(manager); return { manager, directory }; }
const snapshot = (): WorkspaceSnapshot => ({ entries: [ { id: 'main', name: 'main.ts', parentId: null, kind: 'file', deleted: false }, { id: 'folder', name: 'lib', parentId: null, kind: 'folder', deleted: false }, { id: 'helper', name: 'value.ts', parentId: 'folder', kind: 'file', deleted: false } ], contents: { main: 'console.log("first");', helper: 'export const value = 42;' } });
async function state(manager: EnvironmentManager, expected: string, room = 'test-room') { await vi.waitFor(() => expect(manager.status(room).environment?.status).toBe(expected), { timeout: 25000 }); return manager.status(room).environment!; }
afterEach(async () => {
  vi.unstubAllEnvs(); for (const manager of managers.splice(0)) await manager.shutdown();
  for (const directory of directories.splice(0)) { const rel = relative(root, resolve(directory)); if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Unsafe environment cleanup'); rmSync(directory, { recursive: true, force: true }); }
});
it('health-checks real Node, freezes source, confirms isolation and preserves/reloads files across stop/start', async () => {
  vi.stubEnv('CODEROOM_ENV_TEST_SECRET', 'test-only-host-value'); const { manager, directory } = setup(); const source = snapshot();
  const first = manager.start('test-room', source, randomUUID(), actor, () => {}); await state(manager, 'ready');
  const name = `coderoom-env-${first.generation}`; const engine = new EnvironmentDocker();
  const info = JSON.parse(execFileSync(executable, ['inspect', name], { encoding: 'utf8', windowsHide: true }))[0];
  expect(info.State.Health.Status).toBe('healthy'); expect(info.HostConfig.NetworkMode).toBe('none'); expect(info.HostConfig.ReadonlyRootfs).toBe(true); expect(info.Config.User).toBe('1000:1000'); expect(info.HostConfig.Memory).toBe(128 * 1024 * 1024); expect(info.HostConfig.NanoCpus).toBe(1000000000); expect(info.HostConfig.PidsLimit).toBe(64);
  expect(info.Mounts.find((entry: { Destination: string }) => entry.Destination === '/workspace').RW).toBe(false); expect(info.Mounts.some((entry: { Destination: string }) => entry.Destination.includes('docker.sock'))).toBe(false);
  const result = JSON.parse(execFileSync(executable, ['exec', name, 'node', '-e', `const fs=require('node:fs'); let blocked=false; try{fs.writeFileSync('/workspace/no.txt','no')}catch{blocked=true} console.log(JSON.stringify({uid:process.getuid(),text:fs.readFileSync('/workspace/main.ts','utf8'),helper:fs.readFileSync('/workspace/lib/value.ts','utf8'),secret:process.env.CODEROOM_ENV_TEST_SECRET??'absent',blocked}));`], { encoding: 'utf8', windowsHide: true }));
  expect(result).toEqual({ uid: 1000, text: source.contents.main, helper: source.contents.helper, secret: 'absent', blocked: true });
  await expect(engine.remove(name, 'another-instance')).rejects.toThrow('ownership'); expect((await engine.inspect(name, manager.instance))?.running).toBe(true);
  source.contents.main = 'console.log("second");'; expect(readFileSync(join(directory, '_environments/test-room/source/main.ts'), 'utf8')).toContain('first');
  manager.stop('test-room', first.generation, randomUUID(), actor.id); await state(manager, 'stopped'); expect(await engine.inspect(name, manager.instance)).toBeNull();
  expect(readFileSync(join(directory, '_environments/test-room/source/main.ts'), 'utf8')).toContain('first');
  const next = manager.start('test-room', source, randomUUID(), actor, () => {}); await state(manager, 'ready'); expect(next.sourceHash).not.toBe(first.sourceHash);
  expect(execFileSync(executable, ['exec', `coderoom-env-${next.generation}`, 'node', '-p', `require('node:fs').readFileSync('/workspace/main.ts','utf8')`], { encoding: 'utf8', windowsHide: true })).toContain('second');
  await manager.shutdown(); await state(manager, 'stopped'); expect(await engine.inspect(`coderoom-env-${next.generation}`, manager.instance)).toBeNull();
}, 60000);
it.each([['node', false], ['python', false], ['node', true], ['python', true]])('recovers an owned %s environment (writable=%s) after an abrupt control-process crash without losing source', async (runtime, writable) => {
  const { directory, manager: old } = setup(); let child: ChildProcess | undefined;
  try {
    child = spawn(process.execPath, ['--import', 'tsx', 'tests/docker/environment-recovery-child.ts', directory, String(runtime), writable ? 'writable' : 'readonly'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); let output = '', error = '';
    child.stdout?.on('data', bytes => { output += bytes; }); child.stderr?.on('data', bytes => { error += bytes; });
    await vi.waitFor(() => { if (child?.exitCode !== null) throw new Error(error); expect(output).toContain('"generation"'); }, { timeout: 25000 });
    const generation = JSON.parse(output.trim().split('\n')[0]).generation; const engine = new EnvironmentDocker(); expect((await engine.inspect(`coderoom-env-${generation}`, old.instance))?.health).toBe('healthy');
    if (writable) execFileSync(executable, ['exec', `coderoom-env-${generation}`, 'sh', '-c', 'printf recovered > /workspace/main.ts'], { windowsHide: true });
    const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
    const recovered = new EnvironmentManager(directory); managers.push(recovered); await state(recovered, 'stopped', 'recovery-room');
    expect(await engine.inspect(`coderoom-env-${generation}`, recovered.instance)).toBeNull(); expect(readFileSync(join(directory, '_environments/recovery-room/source/main.ts'), 'utf8')).toContain('saved source');
    if (writable) { const capture = recovered.captured('recovery-room'); expect(capture.contents.main).toBe('recovered'); expect(recovered.status('recovery-room').environment?.pendingChanges).toBe(true); }
    expect(recovered.status('recovery-room').environment?.error).toContain('restarted'); expect(recovered.status('recovery-room').environment?.runtime).toBe(runtime);
  } finally { if (child && child.exitCode === null && child.signalCode === null) { const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited; } }
}, 60000);

it('health-checks Python with fixed isolation, local imports and retained source across profile switches', async () => {
  const { manager, directory } = setup(); const source: WorkspaceSnapshot = { entries: [
    { id: 'main', name: 'main.py', parentId: null, kind: 'file', deleted: false },
    { id: 'helper', name: 'helper.py', parentId: null, kind: 'file', deleted: false }
  ], contents: { main: 'from helper import value\nprint("नमस्ते 🌍", value)', helper: 'value = 42' } };
  const first = manager.start('test-room', source, randomUUID(), actor, () => {}, 'python'); await state(manager, 'ready');
  const name = `coderoom-env-${first.generation}`;
  const info = JSON.parse(execFileSync(executable, ['inspect', name], { encoding: 'utf8', windowsHide: true }))[0];
  expect(info.State.Health.Status).toBe('healthy'); expect(info.Config.Image).toMatch(/^sha256:/); expect(info.Config.Cmd[0]).toBe('python');
  expect(info.HostConfig.NetworkMode).toBe('none'); expect(info.Config.User).toBe('1000:1000'); expect(info.HostConfig.ReadonlyRootfs).toBe(true); expect(info.HostConfig.Memory).toBe(128 * 1024 * 1024); expect(info.HostConfig.PidsLimit).toBe(64);
  expect(info.Mounts.find((item: { Destination: string }) => item.Destination === '/workspace').RW).toBe(false);
  const output = execFileSync(executable, ['exec', name, 'python', '-E', '-s', '-B', '-u', 'main.py'], { encoding: 'utf8', windowsHide: true }); expect(output).toBe('नमस्ते 🌍 42\n');
  expect(execFileSync(executable, ['exec', name, 'python', '-c', 'import os; print(os.getuid())'], { encoding: 'utf8', windowsHide: true }).trim()).toBe('1000');
  expect(() => manager.start('test-room', source, randomUUID(), actor, () => {}, 'node')).toThrow('Stop the current');
  manager.stop('test-room', first.generation, randomUUID(), actor.id); await state(manager, 'stopped');
  expect(readFileSync(join(directory, '_environments/test-room/source/main.py'), 'utf8')).toBe(source.contents.main);
  const node = manager.start('test-room', source, randomUUID(), actor, () => {}, 'node'); await state(manager, 'ready'); expect(node.runtime).toBe('node'); expect(node.generation).not.toBe(first.generation);
  expect(execFileSync(executable, ['exec', `coderoom-env-${node.generation}`, 'node', '-p', 'process.versions.node.split(".")[0]'], { encoding: 'utf8', windowsHide: true }).trim()).toBe('24');
}, 60000);

it.each(['node', 'python'] as const)('captures bounded writable %s text on stop without changing the immutable editor source', async runtime => {
  const { manager, directory } = setup(); const original = snapshot(); const folder = randomUUID(), helper = randomUUID();
  const source: WorkspaceSnapshot = { entries: original.entries.map(item => ({ ...item, id: item.id === 'folder' ? folder : item.id === 'helper' ? helper : item.id, parentId: item.parentId === 'folder' ? folder : item.parentId })), contents: { main: original.contents.main, [helper]: original.contents.helper } };
  const first = manager.start('test-room', source, randomUUID(), actor, () => {}, runtime, true); await state(manager, 'ready');
  const name = `coderoom-env-${first.generation}`;
  const info = JSON.parse(execFileSync(executable, ['inspect', name], { encoding: 'utf8', windowsHide: true }))[0];
  expect(info.HostConfig.Tmpfs['/workspace']).toContain('size=16m'); expect(info.HostConfig.ReadonlyRootfs).toBe(true); expect(info.HostConfig.NetworkMode).toBe('none');
  expect(info.Mounts.find((item: { Destination: string }) => item.Destination === '/source').RW).toBe(false);
  execFileSync(executable, ['exec', name, 'sh', '-c', 'printf "changed\\n" > main.ts; mkdir generated; printf "hello 🌍" > generated/new.txt; rm lib/value.ts'], { windowsHide: true });
  manager.stop('test-room', first.generation, randomUUID(), actor.id); await state(manager, 'stopped');
  const result = manager.status('test-room').environment!; expect(result.pendingChanges).toBe(true); expect(result.captureError).toBe('');
  const captured = manager.captured('test-room'); const file = captured.entries.find(item => item.name === 'main.ts')!; expect(captured.contents[file.id]).toBe('changed\n');
  expect(readFileSync(join(directory, '_environments/test-room/source/main.ts'), 'utf8')).toBe(source.contents.main);
  const review = manager.review('test-room', source); expect(review.conflicts).toBe(false); expect(review.changes.map(item => [item.path,item.action])).toContainEqual(['generated/new.txt','create']); expect(review.changes.map(item => [item.path,item.action])).toContainEqual(['lib/value.ts','delete']);
  expect(() => manager.start('test-room', source, randomUUID(), actor, () => {}, runtime, true)).toThrow('Review or discard');
  expect(() => manager.importSnapshot('test-room', first.generation, 'stale', source)).toThrow('changed since review');
  const imported = manager.importSnapshot('test-room', first.generation, review.revision, source); manager.discard('test-room', first.generation);
  const next = manager.start('test-room', imported, randomUUID(), actor, () => {}, runtime, true); await state(manager, 'ready');
  expect(execFileSync(executable, ['exec', `coderoom-env-${next.generation}`, 'cat', 'generated/new.txt'], { encoding: 'utf8', windowsHide: true })).toBe('hello 🌍');
}, 60000);

it('runs declared npm packages in a writable Node environment without capturing the package volume', async () => {
  const { manager } = setup();
  const project = randomUUID(), packageId = randomUUID(), script = randomUUID();
  const source: WorkspaceSnapshot = { entries: [
    { id: project, name: 'project', parentId: null, kind: 'folder', deleted: false },
    { id: packageId, name: 'package.json', parentId: project, kind: 'file', deleted: false },
    { id: script, name: 'check.mjs', parentId: project, kind: 'file', deleted: false },
  ], contents: { [packageId]: JSON.stringify({ name: 'sample', type: 'module', dependencies: { 'is-number': '7.0.0' } }), [script]: 'import isNumber from "is-number"; console.log(isNumber(42));\n' } };
  const started = manager.start('test-room', source, randomUUID(), actor, () => {}, 'node', true);
  await vi.waitFor(() => expect(manager.status('test-room').environment?.status).toBe('ready'), { timeout: 60000 });
  const name = `coderoom-env-${started.generation}`;
  const info = JSON.parse(execFileSync(executable, ['inspect', name], { encoding: 'utf8', windowsHide: true }))[0];
  expect(info.HostConfig.NetworkMode).toBe('none');
  expect(info.Mounts.find((item: { Destination: string }) => item.Destination === '/dependencies').RW).toBe(false);
  expect(execFileSync(executable, ['exec', '--workdir', '/workspace/project', name, 'node', 'check.mjs'], { encoding: 'utf8', windowsHide: true }).trim()).toBe('true');
  execFileSync(executable, ['exec', name, 'sh', '-c', 'printf "changed\\n" > /workspace/project/check.mjs'], { windowsHide: true });
  manager.stop('test-room', started.generation, randomUUID(), actor.id); await state(manager, 'stopped');
  expect(manager.status('test-room').environment?.captureError).toBe('');
  const captured = manager.captured('test-room');
  expect(captured.entries.some(item => item.name === 'node_modules')).toBe(false);
  expect(captured.contents[script]).toBe('changed\n');
}, 120000);


it.each(['node','python'] as const)('rejects unsafe %s captures while still cleaning the container', async runtime => {
  const { manager } = setup();
  for (const command of ['ln -s /etc/passwd /workspace/link.txt', 'ln /workspace/main.ts /workspace/hardlink.txt', 'printf "\\000" > /workspace/binary.txt', 'dd if=/dev/zero of=/workspace/large.txt bs=1024 count=101 2>/dev/null']) {
    const first = manager.start('test-room', snapshot(), randomUUID(), actor, () => {}, runtime, true); await state(manager, 'ready');
    execFileSync(executable, ['exec', `coderoom-env-${first.generation}`, 'sh', '-c', command], { windowsHide: true });
    manager.stop('test-room', first.generation, randomUUID(), actor.id); await state(manager, 'stopped');
    expect(manager.status('test-room').environment?.captureError).toContain('could not be safely captured');
    expect(await new EnvironmentDocker().inspect(`coderoom-env-${first.generation}`, manager.instance)).toBeNull();
    manager.discard('test-room', first.generation); expect(manager.status('test-room').environment?.pendingChanges).toBe(false);
  }
}, 60000);

it.each(['node','python'] as const)('resumes retained %s text without importing and retains original editor conflicts',async runtime=>{
  const {manager}=setup();const source:WorkspaceSnapshot={entries:[{id:'main',name:'main.txt',parentId:null,kind:'file',deleted:false}],contents:{main:'base'}};
  const first=manager.start('test-room',source,randomUUID(),actor,()=>{},runtime,true);await state(manager,'ready');execFileSync(executable,['exec',`coderoom-env-${first.generation}`,'sh','-c','printf runtime-one > main.txt; mkdir build; printf generated > build/new.txt'],{windowsHide:true});manager.stop('test-room',first.generation,randomUUID(),actor.id);await state(manager,'stopped');
  const key=randomUUID(),next=manager.resume('test-room',first.generation,key,actor,()=>{});await state(manager,'ready');expect(execFileSync(executable,['exec',`coderoom-env-${next.generation}`,'cat','main.txt'],{windowsHide:true,encoding:'utf8'})).toBe('runtime-one');expect(execFileSync(executable,['exec',`coderoom-env-${next.generation}`,'cat','build/new.txt'],{windowsHide:true,encoding:'utf8'})).toBe('generated');expect(manager.resume('test-room',first.generation,key,actor,()=>{}).generation).toBe(next.generation);expect(source.contents.main).toBe('base');
  execFileSync(executable,['exec',`coderoom-env-${next.generation}`,'sh','-c','printf runtime-two > main.txt'],{windowsHide:true});manager.stop('test-room',next.generation,randomUUID(),actor.id);await state(manager,'stopped');const current={...source,contents:{main:'peer edit'}},review=manager.review('test-room',current);expect(review.conflicts).toBe(true);expect(manager.compare('test-room','main.txt',review.generation,review.revision,current).baseline?.text).toBe('base');expect(manager.captured('test-room').contents.main).toBe('runtime-two');
},45000);
