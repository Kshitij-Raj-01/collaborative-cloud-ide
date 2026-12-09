import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { EnvironmentDocker } from '../../server/environment-docker';
import { EnvironmentManager } from '../../server/environments';
import { CommandManager } from '../../server/commands';
import { TERMINAL_OUTPUT_BYTES, TERMINAL_TIMEOUT_MS } from '../../src/workspace/command';
const root = resolve('work/command-docker'); mkdirSync(root, { recursive: true });
const fixtures: { directory: string; environments: EnvironmentManager; commands: CommandManager }[] = [];
const actor = { id: 'owner', email: 'test@example.test', sessionHash: 'test-session', legacyOwner: false };
async function setup(proxy = false, runtime: 'node' | 'python' = 'node', writable = false) {
  const directory = mkdtempSync(join(root, 'test-'));
  if (proxy) {
    const executable = process.platform === 'win32' ? 'docker.exe' : 'docker';
    const host = JSON.parse(execFileSync(executable, ['context', 'inspect', '--format', '{{json .Endpoints.docker.Host}}'], { encoding: 'utf8', windowsHide: true }));
    const config = join(directory, 'docker-test-config'); mkdirSync(config); writeFileSync(join(config, 'config.json'), JSON.stringify({ proxies: { default: { httpProxy: 'http://test-only:dummy@proxy.invalid:3128', httpsProxy: 'http://test-only:dummy@proxy.invalid:3128', allProxy: 'http://test-only:dummy@proxy.invalid:3128' } } }));
    vi.stubEnv('DOCKER_CONFIG', config); vi.stubEnv('DOCKER_HOST', host); vi.stubEnv('DOCKER_CONTEXT', '');
  }
  const environments = new EnvironmentManager(directory); const commands = new CommandManager(directory, environments); fixtures.push({ directory, environments, commands });
  environments.start('test-room', { entries: [{ id: 'main', name: runtime === 'python' ? 'main.py' : 'main.ts', parentId: null, kind: 'file', deleted: false }], contents: { main: runtime === 'python' ? 'print("from Python source 🌍")' : 'const value: string = "from source"; console.log(value);' } }, randomUUID(), actor, () => {}, runtime, writable);
  await vi.waitFor(() => expect(environments.status('test-room').environment?.status).toBe('ready'), { timeout: 25000 });
  await vi.waitFor(() => expect(commands.status('test-room').recovering).toBe(false));
  return { environments, commands, generation: environments.status('test-room').environment!.generation };
}
async function finished(commands: CommandManager) { await vi.waitFor(() => expect(['preparing', 'running', 'stopping']).not.toContain(commands.status('test-room').command?.status), { timeout: 25000 }); return commands.status('test-room').command!; }
afterEach(async () => {
  for (const item of fixtures.splice(0)) { await item.commands.shutdown(); await item.environments.shutdown(); const rel = relative(root, resolve(item.directory)); if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Unsafe command test cleanup'); rmSync(item.directory, { recursive: true, force: true }); }
  vi.unstubAllEnvs();
});
it('executes inside the real workspace with separated output, verified exits and persistent scratch', async () => {
  const { commands, environments, generation } = await setup();
  commands.start('test-room', generation, 'printf persistent > /tmp/coderoom-command; node main.ts; printf "stderr works" >&2; exit 7', randomUUID(), actor, () => {});
  const first = await finished(commands); expect(first.error).toBe(''); expect(first.exitCode).toBe(7); expect(first.status).toBe('failed'); expect(first.stdout).toContain('from source'); expect(first.stderr).toContain('stderr works'); expect(environments.status('test-room').environment?.status).toBe('ready');
  commands.start('test-room', generation, 'cat /tmp/coderoom-command; printf " नमस्ते 🌍"', randomUUID(), actor, () => {});
  const next = await finished(commands); expect(next.status).toBe('succeeded'); expect(next.stdout).toBe('persistent नमस्ते 🌍'); expect(next.exitCode).toBe(0);
}, 60000);
it('runs a saved npm script inside the prepared Node environment', async () => {
  const directory = mkdtempSync(join(root, 'script-'));
  const environments = new EnvironmentManager(directory), commands = new CommandManager(directory, environments);
  fixtures.push({ directory, environments, commands });
  const started = environments.start('test-room', { entries: [
    { id: 'project', name: 'project', parentId: null, kind: 'folder', deleted: false },
    { id: 'package', name: 'package.json', parentId: 'project', kind: 'file', deleted: false },
    { id: 'entry', name: 'main.js', parentId: 'project', kind: 'file', deleted: false },
  ], contents: { package: JSON.stringify({ name: 'project', version: '1.0.0', scripts: { test: 'node main.js' } }), entry: 'setTimeout(() => console.log("package script works"), 21000)' } }, randomUUID(), actor, () => {});
  await vi.waitFor(() => expect(environments.status('test-room').environment?.status).toBe('ready'), { timeout: 25000 });
  await vi.waitFor(() => expect(commands.status('test-room').recovering).toBe(false));
  commands.start('test-room', started.generation, "cd '/workspace/project' && npm run test", randomUUID(), actor, () => {}, '', false, false, true);
  const result = await vi.waitFor(() => { const value = commands.status('test-room').command!; expect(['preparing', 'running', 'stopping']).not.toContain(value.status); return value; }, { timeout: 40000 });
  expect(result.status).toBe('succeeded'); expect(result.stdout).toContain('package script works');
}, 60000);
it('cancelling a foreground command removes its environment before reporting cancellation', async () => {
  const { commands, environments, generation } = await setup();
  const run = commands.start('test-room', generation, 'printf started; sleep 30', randomUUID(), actor, () => {});
  await vi.waitFor(() => expect(commands.status('test-room').command?.stdout).toContain('started'), { timeout: 10000 });
  commands.cancel('test-room', run.id); expect((await finished(commands)).status).toBe('cancelled'); expect(environments.generationStopped('test-room', generation)).toBe(true);
}, 60000);

it('does not expose Docker client proxy defaults through exec or the idle process environment', async () => {
  const { commands, generation } = await setup(true);
  commands.start('test-room', generation, `node -e 'const fs=require("node:fs"); console.log(JSON.stringify({proxy:process.env.HTTP_PROXY, inherited:fs.readFileSync("/proc/1/environ","utf8").includes("proxy.invalid")}));'`, randomUUID(), actor, () => {});
  const result = await finished(commands); expect(result.status).toBe('succeeded'); expect(JSON.parse(result.stdout)).toEqual({ proxy: '', inherited: false });
}, 60000);

it('enforces actual foreground time and output budgets by terminating the generation', async () => {
  const { commands, environments, generation } = await setup();
  commands.start('test-room', generation, 'sleep 30', randomUUID(), actor, () => {}); expect((await finished(commands)).status).toBe('timed_out'); expect(environments.generationStopped('test-room', generation)).toBe(true);
  const next = environments.start('test-room', { entries: [], contents: {} }, randomUUID(), actor, () => {}); await vi.waitFor(() => expect(environments.status('test-room').environment?.status).toBe('ready'), { timeout: 25000 });
  commands.start('test-room', next.generation, `node -e 'while(true) process.stdout.write("x".repeat(4096))'`, randomUUID(), actor, () => {}); const result = await finished(commands);
  expect(result.status).toBe('output_limit'); expect(Buffer.byteLength(result.stdout)).toBe(65536); expect(result.error).toBe(''); expect(environments.generationStopped('test-room', next.generation)).toBe(true);
}, 60000);

it.each([false,true])('reconciles a killed command controller (interactive=%s) without re-executing interrupted input', async interactive => {
  const directory = mkdtempSync(join(root, 'crash-')); let child: ChildProcess | undefined; let recovered = false;
  try {
    child = spawn(process.execPath, ['--import', 'tsx', 'tests/docker/command-recovery-child.ts', directory, interactive ? 'terminal' : 'finite'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); let output = '', error = '';
    child.stdout?.on('data', bytes => { output += bytes; }); child.stderr?.on('data', bytes => { error += bytes; });
    await vi.waitFor(() => { if (child?.exitCode !== null) throw new Error(error); expect(output).toContain('"id"'); }, { timeout: 25000 }); const previous = JSON.parse(output.trim().split('\n')[0]);
    const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
    const environments = new EnvironmentManager(directory); const commands = new CommandManager(directory, environments); fixtures.push({ directory, environments, commands }); recovered = true;
    await vi.waitFor(() => expect(commands.status('recovery-room').recovering).toBe(false), { timeout: 20000 }); expect(commands.status('recovery-room').command?.status).toBe('interrupted');
    expect(commands.start('recovery-room', previous.generation, 'do not rerun', previous.requestId, actor, () => {}).id).toBe(previous.id);
    expect(await new EnvironmentDocker().inspect(`coderoom-env-${previous.generation}`, environments.instance)).toBeNull();
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) { const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited; }
    if (!recovered) { const environments = new EnvironmentManager(directory); const commands = new CommandManager(directory, environments); fixtures.push({ directory, environments, commands }); }
  }
}, 60000);

it('executes bounded Python workspace commands with persistent scratch and cancellation', async () => {
  const { commands, environments, generation } = await setup(false, 'python');
  commands.start('test-room', generation, 'python -E -s -B -u main.py; printf saved > /tmp/python-scratch; printf python-stderr >&2', randomUUID(), actor, () => {});
  const first = await finished(commands); expect(first.status).toBe('succeeded'); expect(first.stdout).toContain('from Python source 🌍'); expect(first.stderr).toBe('python-stderr');
  commands.start('test-room', generation, 'cat /tmp/python-scratch; python -c "raise ValueError(42)"', randomUUID(), actor, () => {});
  const failed = await finished(commands); expect(failed.exitCode).toBe(1); expect(failed.stdout).toBe('saved'); expect(failed.stderr).toContain('ValueError: 42');
  const active = commands.start('test-room', generation, 'python -u -c "import time; print(123); time.sleep(30)"', randomUUID(), actor, () => {});
  await vi.waitFor(() => expect(commands.status('test-room').command?.stdout).toContain('123'), { timeout: 10000 });
  commands.cancel('test-room', active.id); expect((await finished(commands)).status).toBe('cancelled');
  expect(environments.status('test-room').environment?.status).toBe('stopped');
}, 60000);

it('prioritizes cancellation over capture for active writable commands', async () => {
  const { commands, environments, generation } = await setup(false,'node',true);
  const job = commands.start('test-room',generation,'printf started; sleep 30',randomUUID(),actor,()=>{});
  await vi.waitFor(()=>expect(commands.status('test-room').command?.stdout).toContain('started'),{timeout:10000});
  commands.cancel('test-room',job.id); expect((await finished(commands)).status).toBe('cancelled');
  expect(environments.status('test-room').environment?.captureError).toContain('skipped file capture');
  expect(environments.generationStopped('test-room',generation)).toBe(true);
},30000);

it.each(['node','python'] as const)('delivers finite Unicode input to %s commands with EOF, literal bytes and private temporary cleanup',async runtime=>{
  const {commands,environments,generation}=await setup(false,runtime);
  const launch=(command:string,stdin:string)=>commands.start('test-room',generation,command,randomUUID(),actor,()=>{},stdin);
  const program=runtime==='python' ? `python -I -B -u -c 'import sys; print(input()+"|"+input()); print(repr(sys.stdin.read()))'` : `node -e 'console.log(JSON.stringify(require("node:fs").readFileSync(0,"utf8")))'`;
  launch(program,'héllo\r\nworld');let result=await finished(commands);expect(result.status).toBe('succeeded');expect(result.stdout).toBe(runtime==='python'?"héllo|world\n''\n":JSON.stringify('héllo\nworld')+'\n');
  const literal='$(touch /tmp/coderoom-injected); \"quoted\"\n';launch('cat; printf problem >&2; exit 7',literal);result=await finished(commands);expect(result.exitCode).toBe(7);expect(result.stdout).toBe(literal);expect(result.stderr).toBe('problem');
  launch('test ! -e /tmp/coderoom-injected && test -z "$(find /tmp -maxdepth 1 -name \"coderoom-input.*\" -print)" && printf clean','');expect((await finished(commands)).stdout).toBe('clean');
  launch('exit 0','x'.repeat(2048));expect((await finished(commands)).status).toBe('succeeded');
  launch(runtime==='python'?`python -I -c 'import sys; print(repr(sys.stdin.read()))'`:`node -e 'console.log(JSON.stringify(require("node:fs").readFileSync(0,"utf8")))'`,'');expect((await finished(commands)).status).toBe('succeeded');
  launch('read value; printf "%s" "$value"','shell input\n');expect((await finished(commands)).stdout).toBe('shell input');
  launch('umask','');const mask=(await finished(commands)).stdout;launch('umask','data');expect((await finished(commands)).stdout).toBe(mask);
  launch(runtime==='python'?`python -I -c 'import os; print(oct(os.fstat(0).st_mode & 511))'`:`node -e 'console.log((require("node:fs").fstatSync(0).mode & 511).toString(8))'`,'private');expect((await finished(commands)).stdout.trim()).toBe(runtime==='python'?'0o600':'600');
  expect(environments.status('test-room').environment?.status).toBe('ready');
},60000);

it('retains foreground, output and cancellation limits for commands with supplied input',async()=>{
  const {commands,environments,generation}=await setup();
  const first=commands.start('test-room',generation,'cat >/dev/null; printf started; sleep 30',randomUUID(),actor,()=>{},'input');
  await vi.waitFor(()=>expect(commands.status('test-room').command?.stdout).toContain('started'),{timeout:10000});commands.cancel('test-room',first.id);expect((await finished(commands)).status).toBe('cancelled');
  const next=()=>environments.start('test-room',{entries:[],contents:{}},randomUUID(),actor,()=>{});
  let environment=next();await vi.waitFor(()=>expect(environments.status('test-room').environment?.status).toBe('ready'),{timeout:25000});
  commands.start('test-room',environment.generation,'cat >/dev/null; sleep 30',randomUUID(),actor,()=>{},'input');expect((await finished(commands)).status).toBe('timed_out');
  environment=next();await vi.waitFor(()=>expect(environments.status('test-room').environment?.status).toBe('ready'),{timeout:25000});
  commands.start('test-room',environment.generation,`cat >/dev/null; node -e 'while(true)process.stdout.write("x".repeat(4096))'`,randomUUID(),actor,()=>{},'input');
  const result=await finished(commands);expect(result.status).toBe('output_limit');expect(Buffer.byteLength(result.stdout)).toBe(65536);expect(environments.generationStopped('test-room',environment.generation)).toBe(true);
},90000);

it.each(['node','python'] as const)('supports live %s PTY input, resize, EOF and verified exit',async runtime=>{
  const {commands,environments,generation}=await setup(false,runtime);
  const program=runtime==='python'?`python -I -u -c 'import sys; print("READY",flush=True); print("NAME:"+input()); print("TAIL:"+sys.stdin.read())'`:`node -e 'console.log("READY"); let text=""; process.stdin.on("data",x=>text+=x); process.stdin.on("end",()=>console.log("DONE:"+text))'`;
  const job=commands.start('test-room',generation,program,randomUUID(),actor,()=>{},'',true);
  await vi.waitFor(()=>expect(commands.status('test-room',actor.sessionHash).inputReady).toBe(true),{timeout:10000});
  await vi.waitFor(()=>expect(commands.status('test-room').command?.stdout).toContain('READY'),{timeout:10000});
  await commands.resize('test-room',job.id,100,30,actor);expect(commands.result('test-room',job.id)).toMatchObject({columns:100,rows:30});
  const message=randomUUID();await commands.input('test-room',job.id,message,'héllo 🌍\r',actor);await commands.input('test-room',job.id,message,'héllo 🌍\r',actor);
  await vi.waitFor(()=>expect(commands.status('test-room').command?.stdout).toContain(runtime==='python'?'NAME:héllo 🌍':'héllo 🌍'),{timeout:10000});
  await commands.input('test-room',job.id,randomUUID(),'\x04',actor);
  const result=await finished(commands);expect(result.status).toBe('succeeded');expect(result.exitCode).toBe(0);expect(result.stdout).toContain(runtime==='python'?'TAIL:':'DONE:héllo 🌍');expect(result.stderr).toBe('');expect(result.interactive).toBe(true);expect(environments.status('test-room').environment?.status).toBe('ready');
},30000);
it('delivers Ctrl+C without killing the environment and stops the generation on terminal output overflow',async()=>{
  const {commands,environments,generation}=await setup();const job=commands.start('test-room',generation,`node -e 'console.log("READY");setInterval(()=>{},1000)'`,randomUUID(),actor,()=>{},'',true);
  await vi.waitFor(()=>expect(commands.status('test-room').command?.stdout).toContain('READY'),{timeout:10000});await commands.input('test-room',job.id,randomUUID(),'\x03',actor);
  const result=await finished(commands);expect(result.status).toBe('failed');expect(result.exitCode).not.toBe(0);expect(environments.status('test-room').environment?.status).toBe('ready');
  commands.start('test-room',generation,`node -e 'while(true)process.stdout.write("x".repeat(4096))'`,randomUUID(),actor,()=>{},'',true);
  const flood=await finished(commands);expect(flood.status).toBe('output_limit');expect(Buffer.byteLength(flood.stdout)).toBeLessThanOrEqual(TERMINAL_OUTPUT_BYTES);expect(environments.generationStopped('test-room',generation)).toBe(true);
},30000);

it('enforces the terminal deadline and closes its owned generation',async()=>{
  const timeoutSpy=vi.spyOn(globalThis,'setTimeout');
  try {
    const {commands,environments,generation}=await setup();commands.start('test-room',generation,'cat',randomUUID(),actor,()=>{},'',true);
    await vi.waitFor(()=>expect(commands.status('test-room',actor.sessionHash).inputReady).toBe(true),{timeout:10000});
    const deadline=timeoutSpy.mock.calls.find(([,delay])=>delay===TERMINAL_TIMEOUT_MS);
    expect(deadline).toBeDefined();
    if (typeof deadline?.[0] !== 'function') throw new Error('Terminal deadline callback was not registered.');
    deadline[0]();
    await vi.waitFor(()=>expect(commands.status('test-room').command?.status).toBe('timed_out'),{timeout:15000});
    expect(environments.generationStopped('test-room',generation)).toBe(true);
  } finally {timeoutSpy.mockRestore();}
},30000);
