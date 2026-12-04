import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { RunManager } from '../../server/runs';
import { dockerCreateArgs, type RuntimeEngine, type ContainerState } from '../../server/docker';
import { fileRuntime, runnableFile, PYTHON_RUNTIME_IMAGE, RUNTIME_IMAGE, runActive, runInput, RUN_INPUT_BYTES, RUN_TIMEOUT_MS, RUN_OUTPUT_BYTES } from './run';
import { initialTree } from './files';

class FakeDocker implements RuntimeEngine {
  created: string[] = []; removed: string[] = []; hold = false; flood = false; chunks: Buffer[] = [Buffer.from('Hello Docker\n')];
  private containers = new Map<string, ContainerState>(); private attached = new Map<string, () => void>();
  inputs: string[] = [];
  imagePaths: (string | undefined)[] = [];
  async image(path?: string) { this.imagePaths.push(path); return `sha256:${'a'.repeat(64)}`; }
  async create(name: string, _image: string, directory: string, path: string) { expect(readFileSync(join(directory, path), 'utf8')).toContain('console'); this.created.push(name); this.containers.set(name, { running: false, exitCode: 0 }); }
  async attach(name: string, output: (stream: 'stdout' | 'stderr', bytes: Buffer) => void, stdin = '') {
    this.inputs.push(stdin);
    this.containers.get(name)!.running = true;
    const done = new Promise<void>(resolve => this.attached.set(name, resolve));
    if (this.flood) output('stdout', Buffer.alloc(RUN_OUTPUT_BYTES + 100, 120)); else for (const chunk of this.chunks) output('stdout', chunk);
    if (!this.hold && !this.flood) { this.containers.get(name)!.running = false; this.attached.get(name)!(); }
    await done;
  }
  async inspect(name: string) { return this.containers.get(name) ?? null; }
  async remove(name: string) { this.removed.push(name); this.containers.delete(name); this.attached.get(name)?.(); }
}
const paths: string[] = []; const managers: RunManager[] = [];
afterEach(async () => { vi.restoreAllMocks(); vi.useRealTimers(); for (const manager of managers.splice(0)) await manager.shutdown(); for (const path of paths.splice(0)) rmSync(path, { recursive: true, force: true }); });
const actor = { id: 'test-owner', email: 'test@example.test', sessionHash: 'fake-session', legacyOwner: false };
const snapshot = () => ({ entries: initialTree().entries, contents: { main: 'console.log("Hello");' } });
function setup(engine = new FakeDocker()) { const directory = mkdtempSync(join(tmpdir(), 'coderoom-run-')); paths.push(directory); const manager = new RunManager(directory, engine); managers.push(manager); return { manager, engine, directory }; }
async function finished(manager: RunManager, room = 'test-room') { await vi.waitFor(() => expect(runActive(manager.status(room).run!.status)).toBe(false)); return manager.status(room).run!; }

it('materializes immutable source, records output, persists results and reuses the same idempotency key', async () => {
  const { manager, engine, directory } = setup(); const source = snapshot(); const requestId = randomUUID();
  const run = manager.start('test-room', 'main', requestId, source, actor, () => {});
  source.contents.main = 'later editor change';
  expect(manager.start('test-room', 'main', requestId, source, actor, () => {}).id).toBe(run.id);
  const result = await finished(manager); expect(result.status).toBe('succeeded'); expect(result.stdout).toBe('Hello Docker\n'); expect(result.exitCode).toBe(0);
  expect(readFileSync(join(directory, '_runs', run.id, 'source/main.ts'), 'utf8')).toBe('console.log("Hello");');
  expect(engine.created).toHaveLength(1); expect(engine.removed).toHaveLength(1);
  const restarted = new RunManager(directory, engine); managers.push(restarted); expect(restarted.status('test-room').run?.stdout).toBe(result.stdout);
  expect(JSON.stringify(result)).not.toContain(actor.sessionHash);
});

it('stops held execution on cancellation and session revocation without starting a duplicate', async () => {
  const engine = new FakeDocker(); engine.hold = true; const { manager } = setup(engine);
  const run = manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {});
  await vi.waitFor(() => expect(manager.status('test-room').run?.status).toBe('running'));
  expect(() => manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {})).toThrow('already active');
  await manager.cancel('test-room', run.id); expect((await finished(manager)).status).toBe('cancelled');
  manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {});
  await vi.waitFor(() => expect(manager.status('test-room').run?.status).toBe('running'));
  manager.revoke({ sessionHash: actor.sessionHash }); expect((await finished(manager)).status).toBe('cancelled');
});

