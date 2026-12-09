import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { EnvironmentManager } from '../../server/environments';
import type { EnvironmentEngine } from '../../server/environment-docker';
import { CommandManager } from '../../server/commands';
import { terminalChunk } from './terminal-input';
import { DockerOutput, commandArguments, type CommandEngine, type CommandTarget, type DockerExec } from '../../server/command-docker';
import { COMMAND_OUTPUT_BYTES, COMMAND_TIMEOUT_MS, PACKAGE_SCRIPT_TIMEOUT_MS, TERMINAL_TIMEOUT_MS, TERMINAL_IDLE_TIMEOUT_MS, TERMINAL_INPUT_BYTES, commandActive } from './command';
const root = resolve('work/command-models'); mkdirSync(root, { recursive: true });
const actor = { id: 'owner', email: 'owner@example.test', sessionHash: 'session-a', legacyOwner: false };
class ExecEngine implements CommandEngine {
  count = 0; hold = false; code = 0; chunks: { stream: 'stdout' | 'stderr'; data: Buffer }[] = [{ stream: 'stdout', data: Buffer.from('hello') }];
  targets = new Map<string, string>(); waiting = new Map<string, () => void>();
  inputs: string[] = []; liveInputs:string[]=[];sizes:number[][]=[];
  inputReady(){return this.hold;}
  async input(_exec:DockerExec,text:string){this.liveInputs.push(text);}
  async resize(_exec:DockerExec,columns:number,rows:number){this.sizes.push([columns,rows]);}
  async create(target: CommandTarget, _command: string, stdin = '') { this.inputs.push(stdin); const id = (++this.count).toString(16).padStart(64, '0'); this.targets.set(id, target.name); return { id, containerId: 'a'.repeat(64) }; }
  async start(exec: DockerExec, output: (stream: 'stdout' | 'stderr', bytes: Buffer) => void) { const wait = this.hold ? new Promise<void>(resolve => this.waiting.set(exec.id, resolve)) : Promise.resolve(); for (const chunk of this.chunks) output(chunk.stream, chunk.data); await wait; }
  async inspect() { return { running: false, exitCode: this.code }; }
  release(name?: string) { for (const [id, done] of this.waiting) if (!name || this.targets.get(id) === name) { this.waiting.delete(id); done(); } }
}
class NodeEngine implements EnvironmentEngine {
  states = new Set<string>(); failRemove = false;
  constructor(readonly commands: ExecEngine) {}
  async image() { return `sha256:${'a'.repeat(64)}`; }
  async create(name: string) { this.states.add(name); }
  async start() {}
  async inspect(name: string) { return this.states.has(name) ? { running: true, health: 'healthy' } : null; }
  async remove(name: string) { if (this.failRemove) throw new Error('Docker unavailable'); this.states.delete(name); this.commands.release(name); }
}
const fixtures: { directory: string; commands: CommandManager; environments: EnvironmentManager; engine: ExecEngine; nodes: NodeEngine }[] = [];
async function setup() {
  const directory = mkdtempSync(join(root, 'test-')); const engine = new ExecEngine(); const nodes = new NodeEngine(engine); const environments = new EnvironmentManager(directory, nodes); const commands = new CommandManager(directory, environments, engine);
  fixtures.push({ directory, commands, environments, engine, nodes });
  const value = environments.start('test-room', { entries: [], contents: {} }, randomUUID(), actor, () => {});
  await vi.waitFor(() => expect(environments.status('test-room').environment?.status).toBe('ready')); await vi.waitFor(() => expect(commands.status('test-room').recovering).toBe(false));
  return { directory, commands, environments, engine, nodes, generation: value.generation };
}
async function finished(commands: CommandManager) { await vi.waitFor(() => expect(commandActive(commands.status('test-room').command!.status)).toBe(false)); return commands.status('test-room').command!; }
afterEach(async () => {
  const all = fixtures.splice(0); for (const item of all) { item.nodes.failRemove = false; item.engine.release(); }
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(COMMAND_TIMEOUT_MS + 20000); vi.useRealTimers();
  for (const item of all) { await item.commands.shutdown(); await item.environments.shutdown(); const rel = relative(root, resolve(item.directory)); if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Unsafe command model cleanup'); rmSync(item.directory, { recursive: true, force: true }); }
  vi.restoreAllMocks();
});
it('decodes Docker frames split at every byte without buffering payload frames', () => {
  const chunks: Buffer[] = []; const parser = new DockerOutput((stream, data) => { expect(stream).toBe('stderr'); chunks.push(data); }); const data = Buffer.from('नमस्ते 🌍'); const header = Buffer.alloc(8); header[0] = 2; header.writeUInt32BE(data.length, 4);
  for (const byte of Buffer.concat([header, data])) parser.push(Buffer.from([byte])); parser.finish(); expect(Buffer.concat(chunks)).toEqual(data);
  const malformed = new DockerOutput(() => {}); expect(() => malformed.push(Buffer.from([9, 0, 0, 0, 0, 0, 0, 0]))).toThrow('Invalid'); const partial = new DockerOutput(() => {}); partial.push(header); expect(() => partial.finish()).toThrow('Truncated');
});
it('persists verified output and retries a request without executing it again after restart', async () => {
  const { commands, environments, engine, directory, generation } = await setup(); const requestId = randomUUID(); engine.code = 7;
  const run = commands.start('test-room', generation, 'exit 7', requestId, actor, () => {}); const result = await finished(commands); expect(result.status).toBe('failed'); expect(result.exitCode).toBe(7); expect(result.stdout).toBe('hello');
  expect(commands.start('test-room', generation, 'different text', requestId, actor, () => {}).id).toBe(run.id); expect(engine.count).toBe(1); await commands.shutdown();
  const restored = new CommandManager(directory, environments, engine); await vi.waitFor(() => expect(restored.status('test-room').recovering).toBe(false));
  try { expect(restored.start('test-room', generation, 'ignored retry', requestId, actor, () => {}).id).toBe(run.id); expect(engine.count).toBe(1); } finally { await restored.shutdown(); }
  expect(readFileSync(join(directory, '_commands', `${run.id}.json`), 'utf8')).not.toContain(actor.sessionHash);
});
it('cancels the environment and rejects another command or history clear while one is active', async () => {
  const { commands, environments, engine, generation } = await setup(); engine.hold = true;
  const run = commands.start('test-room', generation, 'sleep 30', randomUUID(), actor, () => {}); await vi.waitFor(() => expect(commands.status('test-room').command?.status).toBe('running'));
  expect(() => commands.start('test-room', generation, 'next', randomUUID(), actor, () => {})).toThrow('already active'); expect(() => commands.clear('test-room')).toThrow('cleanup');
  commands.cancel('test-room', run.id); expect((await finished(commands)).status).toBe('cancelled'); expect(environments.generationStopped('test-room', generation)).toBe(true);
});
it('bounds decoded output and kills the environment when the raw output budget is reached', async () => {
  const { commands, environments, engine, generation } = await setup(); engine.hold = true; engine.chunks = [{ stream: 'stdout', data: Buffer.alloc(COMMAND_OUTPUT_BYTES + 1, 'x') }];
  commands.start('test-room', generation, 'flood', randomUUID(), actor, () => {}); const result = await finished(commands); expect(result.status).toBe('output_limit'); expect(Buffer.byteLength(result.stdout)).toBe(COMMAND_OUTPUT_BYTES); expect(environments.generationStopped('test-room', generation)).toBe(true);
});
it('times out an active exec and confirms environment cleanup', async () => {
  const { commands, environments, engine, generation } = await setup(); engine.hold = true; vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  commands.start('test-room', generation, 'long-running', randomUUID(), actor, () => {}); await vi.waitFor(() => expect(commands.status('test-room').command?.status).toBe('running'));
  await vi.advanceTimersByTimeAsync(COMMAND_TIMEOUT_MS + 1000); expect(commands.status('test-room').command?.status).toBe('timed_out'); expect(environments.generationStopped('test-room', generation)).toBe(true); vi.useRealTimers();
});
it('keeps command-session revocation effective after completed history is cleared', async () => {
  const { commands, environments, generation } = await setup(); const other = { ...actor, sessionHash: 'session-b' };
  commands.start('test-room', generation, 'background task', randomUUID(), other, () => {}); await finished(commands); commands.clear('test-room'); expect(commands.status('test-room').command).toBeNull();
  environments.revoke({ sessionHash: other.sessionHash }); await vi.waitFor(() => expect(environments.generationStopped('test-room', generation)).toBe(true));
});
it('retains an unconfirmed cleanup record and refuses history deletion until recovery', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {}); const { commands, engine, nodes, generation } = await setup(); engine.hold = true; nodes.failRemove = true;
  const run = commands.start('test-room', generation, 'hold', randomUUID(), actor, () => {}); await vi.waitFor(() => expect(commands.status('test-room').command?.status).toBe('running')); commands.cancel('test-room', run.id); engine.release();
  const result = await finished(commands); expect(result.status).toBe('failed'); expect(commands.status('test-room').recoveryError).toContain('termination'); expect(() => commands.clear('test-room')).toThrow('cleanup');
});
it('rejects invalid, oversized and unauthorized commands without allocating an exec', async () => {
  const { commands, engine, generation } = await setup();
  expect(() => commands.start('test-room', generation, 'x'.repeat(2049), randomUUID(), actor, () => {})).toThrow('2048'); expect(() => commands.start('test-room', generation, 'bad\0value', randomUUID(), actor, () => {})).toThrow('2048');
  expect(() => commands.start('test-room', generation, 'node', randomUUID(), actor, () => { throw new Error('Denied'); })).toThrow('Denied'); expect(engine.count).toBe(0);
});

