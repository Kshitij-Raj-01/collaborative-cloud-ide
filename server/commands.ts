import { mkdirSync, lstatSync, realpathSync, readdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { join, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { runInput } from '../src/workspace/run';
import { CommandDocker, type CommandEngine, type DockerExec } from './command-docker';
import { EnvironmentManager } from './environments';
import { AccessError, type Identity } from './identity';
import { COMMAND_TIMEOUT_MS, COMMAND_OUTPUT_BYTES, commandActive, type CommandStatus, type CommandView, type CommandSummary } from '../src/workspace/command';

type Record = CommandView & { stdin?: string; requestId: string; requestedBy: string; sequence: number; stopId: string; cleanupPending: boolean; exec?: DockerExec };
type Job = { record: Record; actor?: Identity; authorize?: () => void; task?: Promise<void>; reason?: CommandStatus; stopTask?: Promise<void> };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const statuses = ['preparing', 'running', 'stopping', 'succeeded', 'failed', 'cancelled', 'timed_out', 'output_limit', 'interrupted'];
export class CommandManager {
  readonly root: string;
  private readonly jobs = new Map<string, Job>();
  private recovering = true; private closing = false; private recoveryError = '';
  private readonly recovery: Promise<void>; private readonly timer: ReturnType<typeof setInterval>;
  constructor(dataDirectory: string, private readonly environments: EnvironmentManager, private readonly engine: CommandEngine = new CommandDocker()) {
    this.root = join(realpathSync(dataDirectory), '_commands');
    try { mkdirSync(this.root, { mode: 0o700 }); } catch (error) { if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')) throw error; }
    if (lstatSync(this.root).isSymbolicLink() || !lstatSync(this.root).isDirectory()) throw new Error('Invalid command data directory.');
    for (const file of readdirSync(this.root).filter(value => /^[a-f0-9-]{36}\.json$/.test(value))) {
      const id = file.slice(0, -5); const path = this.path(id); if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isFile()) throw new Error('Invalid command record path.');
      const record: Record = JSON.parse(readFileSync(path, 'utf8'));
      if (record.id !== id || typeof record.requestId !== 'string' || typeof record.stopId !== 'string' || typeof record.generation !== 'string' || typeof record.room !== 'string' || typeof record.sourceHash !== 'string' || typeof record.createdAt !== 'string' || (record.finishedAt !== null && typeof record.finishedAt !== 'string') || typeof record.cleanupPending !== 'boolean' || !uuid.test(record.requestId) || !uuid.test(record.stopId) || !uuid.test(record.generation) || !/^[a-z0-9][a-z0-9-]{2,47}$/.test(record.room) || !statuses.includes(record.status) || typeof record.command !== 'string' || !record.command.trim() || record.command.includes('\0') || Buffer.byteLength(record.command) > 2048 || !Number.isSafeInteger(record.sequence) || record.sequence < 1 || typeof record.requestedBy !== 'string' || typeof record.stdout !== 'string' || typeof record.stderr !== 'string' || record.stdout.length + record.stderr.length > COMMAND_OUTPUT_BYTES || typeof record.error !== 'string' || !/^[a-f0-9]{64}$/.test(record.sourceHash) || !Number.isFinite(Date.parse(record.createdAt)) || (record.finishedAt !== null && !Number.isFinite(Date.parse(record.finishedAt))) || (record.exitCode !== null && (!Number.isInteger(record.exitCode) || record.exitCode < 0 || record.exitCode > 255)) || (record.exec && (typeof record.exec.id !== 'string' || typeof record.exec.containerId !== 'string' || !/^[a-f0-9]{64}$/.test(record.exec.id) || !/^[a-f0-9]{64}$/.test(record.exec.containerId)))) throw new Error('Invalid stored command.');
      record.stdin = runInput(record.stdin);
      this.jobs.set(id, { record });
    }
    this.recovery = this.recover();
    this.timer = setInterval(() => {
      if (this.recovering || this.closing) return;
      for (const job of this.jobs.values()) if (commandActive(job.record.status) && !job.reason) try { job.authorize?.(); this.environments.execution(job.record.room, job.record.generation); } catch { this.stop(job, 'cancelled'); }
    }, 1000); this.timer.unref();
  }
  private path(id: string) { if (!uuid.test(id)) throw new Error('Invalid command ID.'); return join(this.root, `${id}.json`); }
  private persist(job: Job) { const path = this.path(job.record.id); writeFileSync(`${path}.tmp`, JSON.stringify(job.record), { encoding: 'utf8', flush: true, mode: 0o600 }); renameSync(`${path}.tmp`, path); }
  private saveSafely(job: Job) { try { this.persist(job); } catch (error) { console.error('Command status persistence failed', error); this.recoveryError = 'Command status could not be saved. Check disk storage and restart the server.'; } }
  private view(job: Job): CommandView { const { id, room, generation, sourceHash, command, status, createdAt, finishedAt, exitCode, stdout, stderr, error } = job.record; return { id, room, generation, sourceHash, command, status, createdAt, finishedAt, exitCode, stdout, stderr, error, writable: !!job.record.writable }; }
  status(room: string) {
    const ordered = [...this.jobs.values()].filter(job => job.record.room === room).sort((a, b) => b.record.sequence - a.record.sequence);
    const history: CommandSummary[] = ordered.map(job => {
      const { stdout: _stdout, stderr: _stderr, error: _error, ...summary } = this.view(job);
      return summary;
    });
    return { command: ordered[0] ? this.view(ordered[0]) : null, history, recovering: this.recovering, recoveryError: this.recoveryError };
  }
  result(room: string, id: string): CommandView {
    const job = this.jobs.get(id);
    // A known command ID must never reveal another room's output.
    if (!job || job.record.room !== room) throw new AccessError('Command not found.', 404);
    return this.view(job);
  }
  start(room: string, generation: unknown, text: unknown, requestId: unknown, actor: Identity, authorize: () => void, input: unknown = '') {
    authorize();
    if (typeof generation !== 'string' || !uuid.test(generation) || typeof requestId !== 'string' || !uuid.test(requestId) || typeof text !== 'string' || !text.trim() || text.includes('\0') || Buffer.byteLength(text) > 2048) throw new AccessError('Provide a command up to 2048 UTF-8 bytes and valid generation/request IDs.', 400);
    const prior = [...this.jobs.values()].find(job => job.record.room === room && job.record.requestId === requestId); if (prior) return this.view(prior);
    if (this.closing || this.recovering || this.recoveryError) throw new AccessError(this.recoveryError || 'Commands are recovering. Retry shortly.', 503);
    if ([...this.jobs.values()].some(job => job.record.room === room && commandActive(job.record.status))) throw new AccessError('A command is already active in this workspace.', 409);
    if ([...this.jobs.values()].filter(job => commandActive(job.record.status)).length >= 2) throw new AccessError('Two commands are already active. Wait or stop one.', 429);
    if (this.jobs.size >= 64) throw new AccessError('Command history limit reached (64). Clear completed history before running more.', 429);
    let stdin: string;
    try { stdin = runInput(input); } catch(error) { throw new AccessError((error as Error).message,400); }
    const target = this.environments.execution(room, generation);
    const sequence = Math.max(0, ...[...this.jobs.values()].filter(job => job.record.room === room).map(job => job.record.sequence)) + 1;
    const record: Record = { id: randomUUID(), room, generation, sourceHash: target.sourceHash, writable: !!target.writable, command: text, stdin, status: 'preparing', createdAt: new Date().toISOString(), finishedAt: null, exitCode: null, stdout: '', stderr: '', error: '', requestId, requestedBy: actor.id, stopId: randomUUID(), sequence, cleanupPending: false };
    const job: Job = { record, actor, authorize }; this.persist(job); this.jobs.set(record.id, job); job.task = this.execute(job); return this.view(job);
  }
  private stop(job: Job, reason: CommandStatus) {
    if (!commandActive(job.record.status) || job.reason) return;
    job.reason = reason; job.record.status = 'stopping'; this.saveSafely(job);
    job.stopTask = this.stopEnvironment(job).catch(error => { console.error('Command environment stop failed', error); });
  }
  private async stopEnvironment(job: Job) {
    const record = job.record;
    if (this.environments.generationStopped(record.room, record.generation)) return;
    this.environments.stop(record.room, record.generation, record.stopId, record.requestedBy);
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (this.environments.generationStopped(record.room, record.generation)) return;
      if (this.environments.status(record.room).recoveryError) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Environment termination could not be confirmed.');
  }
  cancel(room: string, id: unknown) { const job = typeof id === 'string' ? this.jobs.get(id) : undefined; if (!job || job.record.room !== room) throw new AccessError('Command not found.', 404); this.stop(job, 'cancelled'); return this.view(job); }
  clear(room: string) {
    const selected = [...this.jobs.values()].filter(job => job.record.room === room);
    if (selected.some(job => commandActive(job.record.status) || job.record.cleanupPending)) throw new AccessError('Wait for command cleanup before clearing history.', 409);
    for (const job of selected) { const path = this.path(job.record.id); const rel = relative(this.root, realpathSync(path)); if (!rel || rel.startsWith('..') || isAbsolute(rel) || lstatSync(path).isSymbolicLink()) throw new Error('Unsafe command history cleanup.'); unlinkSync(path); this.jobs.delete(job.record.id); }
  }
  revoke(filter: { room?: string; userId?: string; sessionHash?: string }) {
    for (const job of this.jobs.values()) if ((!filter.room || filter.room === job.record.room) && (!filter.userId || filter.userId === job.record.requestedBy) && (!filter.sessionHash || filter.sessionHash === job.actor?.sessionHash)) this.stop(job, 'cancelled');
  }
  private async execute(job: Job) {
    const record = job.record; const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') }; let remaining = COMMAND_OUTPUT_BYTES;
    let timer: ReturnType<typeof setTimeout> | undefined; let uncertain = false; let terminal: CommandStatus = 'failed';
    try {
      job.authorize!(); this.environments.bindCommandSession(record.room, record.generation, job.actor!, job.authorize!);
      record.exec = await this.engine.create(this.environments.execution(record.room, record.generation), record.command, record.stdin ?? ''); this.persist(job);
      job.authorize!(); if (job.reason) return;
      record.status = 'running'; record.cleanupPending = true; this.persist(job); uncertain = true;
      timer = setTimeout(() => this.stop(job, 'timed_out'), COMMAND_TIMEOUT_MS);
      await this.engine.start(record.exec, (stream, bytes) => {
        if (job.reason) return; const accepted = bytes.subarray(0, remaining); remaining -= accepted.length; record[stream] += decoders[stream].write(accepted);
        if (accepted.length < bytes.length || !remaining) this.stop(job, 'output_limit');
      });
      if (job.reason) return;
      const result = await this.engine.inspect(record.exec);
      if (result.running || result.exitCode === null) throw new Error('Command exit could not be verified.');
      record.exitCode = result.exitCode; terminal = result.exitCode === 0 ? 'succeeded' : 'failed'; uncertain = false; record.cleanupPending = false;
    } catch (error) { if (!job.reason) { console.error('Workspace command failed', error); record.error = error instanceof Error && (error instanceof AccessError || error.message.startsWith('Workspace commands require') || error.message.startsWith('Restart the environment')) ? error.message : 'Command execution failed. Check the runtime and local server log.'; } }
    finally {
      if (timer) clearTimeout(timer); record.stdout += decoders.stdout.end(); record.stderr += decoders.stderr.end();
      if (job.stopTask) await job.stopTask;
      if (uncertain || job.reason) try { await this.stopEnvironment(job); record.cleanupPending = false; } catch (error) { console.error('Command cleanup failed', error); record.error = 'Command termination could not be confirmed. Check Docker and restart the server.'; this.recoveryError = record.error; terminal = 'failed'; job.reason = undefined; }
      if (!uncertain && !job.reason) record.cleanupPending = false;
      record.status = job.reason ?? terminal; record.finishedAt = new Date().toISOString(); this.saveSafely(job);
      this.environments.releaseCommand(record.room, record.generation);
    }
  }
  private async recover() {
    await this.environments.whenRecovered();
    for (const job of this.jobs.values()) if (commandActive(job.record.status) || job.record.cleanupPending) { const gone = this.environments.generationStopped(job.record.room, job.record.generation); job.record.cleanupPending = !gone; job.record.status = gone ? 'interrupted' : 'failed'; job.record.error = gone ? 'The server restarted during this command. Run a new command when ready.' : 'Command recovery could not confirm environment cleanup. Check Docker and restart the server.'; job.record.finishedAt = new Date().toISOString(); if (!gone) this.recoveryError = job.record.error; this.saveSafely(job); }
    this.recovering = false;
  }
  async shutdown() { this.closing = true; clearInterval(this.timer); await this.recovery; for (const job of this.jobs.values()) this.stop(job, 'cancelled'); await Promise.allSettled([...this.jobs.values()].map(job => job.task)); }
}