it('enforces wall time and output caps and preserves split UTF-8 output', async () => {
  const engine = new FakeDocker(); engine.hold = true; const { manager } = setup(engine);
  vi.useFakeTimers();
  manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {});
  await vi.waitFor(() => expect(manager.status('test-room').run?.status).toBe('running'));
  await vi.advanceTimersByTimeAsync(RUN_TIMEOUT_MS + 1); vi.useRealTimers();
  expect((await finished(manager)).status).toBe('timed_out');
  engine.hold = false; engine.flood = true; manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {});
  const limited = await finished(manager); expect(limited.status).toBe('output_limit'); expect(Buffer.byteLength(limited.stdout)).toBeLessThanOrEqual(RUN_OUTPUT_BYTES);
  engine.flood = false; const bytes = Buffer.from('नमस्ते 🌍'); engine.chunks = [...bytes].map(byte => Buffer.from([byte]));
  manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {}); expect((await finished(manager)).stdout).toBe('नमस्ते 🌍');
});

it('rejects unsupported/traversing sources and access failures before creating source directories', () => {
  const { manager, directory } = setup(); const source = snapshot(); source.entries[0].name = '../escape.ts';
  expect(() => manager.start('test-room', 'main', randomUUID(), source, actor, () => {})).toThrow();
  source.entries[0].name = 'main.txt'; expect(() => manager.start('test-room', 'main', randomUUID(), source, actor, () => {})).toThrow('JavaScript');
  expect(() => manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => { throw new Error('Access denied'); })).toThrow('Access denied');
  expect(readdirSync(join(directory, '_runs'))).toHaveLength(0);
});

it('uses a fixed restricted Docker policy and passes source paths as literal arguments', () => {
  const args = dockerCreateArgs(`coderoom-run-${randomUUID()}`, `sha256:${'a'.repeat(64)}`, '/safe/source', 'hello; echo x.ts', 'instance');
  expect(args).toContain('--read-only'); expect(args[args.indexOf('--network') + 1]).toBe('none'); expect(args[args.indexOf('--user') + 1]).toBe('1000:1000');
  expect(args[args.indexOf('--memory') + 1]).toBe('128m'); expect(args[args.indexOf('--pids-limit') + 1]).toBe('64'); expect(args[args.indexOf('--mount') + 1]).toBe('type=bind,source=/safe/source,target=/workspace,readonly');
  expect(args.slice(-3)).toEqual(['node', '--', '/workspace/hello; echo x.ts']);
});

it('selects only fixed Node/Python profiles and retains the same Docker isolation for Python arguments', () => {
  for (const path of ['a.js', 'a.MTS', 'a.cjs', 'src/a.ts']) expect(fileRuntime(path)?.image).toBe(RUNTIME_IMAGE);
  for (const path of ['a.py', 'src/A.PY']) expect(fileRuntime(path)?.image).toBe(PYTHON_RUNTIME_IMAGE);
  for (const path of ['a.py.txt', 'a.py/child', 'x.tsx', 'x.jsx', 'x.sh', 'Dockerfile', 'python:latest']) expect(runnableFile(path)).toBe(false);
  const name = `coderoom-run-${randomUUID()}`, image = `sha256:${'a'.repeat(64)}`;
  const python = dockerCreateArgs(name, image, '/safe/source', 'src/hello; echo x.py', 'instance');
  const node = dockerCreateArgs(name, image, '/safe/source', 'main.ts', 'instance');
  expect(python.slice(0, python.indexOf(image) + 1)).toEqual(node.slice(0, node.indexOf(image) + 1));
  expect(python.slice(-7)).toEqual(['python', '-E', '-s', '-B', '-u', '--', '/workspace/src/hello; echo x.py']);
  expect(() => dockerCreateArgs(name, image, '/safe/source', 'main.sh', 'instance')).toThrow('Unsupported');
});

it('chooses the image from the captured Python path and retries the same completed request without reinterpreting renamed source', async () => {
  const { manager, engine, directory } = setup(); const source = snapshot(); source.entries[0].name = 'script.py'; source.contents.main = 'print("console test")';
  const request = randomUUID(); const run = manager.start('test-room', 'main', request, source, actor, () => {});
  source.entries[0].name = 'script.ts'; source.contents.main = 'console.log("later");';
  expect((await finished(manager)).path).toBe('script.py'); expect(engine.imagePaths).toEqual(['script.py']);
  expect(readFileSync(join(directory, '_runs', run.id, 'source/script.py'), 'utf8')).toBe('print("console test")');
  expect(manager.start('test-room', 'main', request, source, actor, () => {}).id).toBe(run.id); expect(engine.created).toHaveLength(1);
  const restarted = new RunManager(directory, engine); managers.push(restarted); expect(restarted.status('test-room').run?.path).toBe('script.py');
});