it('lists room-scoped summaries in execution order with full results only on demand', async () => {
  const { commands, engine, generation } = await setup();
  const clock = vi.spyOn(Date.prototype, 'toISOString').mockReturnValue('2026-12-02T12:00:00.000Z');
  const first = commands.start('test-room', generation, 'first', randomUUID(), actor, () => {}); await finished(commands);
  engine.chunks = [{ stream: 'stderr', data: Buffer.from('second output') }]; engine.code = 2;
  const second = commands.start('test-room', generation, 'second', randomUUID(), actor, () => {}); await finished(commands); clock.mockRestore();
  const state = commands.status('test-room'); expect(state.history.map(item => item.id)).toEqual([second.id, first.id]);
  expect(state.history[0].exitCode).toBe(2); expect(state.history[0]).not.toHaveProperty('stderr'); expect(state.history[0]).not.toHaveProperty('requestId'); expect(state.history[0]).not.toHaveProperty('requestedBy'); expect(state.history[0]).not.toHaveProperty('exec');
  expect(commands.result('test-room', first.id).stdout).toBe('hello'); expect(commands.result('test-room', second.id).stderr).toBe('second output');
  expect(commands.status('other-room').history).toEqual([]); expect(() => commands.result('other-room', first.id)).toThrow('not found'); expect(() => commands.result('test-room', randomUUID())).toThrow('not found');
  expect(engine.count).toBe(2); commands.clear('test-room'); expect(commands.status('test-room').history).toEqual([]); expect(() => commands.result('test-room', first.id)).toThrow('not found');
});
it('restores all retained command results in order without executing history after restart', async () => {
  const { commands, environments, engine, directory, generation } = await setup();
  const first = commands.start('test-room', generation, 'first', randomUUID(), actor, () => {}); await finished(commands);
  engine.chunks = [{ stream: 'stdout', data: Buffer.from('newer') }]; const second = commands.start('test-room', generation, 'second', randomUUID(), actor, () => {}); await finished(commands); await commands.shutdown();
  const restored = new CommandManager(directory, environments, engine);
  try {
    await vi.waitFor(() => expect(restored.status('test-room').recovering).toBe(false));
    expect(restored.status('test-room').history.map(item => item.id)).toEqual([second.id, first.id]); expect(restored.result('test-room', first.id).stdout).toBe('hello'); expect(engine.count).toBe(2);
  } finally { await restored.shutdown(); }
});

