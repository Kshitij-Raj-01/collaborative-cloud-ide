import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { resolve, relative, isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { RunManager } from '../../server/runs';
import { DockerEngine } from '../../server/docker';
import { initialTree } from '../../src/workspace/files';
import { runActive } from '../../src/workspace/run';

const roots: string[] = []; const managers: RunManager[] = [];
const testRoot = resolve('work/runtime-tests'); mkdirSync(testRoot, { recursive: true });
const executable = process.platform === 'win32' ? 'docker.exe' : 'docker';
const actor = { id: 'test-owner', email: 'test@example.test', sessionHash: 'test-session', legacyOwner: false };
function setup() { const path = join(testRoot, randomUUID()); mkdirSync(path); roots.push(path); const manager = new RunManager(path); managers.push(manager); return { manager, path }; }
afterEach(async () => {
  vi.unstubAllEnvs(); for (const manager of managers.splice(0)) await manager.shutdown();
  for (const path of roots.splice(0)) { const rel = relative(testRoot, resolve(path)); if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Unsafe test cleanup'); rmSync(path, { recursive: true, force: true }); }
});
async function done(manager: RunManager, room = 'docker-room') { await vi.waitFor(() => expect(runActive(manager.status(room).run!.status)).toBe(false), { timeout: 20000 }); return manager.status(room).run!; }
function start(manager: RunManager, text: string) { return manager.start('docker-room', 'main', randomUUID(), { entries: initialTree().entries, contents: { main: text } }, actor, () => {}); }

it('executes TypeScript imports as a non-root user with read-only source and no host environment forwarding', async () => {
  vi.stubEnv('CODEROOM_TEST_SECRET', 'test-only-host-value'); const { manager, path } = setup();
  const source = { entries: [...initialTree().entries, { id: 'folder', parentId: null, name: 'lib', kind: 'folder' as const, deleted: false }, { id: 'helper', parentId: 'folder', name: 'value.ts', kind: 'file' as const, deleted: false }], contents: { main: `import fs from 'node:fs'; import { value } from './lib/value.ts'; console.log('value', value, 'uid', process.getuid()); console.log('secret', process.env.CODEROOM_TEST_SECRET ?? 'absent'); try { fs.writeFileSync('/workspace/forbidden.txt', 'no'); } catch (error) { console.log('write blocked', error.code); } console.error('stderr works');`, helper: 'export const value: number = 42;' } };
  const run = manager.start('docker-room', 'main', randomUUID(), source, actor, () => {});
  const result = await done(manager); expect(result.error).toBe(''); expect(result.status).toBe('succeeded'); expect(result.exitCode).toBe(0);
  expect(result.stdout).toContain('value 42 uid 1000'); expect(result.stdout).toContain('secret absent'); expect(result.stdout).toMatch(/write blocked (EROFS|EACCES)/); expect(result.stderr).toContain('stderr works');
  expect(existsSync(join(path, '_runs', run.id, 'source/forbidden.txt'))).toBe(false);
  expect(await new DockerEngine().inspect(`coderoom-run-${run.id}`, manager.instance)).toBeNull();
}, 30000);

it('confirms actual Docker resource/mount restrictions and supports stop, nonzero exits, timeout and output limits', async () => {
  const { manager } = setup(); const run = start(manager, 'setInterval(() => {}, 1000);');
  await vi.waitFor(() => expect(manager.status('docker-room').run?.status).toBe('running'), { timeout: 10000 });
  const info = JSON.parse(execFileSync(executable, ['inspect', `coderoom-run-${run.id}`], { encoding: 'utf8', windowsHide: true }))[0];
  expect(info.HostConfig.NetworkMode).toBe('none'); expect(info.HostConfig.ReadonlyRootfs).toBe(true); expect(info.Config.User).toBe('1000:1000');
  expect(info.HostConfig.Memory).toBe(128 * 1024 * 1024); expect(info.HostConfig.PidsLimit).toBe(64); expect(info.HostConfig.NanoCpus).toBe(1000000000); expect(info.HostConfig.CapDrop).toContain('ALL');
  expect(info.Mounts.find((mount: { Destination: string }) => mount.Destination === '/workspace').RW).toBe(false);
  await manager.cancel('docker-room', run.id); expect((await done(manager)).status).toBe('cancelled');
  start(manager, 'console.error("expected failure"); process.exit(7);'); expect((await done(manager)).exitCode).toBe(7);
  start(manager, 'while (true) {}'); expect((await done(manager)).status).toBe('timed_out');
  start(manager, 'while (true) process.stdout.write("x".repeat(4096));'); const limited = await done(manager); expect(limited.status).toBe('output_limit'); expect(Buffer.byteLength(limited.stdout)).toBeLessThanOrEqual(65536);
  const closing = start(manager, 'setInterval(() => {}, 1000);');
  await vi.waitFor(() => expect(manager.status('docker-room').run?.status).toBe('running'), { timeout: 10000 });
  await manager.shutdown(); expect((await done(manager)).status).toBe('cancelled');
  expect(await new DockerEngine().inspect(`coderoom-run-${closing.id}`, manager.instance)).toBeNull();
}, 60000);

it.each(['node', 'python'])('cleans the owned %s container and marks its job interrupted after an abrupt server-process crash', async language => {
  const { path } = setup(); let child: ChildProcess | undefined;
  try {
    let output = ''; child = spawn(process.execPath, ['--import', 'tsx', 'tests/docker/recovery-child.ts', path, language], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout?.on('data', data => { output += data; }); let error = ''; child.stderr?.on('data', data => { error += data; });
    await vi.waitFor(() => { if (child?.exitCode !== null) throw new Error(error); expect(output).toContain('"id"'); }, { timeout: 10000 });
    const id = JSON.parse(output.trim().split('\n')[0]).id;
    const engine = new DockerEngine(); const old = managers.at(-1)!;
    await vi.waitFor(async () => expect((await engine.inspect(`coderoom-run-${id}`, old.instance))?.running).toBe(true), { timeout: 10000 });
    const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
    const recovered = new RunManager(path); managers.push(recovered);
    await vi.waitFor(() => expect(recovered.status('recovery-room').run?.status).toBe('interrupted'), { timeout: 15000 });
    expect(await engine.inspect(`coderoom-run-${id}`, recovered.instance)).toBeNull();
  } finally { if (child && child.exitCode === null && child.signalCode === null) { const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited; } }
}, 30000);

it('executes nested Python imports with Unicode output while blocking writes, network and host environment forwarding', async () => {
  vi.stubEnv('CODEROOM_PYTHON_TEST_SECRET', 'host-only-test-value'); const { manager, path } = setup();
  const entries = [
    { id: 'folder', parentId: null, name: 'src', kind: 'folder' as const, deleted: false },
    { id: 'main', parentId: 'folder', name: 'main script.py', kind: 'file' as const, deleted: false },
    { id: 'helper', parentId: 'folder', name: 'helper.py', kind: 'file' as const, deleted: false },
  ];
  const text = `import os, sys, socket\nfrom helper import value\nprint(value, 'uid', os.getuid())\nprint('secret', os.environ.get('CODEROOM_PYTHON_TEST_SECRET', 'absent'))\nprint('नमस्ते 🌍')\nprint('stderr works', file=sys.stderr)\ntry:\n    open('/workspace/forbidden.txt', 'w').write('no')\nexcept OSError:\n    print('write blocked')\ntry:\n    socket.create_connection(('1.1.1.1', 53), timeout=0.2)\nexcept OSError:\n    print('network blocked')\nprint('bytecode disabled', sys.dont_write_bytecode)\n`;
  const run = manager.start('docker-room', 'main', randomUUID(), { entries, contents: { main: text, helper: 'value = 42\n' } }, actor, () => {});
  const result = await done(manager); expect(result.status).toBe('succeeded'); expect(result.exitCode).toBe(0); expect(result.error).toBe('');
  for (const fragment of ['42 uid 1000', 'secret absent', 'नमस्ते 🌍', 'write blocked', 'network blocked', 'bytecode disabled True']) expect(result.stdout).toContain(fragment);
  expect(result.stderr).toContain('stderr works'); expect(existsSync(join(path, '_runs', run.id, 'source/forbidden.txt'))).toBe(false);
  expect(await new DockerEngine().inspect(`coderoom-run-${run.id}`, manager.instance)).toBeNull();
}, 30000);

it('bounds Python output and wall time and cancels the owned container after live unbuffered output', async () => {
  const { manager } = setup();
  const startPython = (text: string) => manager.start('docker-room', 'main', randomUUID(), { entries: [{ ...initialTree().entries[0], name: 'main.py' }], contents: { main: text } }, actor, () => {});
  startPython('import sys\nprint("expected failure", file=sys.stderr)\nsys.exit(7)');
  const failed = await done(manager); expect(failed.status).toBe('failed'); expect(failed.exitCode).toBe(7); expect(failed.stderr).toContain('expected failure');
  startPython('while True:\n    pass'); expect((await done(manager)).status).toBe('timed_out');
  startPython('while True:\n    print("x" * 4096)'); const limited = await done(manager); expect(limited.status).toBe('output_limit'); expect(Buffer.byteLength(limited.stdout) + Buffer.byteLength(limited.stderr)).toBeLessThanOrEqual(65536);
  const active = startPython('import time\nprint("Active Python")\ntime.sleep(60)');
  await vi.waitFor(() => expect(manager.status('docker-room').run?.stdout).toContain('Active Python'), { timeout: 10000 });
  await manager.cancel('docker-room', active.id); expect((await done(manager)).status).toBe('cancelled');
  expect(await new DockerEngine().inspect(`coderoom-run-${active.id}`, manager.instance)).toBeNull();
}, 60000);

it('delivers finite Unicode input and EOF to Node and Python, including empty input and early exit', async () => {
  const { manager } = setup();
  const launch = (name: string, source: string, stdin: string) => manager.start('docker-room', 'main', randomUUID(), { entries: initialTree().entries.map(e => e.id === 'main' ? { ...e, name } : e), contents: { main: source } }, actor, () => {}, stdin);
  launch('main.js', "const fs=require('node:fs'); console.log(JSON.stringify(fs.readFileSync(0,'utf8')));", 'héllo\r\nworld');
  let result = await done(manager); expect(result.status).toBe('succeeded'); expect(result.stdout).toBe(JSON.stringify('héllo\nworld')+'\n');
  launch('main.py', 'import sys\na = input()\nb = input()\nprint(a + "|" + b)\nprint(repr(sys.stdin.read()))', 'héllo\nworld');
  result = await done(manager); expect(result.status).toBe('succeeded'); expect(result.stdout).toBe("héllo|world\n''\n");
  launch('main.py', 'import sys\nprint(repr(sys.stdin.read()))', '');
  result = await done(manager); expect(result.status).toBe('succeeded'); expect(result.stdout).toBe("''\n");
  launch('main.js', 'process.exit(0)', 'x'.repeat(2048)); expect((await done(manager)).status).toBe('succeeded');
}, 60000);