it('does not fall back to a different runtime if the selected Python image is unavailable', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { manager, engine } = setup(); const source = snapshot(); source.entries[0].name = 'main.py';
  engine.image = async path => { expect(path).toBe('main.py'); throw new Error(`Docker or the runtime image is unavailable. Run npm run runtime:setup (${PYTHON_RUNTIME_IMAGE}).`); };
  manager.start('test-room', 'main', randomUUID(), source, actor, () => {});
  const result = await finished(manager); expect(result.status).toBe('failed'); expect(result.error).toContain(PYTHON_RUNTIME_IMAGE); expect(engine.created).toHaveLength(0);
});

it('caps concurrent jobs and never creates a container cancelled during preparation', async () => {
  const engine = new FakeDocker(); let release!: (image: string) => void;
  const waiting = new Promise<string>(resolve => { release = resolve; }); engine.image = () => waiting;
  const { manager } = setup(engine);
  const first = manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {});
  manager.start('other-room', 'main', randomUUID(), snapshot(), actor, () => {});
  expect(() => manager.start('third-room', 'main', randomUUID(), snapshot(), actor, () => {})).toThrow('Two runs');
  await manager.cancel('test-room', first.id); release(`sha256:${'a'.repeat(64)}`);
  expect((await finished(manager)).status).toBe('cancelled'); expect((await finished(manager, 'other-room')).status).toBe('succeeded'); expect(engine.created).toHaveLength(1);
});

it('clears completed snapshots only in the chosen room and refuses active history cleanup', async () => {
  const engine = new FakeDocker(); engine.hold = true; const { manager, directory } = setup(engine);
  const run = manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {});
  await vi.waitFor(() => expect(manager.status('test-room').run?.status).toBe('running'));
  expect(() => manager.clear('test-room')).toThrow('Stop the run');
  await manager.cancel('test-room', run.id); await finished(manager);
  engine.hold = false; const other = manager.start('other-room', 'main', randomUUID(), snapshot(), actor, () => {}); await finished(manager, 'other-room');
  manager.clear('test-room'); expect(manager.status('test-room').run).toBeNull(); expect(manager.status('other-room').run?.id).toBe(other.id);
  expect(readdirSync(join(directory, '_runs'))).toEqual([other.id]);
});

it('still removes an active container when writing the stop record fails', async () => {
  const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
  const engine = new FakeDocker(); engine.hold = true; const { manager, directory } = setup(engine);
  const run = manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {});
  await vi.waitFor(() => expect(manager.status('test-room').run?.status).toBe('running'));
  mkdirSync(join(directory, '_runs', run.id, 'run.json.tmp'));
  await manager.cancel('test-room', run.id); expect((await finished(manager)).status).toBe('cancelled'); expect(engine.removed).toContain(`coderoom-run-${run.id}`);
  expect(manager.status('test-room').recoveryError).toContain('could not be saved'); logs.mockRestore();
});

it('joins cancellation and completion cleanup while removal is still in progress instead of blocking later runs', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const engine = new FakeDocker(); engine.hold = true; const originalRemove = engine.remove.bind(engine);
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  let removing = false, calls = 0;
  engine.remove = async name => {
    calls++;
    if (removing) throw new Error('Removal is already in progress');
    removing = true;
    await originalRemove(name); // Attach completes before the Engine's removal request returns.
    await gate; removing = false;
  };
  const { manager } = setup(engine); const run = manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {});
  await vi.waitFor(() => expect(manager.status('test-room').run?.status).toBe('running'));
  const cancelled = manager.cancel('test-room', run.id);
  try {
    // Drain the completion continuation while Docker removal remains held.
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(calls).toBe(1);
  } finally { release(); await cancelled; }
  expect((await finished(manager)).status).toBe('cancelled'); expect(manager.status('test-room').recoveryError).toBe('');
  engine.hold = false; manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {});
  expect((await finished(manager)).status).toBe('succeeded');
});