it('captures normalized command input privately, enforces UTF-8 bounds and retries original input after restart',async()=>{
  const {commands,environments,engine,directory,generation}=await setup();const request=randomUUID();
  for(const input of [null,42,'é'.repeat(1025)]) expect(()=>commands.start('test-room',generation,'cat',randomUUID(),actor,()=>{},input)).toThrow();expect(engine.count).toBe(0);
  const first=commands.start('test-room',generation,'cat',request,actor,()=>{},'héllo\r\nworld');await finished(commands);
  expect(engine.inputs).toEqual(['héllo\nworld']);expect(commands.result('test-room',first.id)).not.toHaveProperty('stdin');expect(commands.status('test-room').history[0]).not.toHaveProperty('stdin');
  expect(JSON.parse(readFileSync(join(directory,'_commands',`${first.id}.json`),'utf8')).stdin).toBe('héllo\nworld');
  expect(commands.start('test-room',generation,'cat',request,actor,()=>{},'changed').id).toBe(first.id);expect(engine.count).toBe(1);
  await commands.shutdown();const restored=new CommandManager(directory,environments,engine);try{await vi.waitFor(()=>expect(restored.status('test-room').recovering).toBe(false));expect(restored.start('test-room',generation,'cat',request,actor,()=>{},'changed again').id).toBe(first.id);expect(engine.count).toBe(1);}finally{await restored.shutdown();}
});
it('keeps command and input in separate literal argv fields and preserves the empty-input path',()=>{
  expect(commandArguments('cat')).toEqual(['/bin/sh','-c','cat']);
  const text='$(touch /workspace/unwanted); \"héllo\"\n';const command='cat; exit 7',args=commandArguments(command,text);
  expect(args.at(-1)).toBe(command);expect(Buffer.from(args.at(-2)!,'base64').toString('utf8')).toBe(text);expect(args[2]).not.toContain(text);expect(args[2]).not.toContain(command);expect(args[2]).toContain('umask "$mask"');expect(args[2]).toContain('trap');
});

