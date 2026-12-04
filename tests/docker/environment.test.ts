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
it.each(['node', 'python'])('recovers an owned %s environment after an abrupt control-process crash without losing source', async runtime => {
  const { directory, manager: old } = setup(); let child: ChildProcess | undefined;
  try {
    child = spawn(process.execPath, ['--import', 'tsx', 'tests/docker/environment-recovery-child.ts', directory, runtime], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); let output = '', error = '';
    child.stdout?.on('data', bytes => { output += bytes; }); child.stderr?.on('data', bytes => { error += bytes; });
    await vi.waitFor(() => { if (child?.exitCode !== null) throw new Error(error); expect(output).toContain('"generation"'); }, { timeout: 25000 });
    const generation = JSON.parse(output.trim().split('\n')[0]).generation; const engine = new EnvironmentDocker(); expect((await engine.inspect(`coderoom-env-${generation}`, old.instance))?.health).toBe('healthy');
    const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
    const recovered = new EnvironmentManager(directory); managers.push(recovered); await state(recovered, 'stopped', 'recovery-room');
    expect(await engine.inspect(`coderoom-env-${generation}`, recovered.instance)).toBeNull(); expect(readFileSync(join(directory, '_environments/recovery-room/source/main.ts'), 'utf8')).toContain('saved source');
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