it('bounds normalized input by UTF-8 bytes and rejects invalid types', () => {
  expect(runInput()).toBe(''); expect(runInput('a\r\nb\rc')).toBe('a\nb\nc');
  expect(runInput('é'.repeat(RUN_INPUT_BYTES / 2))).toHaveLength(1024);
  expect(() => runInput('é'.repeat(1025))).toThrow('2048 UTF-8 bytes');
  expect(() => runInput(null)).toThrow('must be text');
});
it('captures input privately with the run and preserves it on retries and restart', async () => {
  const { manager, engine, directory } = setup(); const key = randomUUID();
  expect(() => manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {}, 'x'.repeat(2049))).toThrow('2048 UTF-8 bytes');
  expect(readdirSync(manager.root)).toHaveLength(0);
  const run = manager.start('test-room', 'main', key, snapshot(), actor, () => {}, 'first\r\nsecond');
  expect(manager.start('test-room', 'main', key, snapshot(), actor, () => {}, 'changed').id).toBe(run.id);
  await finished(manager); expect(engine.inputs).toEqual(['first\nsecond']);
  expect(manager.status('test-room').run).not.toHaveProperty('stdin');
  expect(JSON.parse(readFileSync(join(directory, '_runs', run.id, 'run.json'), 'utf8')).stdin).toBe('first\nsecond');
  await manager.shutdown(); const restored = new RunManager(directory, engine); managers.push(restored);
  expect(restored.start('test-room', 'main', key, snapshot(), actor, () => {}, 'changed again').id).toBe(run.id);
  expect(engine.inputs).toHaveLength(1);
});

it('orders history by accepted sequence despite clock reversal and keeps summaries private and room scoped', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-04T10:00:00Z'));
  const { manager, engine, directory } = setup(); engine.chunks = [Buffer.from('first result')];
  const first = manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {}, 'private input'); await finished(manager);
  vi.setSystemTime(new Date('2026-12-03T10:00:00Z')); engine.chunks = [Buffer.from('later result')];
  const renamed = snapshot(); renamed.entries = renamed.entries.map(e => ({ ...e, name: 'renamed.ts' }));
  const latest = manager.start('test-room', 'main', randomUUID(), renamed, actor, () => {}); await finished(manager);
  manager.start('other-room', 'main', randomUUID(), snapshot(), actor, () => {}); await finished(manager, 'other-room');
  const status = manager.status('test-room'); expect(status.run?.id).toBe(latest.id); expect(status.history.map(r => r.id)).toEqual([latest.id, first.id]);
  for (const item of status.history) for (const key of ['stdout', 'stderr', 'error', 'stdin', 'requestedBy', 'requestId', 'imageId', 'sequence']) expect(item).not.toHaveProperty(key);
  expect(manager.result('test-room', first.id)).toMatchObject({ stdout: 'first result', path: 'main.ts' });
  expect(manager.result('test-room', latest.id).path).toBe('renamed.ts');
  expect(() => manager.result('other-room', first.id)).toThrow('Run not found'); expect(() => manager.result('test-room', randomUUID())).toThrow('Run not found');
  status.history[0].path = 'mutated'; expect(manager.result('test-room', latest.id).path).toBe('renamed.ts');
  await manager.shutdown(); const restored = new RunManager(directory, engine); managers.push(restored);
  expect(restored.status('test-room').history.map(r => r.id)).toEqual([latest.id, first.id]);
  expect(restored.result('test-room', first.id).stdout).toBe('first result');
  restored.clear('test-room'); expect(restored.status('test-room').history).toEqual([]);
  expect(() => restored.result('test-room', first.id)).toThrow('Run not found'); expect(restored.status('other-room').history).toHaveLength(1);
});
it('loads old checkpoints without sequence or input and orders a new run ahead of them', async () => {
  const { manager, engine, directory } = setup();
  const run = manager.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {}); await finished(manager); await manager.shutdown();
  const path = join(directory, '_runs', run.id, 'run.json'); const record = JSON.parse(readFileSync(path, 'utf8')); delete record.sequence; delete record.stdin;
  record.createdAt = '2099-01-01T00:00:00.000Z'; writeFileSync(path, JSON.stringify(record));
  const restored = new RunManager(directory, engine); managers.push(restored);
  expect(restored.status('test-room').history[0].id).toBe(run.id);
  const latest = restored.start('test-room', 'main', randomUUID(), snapshot(), actor, () => {}); await finished(restored);
  expect(restored.status('test-room').history.map(r => r.id)).toEqual([latest.id, run.id]);
  expect(restored.result('test-room', run.id).stdout).toBe('Hello Docker\n');
});