it('sends terminal input once per receipt, restricts control to the starting session and validates resize/bounds',async()=>{
  const {commands,engine,generation}=await setup();engine.hold=true;
  const first=commands.start('test-room',generation,'/bin/sh -i',randomUUID(),actor,()=>{},'',true);
  await vi.waitFor(()=>expect(commands.status('test-room',actor.sessionHash).inputReady).toBe(true));
  expect(commands.status('test-room','other-session').inputReady).toBe(false);
  const key=randomUUID();const receipt=await commands.input('test-room',first.id,key,'héllo\r',actor);expect(receipt.totalBytes).toBe(7);
  await commands.input('test-room',first.id,key,'héllo\r',actor);expect(engine.liveInputs).toEqual(['héllo\r']);
  await expect(commands.input('test-room',first.id,key,'changed',actor)).rejects.toThrow('different data');
  await expect(commands.input('test-room',first.id,randomUUID(),'x',{...actor,sessionHash:'other'})).rejects.toThrow('starting session');
  await expect(commands.input('other-room',first.id,randomUUID(),'x',actor)).rejects.toThrow('not found');
  await expect(commands.input('test-room',first.id,randomUUID(),'é'.repeat(1025),actor)).rejects.toThrow('2048');
  await commands.resize('test-room',first.id,100,30,actor);expect(engine.sizes).toEqual([[100,30]]);
  await expect(commands.resize('test-room',first.id,0,10,actor)).rejects.toThrow('size');
  await expect(commands.resize('test-room',first.id,101,30,actor)).rejects.toThrow('rate limit');
  for(let i=0;i<Math.floor((TERMINAL_INPUT_BYTES-7)/2048);i++)await commands.input('test-room',first.id,randomUUID(),'x'.repeat(2048),actor);
  await expect(commands.input('test-room',first.id,randomUUID(),'x'.repeat(2048),actor)).rejects.toThrow('limit reached');
  expect(commands.result('test-room',first.id)).not.toHaveProperty('inputs');
  expect(commands.status('test-room').history[0]).not.toHaveProperty('inputs');
  commands.cancel('test-room',first.id);await finished(commands);
  await commands.input('test-room',first.id,key,'héllo\r',actor);expect(engine.liveInputs).toHaveLength(1+Math.floor((TERMINAL_INPUT_BYTES-7)/2048));
});
it('deduplicates in-flight terminal input and stops after uncertain delivery without replaying bytes',async()=>{
  const {commands,engine,generation}=await setup();engine.hold=true;
  const first=commands.start('test-room',generation,'cat',randomUUID(),actor,()=>{},'',true);await vi.waitFor(()=>expect(commands.status('test-room',actor.sessionHash).inputReady).toBe(true));
  let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve);engine.input=async(_exec,text)=>{engine.liveInputs.push(text);await gate;};
  const key=randomUUID(),a=commands.input('test-room',first.id,key,'once',actor),b=commands.input('test-room',first.id,key,'once',actor);
  release();await Promise.all([a,b]);expect(engine.liveInputs).toEqual(['once']);
  engine.input=async()=>{throw new Error('broken transport');};const failedId=randomUUID();await expect(commands.input('test-room',first.id,failedId,'uncertain',actor)).rejects.toThrow('could not be confirmed');
  await finished(commands);await expect(commands.input('test-room',first.id,failedId,'uncertain',actor)).rejects.toThrow('uncertain');
});
it('keeps an interactive terminal past one minute, then stops it after idle time',async()=>{
  vi.useFakeTimers();const {commands,engine,generation}=await setup();engine.hold=true;
  commands.start('test-room',generation,'cat',randomUUID(),actor,()=>{},'',true);await vi.waitFor(()=>expect(commands.status('test-room').command?.status).toBe('running'));
  await vi.advanceTimersByTimeAsync(61000);expect(commands.status('test-room').command?.status).toBe('running');
  await vi.advanceTimersByTimeAsync(TERMINAL_IDLE_TIMEOUT_MS-61000+1000);
  await vi.advanceTimersByTimeAsync(2000);
  expect((await finished(commands)).status).toBe('timed_out');vi.useRealTimers();
  expect(TERMINAL_TIMEOUT_MS).toBeGreaterThan(TERMINAL_IDLE_TIMEOUT_MS);
  const chunk=terminalChunk('x'.repeat(2047)+'🌍z');expect(chunk.data.length).toBe(2047);expect(chunk.rest).toBe('🌍z');expect(terminalChunk(chunk.rest).data).toBe('🌍z');
});
it('allows a package script past the finite-command deadline but bounds its lifetime', async () => {
  vi.useFakeTimers(); const { commands, engine, generation } = await setup(); engine.hold = true;
  commands.start('test-room', generation, 'npm run build', randomUUID(), actor, () => {}, '', false, false, true);
  await vi.waitFor(() => expect(commands.status('test-room').command?.status).toBe('running'));
  await vi.advanceTimersByTimeAsync(COMMAND_TIMEOUT_MS + 1000);
  expect(commands.status('test-room').command?.status).toBe('running');
  await vi.advanceTimersByTimeAsync(PACKAGE_SCRIPT_TIMEOUT_MS);
  expect((await finished(commands)).status).toBe('timed_out');
});
