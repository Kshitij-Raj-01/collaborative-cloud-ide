import { mkdirSync, lstatSync, realpathSync, readdirSync, readFileSync, writeFileSync, renameSync, existsSync, rmSync } from 'node:fs';
import { join, relative, isAbsolute } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { EnvironmentDocker, type EnvironmentEngine } from './environment-docker';
import { workspaceSources, type SourceEntry } from '../src/workspace/source';
import type { WorkspaceSnapshot } from '../src/workspace/snapshot';
import { ENVIRONMENT_LEASE_MS, environmentActive, environmentRuntime, type EnvironmentView } from '../src/workspace/environment';
import { AccessError, type Identity } from './identity';
import type { CommandTarget } from './command-docker';

type Operation = { id: string; action: 'start' | 'stop'; generation: string; actorId: string; at: string };
type Record = EnvironmentView & { requestedBy: string; imageId?: string; cleanupPending: boolean; operations: Operation[] };
type Job = { record: Record; authorize?: () => void; sessionHash?: string; task?: Promise<void>; reason?: string; outcome?: 'failed' | 'stopped'; uncertainCreate?: boolean; commandSessions?: Map<string, { userId: string; authorize: () => void }> };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const roomPattern = /^[a-z0-9][a-z0-9-]{2,47}$/;
const timestamp = () => new Date().toISOString();
const name = (job: Job) => `coderoom-env-${job.record.generation}`;

export class EnvironmentManager {
  readonly root: string;
  readonly instance: string;
  private readonly jobs = new Map<string, Job>();
  private recovering = true;
  private closing = false;
  private recoveryError = '';
  private readonly recovery: Promise<void>;
  private polling?: Promise<void>;
  private readonly timer: ReturnType<typeof setInterval>;
  constructor(dataDirectory: string, private readonly engine: EnvironmentEngine = new EnvironmentDocker()) {
    this.root = join(realpathSync(dataDirectory), '_environments'); this.ensureDirectory(this.root);
    if (this.root.includes(',')) throw new Error('Invalid environment data directory.');
    this.instance = createHash('sha256').update(realpathSync(this.root)).digest('hex').slice(0, 24);
    for (const room of readdirSync(this.root).filter(value => roomPattern.test(value))) {
      const directory = this.directory(room); const path = join(directory, 'environment.json');
      if (!existsSync(path)) continue;
      const record: Record = JSON.parse(readFileSync(path, 'utf8'));
      if (record.room !== room || (typeof record.generation !== 'string' || !uuid.test(record.generation)) || !['starting', 'ready', 'stopping', 'stopped', 'failed'].includes(record.status) || typeof record.cleanupPending !== 'boolean' || !Array.isArray(record.operations) || record.operations.length > 64 || typeof record.requestedBy !== 'string' || typeof record.error !== 'string' || !/^[a-f0-9]{64}$/.test(record.sourceHash) || !Number.isInteger(record.fileCount) || record.fileCount < 0 || record.fileCount > 64 || ![record.createdAt, record.updatedAt, record.expiresAt].every(value => typeof value === 'string' && Number.isFinite(Date.parse(value)))) throw new Error('Invalid stored environment record.');
      if (record.operations.some(op => !op || typeof op.id !== 'string' || !uuid.test(op.id) || typeof op.generation !== 'string' || !uuid.test(op.generation) || !['start', 'stop'].includes(op.action) || typeof op.actorId !== 'string' || typeof op.at !== 'string' || !Number.isFinite(Date.parse(op.at)))) throw new Error('Invalid stored environment operations.');
      record.runtime = environmentRuntime(record.runtime);
      this.jobs.set(room, { record });
    }
    this.recovery = this.recover();
    this.timer = setInterval(() => void this.reconcile().catch(error => console.error('Environment polling failed', error)), 2000); this.timer.unref();
  }
  private ensureDirectory(path: string, mode = 0o700) {
    if (!existsSync(path)) mkdirSync(path, { mode });
    if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory()) throw new Error('Invalid environment directory.');
  }
  private directory(room: string) {
    if (!roomPattern.test(room)) throw new AccessError('Invalid room.', 400);
    const path = join(this.root, room); if (existsSync(path) && (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory())) throw new Error('Invalid environment room directory.');
    return path;
  }
  private persist(job: Job) {
    job.record.updatedAt = timestamp(); const target = join(this.directory(job.record.room), 'environment.json');
    writeFileSync(`${target}.tmp`, JSON.stringify(job.record), { encoding: 'utf8', flush: true, mode: 0o600 }); renameSync(`${target}.tmp`, target);
  }
  private saveSafely(job: Job) {
    try { this.persist(job); } catch (error) { console.error('Environment status write failed', error); this.recoveryError = 'Environment status could not be saved. Check disk storage and restart the server.'; }
  }
  private view(job: Job): EnvironmentView {
    const { room, generation, status, createdAt, updatedAt, expiresAt, sourceHash, fileCount, error } = job.record;
    return { room, generation, status, createdAt, updatedAt, expiresAt, sourceHash, fileCount, error, runtime: job.record.runtime ?? 'node' };
  }
  status(room: string) { const job = this.jobs.get(room); return { environment: job ? this.view(job) : null, recovering: this.recovering, recoveryError: this.recoveryError }; }
  whenRecovered() { return this.recovery; }
  execution(room: string, generation: string): CommandTarget {
    const job = this.jobs.get(room);
    if (this.closing || this.recovering || this.recoveryError) throw new AccessError(this.recoveryError || 'Runtime is unavailable.', 503);
    if (!job || job.record.generation !== generation || job.record.status !== 'ready') throw new AccessError('Start the current environment and wait for ready before running commands.', 409);
    return { name: name(job), instance: this.instance, generation, sourceHash: job.record.sourceHash };
  }
  bindCommandSession(room: string, generation: string, actor: Identity, authorize: () => void) {
    authorize(); this.execution(room, generation); const job = this.jobs.get(room)!;
    job.commandSessions ??= new Map();
    if (!job.commandSessions.has(actor.sessionHash) && job.commandSessions.size >= 16) throw new AccessError('Environment command-session limit reached. Restart the environment.', 429);
    job.commandSessions.set(actor.sessionHash, { userId: actor.id, authorize });
  }
  generationStopped(room: string, generation: string) {
    const job = this.jobs.get(room);
    return !!job && (job.record.generation !== generation || (!job.record.cleanupPending && !environmentActive(job.record.status)));
  }
  private remember(job: Job, id: string, action: 'start' | 'stop', actorId: string) {
    job.record.operations.push({ id, action, generation: job.record.generation, actorId, at: timestamp() }); job.record.operations = job.record.operations.slice(-64);
  }
  private validateRequest(id: unknown): asserts id is string { if (typeof id !== 'string' || !uuid.test(id)) throw new AccessError('Invalid environment request ID.', 400); }
  start(room: string, snapshot: WorkspaceSnapshot, requestId: unknown, actor: Identity, authorize: () => void, input: unknown = 'node') {
    authorize(); this.validateRequest(requestId); this.directory(room);
    if (this.closing || this.recovering || this.recoveryError) throw new AccessError(this.recoveryError || 'Environment service is recovering. Retry shortly.', 503);
    const prior = this.jobs.get(room);
    const repeated = prior?.record.operations.find(op => op.id === requestId);
    if (repeated) { if (repeated.action !== 'start') throw new AccessError('Request ID already used for another action.', 409); return this.view(prior!); }
    let runtime;
    try { runtime = environmentRuntime(input); } catch (error) { throw new AccessError((error as Error).message, 400); }
    if (prior && environmentActive(prior.record.status) && (prior.record.runtime ?? 'node') !== runtime) throw new AccessError('Stop the current environment before changing runtime.', 409);
    if (prior?.record.status === 'stopping') throw new AccessError('Wait for the environment to stop before starting again.', 409);
    if (prior && environmentActive(prior.record.status)) {
      const operations = [...prior.record.operations]; this.remember(prior, requestId, 'start', actor.id);
      try { this.persist(prior); } catch (error) {
        prior.record.operations = operations; console.error('Environment request persistence failed', error);
        this.recoveryError = 'Environment status could not be saved. Check disk storage and restart the server.';
        throw new AccessError(this.recoveryError, 503);
      }
      return this.view(prior);
    }
    if ([...this.jobs.values()].filter(job => environmentActive(job.record.status) || job.record.cleanupPending).length >= 2) throw new AccessError('Two environments are already active. Stop one before starting another.', 429);
    if (!prior && this.jobs.size >= 32) throw new AccessError('Local environment limit reached (32).', 429);
    let sources: SourceEntry[];
    try { sources = workspaceSources(snapshot); } catch (error) { throw new AccessError(error instanceof Error ? error.message : 'Invalid workspace source.', 400); }
    const hash = createHash('sha256');
    for (const source of [...sources].sort((a, b) => a.path.localeCompare(b.path))) hash.update(JSON.stringify([source.path, source.kind, createHash('sha256').update(source.data).digest('hex')]));
    const createdAt = timestamp();
    const record: Record = { room, runtime, generation: randomUUID(), status: 'starting', createdAt, updatedAt: createdAt, expiresAt: new Date(Date.now() + ENVIRONMENT_LEASE_MS).toISOString(), sourceHash: hash.digest('hex'), fileCount: sources.filter(item => item.kind === 'file').length, error: '', requestedBy: actor.id, cleanupPending: false, operations: [...(prior?.record.operations ?? [])] };
    const job: Job = { record, authorize, sessionHash: actor.sessionHash }; this.remember(job, requestId, 'start', actor.id);
    this.ensureDirectory(this.directory(room)); this.persist(job); this.jobs.set(room, job);
    this.launch(job, () => this.boot(job, sources)); return this.view(job);
  }
  stop(room: string, generation: unknown, requestId: unknown, actorId: string) {
    this.validateRequest(requestId);
    if (this.recovering) throw new AccessError('Environment service is recovering. Retry shortly.', 503);
    const job = this.jobs.get(room); if (!job) throw new AccessError('Environment not found.', 404);
    const prior = job.record.operations.find(op => op.id === requestId);
    if (prior) { if (prior.action !== 'stop') throw new AccessError('Request ID already used for another action.', 409); return this.view(job); }
    if (typeof generation !== 'string' || generation !== job.record.generation) throw new AccessError('Environment changed. Refresh before stopping it.', 409);
    this.remember(job, requestId, 'stop', actorId); this.saveSafely(job); this.requestStop(job, 'Environment stopped by owner.'); return this.view(job);
  }
  private launch(job: Job, action: () => Promise<void>) {
    const task = action(); job.task = task;
    void task.finally(() => { if (job.task === task) job.task = undefined; }).catch(error => console.error('Environment operation failed', error));
  }
  private requestStop(job: Job, reason: string, failed = false) {
    if (!environmentActive(job.record.status) && !job.record.cleanupPending) return;
    job.reason ??= reason; job.outcome ??= failed ? 'failed' : 'stopped'; job.record.status = 'stopping'; this.saveSafely(job);
    if (!job.task) this.launch(job, () => this.cleanup(job));
  }
  private materialize(job: Job, sources: SourceEntry[]) {
    const source = join(this.directory(job.record.room), 'source');
    if (existsSync(source)) {
      const rel = relative(this.root, realpathSync(source));
      if (!rel || rel.startsWith('..') || isAbsolute(rel) || lstatSync(source).isSymbolicLink()) throw new Error('Unsafe environment source replacement.');
      rmSync(source, { recursive: true });
    }
    mkdirSync(source, { mode: 0o755 });
    for (const folder of sources.filter(item => item.kind === 'folder').sort((a, b) => a.path.length - b.path.length)) mkdirSync(join(source, ...folder.path.split('/')), { mode: 0o755 });
    for (const file of sources.filter(item => item.kind === 'file')) writeFileSync(join(source, ...file.path.split('/')), file.data, { flag: 'wx', mode: 0o644 });
    return source;
  }
  private async boot(job: Job, sources: SourceEntry[]) {
    try {
      const source = this.materialize(job, sources); const image = await this.engine.image(job.record.runtime); job.authorize?.(); if (job.reason) return;
      job.record.imageId = image; job.record.cleanupPending = true; this.persist(job);
      try { await this.engine.create(name(job), image, source, this.instance, job.record.runtime); } catch (error) { job.uncertainCreate = true; throw error; }
      job.authorize?.(); if (job.reason) return;
      await this.engine.start(name(job)); const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        job.authorize?.(); if (job.reason) return;
        const state = await this.engine.inspect(name(job), this.instance);
        if (!state?.running || state.health === 'unhealthy') throw new Error('Environment failed its Node health check.');
        if (state.health === 'healthy') { job.authorize?.(); if (job.reason) return; job.record.status = 'ready'; this.persist(job); return; }
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      throw new Error('Environment readiness timed out.');
    } catch (error) {
      console.error('Environment startup failed', error); job.outcome ??= 'failed';
      job.reason ??= error instanceof Error && error.message.startsWith('Docker or the runtime image') ? error.message : 'Environment failed to become ready. Check Docker and the local server log.';
    } finally { if (job.record.status !== 'ready' || job.reason) await this.cleanup(job); }
  }
  private async cleanup(job: Job) {
    try { if (job.record.cleanupPending) { await this.engine.remove(name(job), this.instance); job.record.cleanupPending = false; } job.record.status = job.outcome ?? 'stopped'; job.record.error = job.reason ?? 'Environment stopped.'; }
    catch (error) { console.error('Environment cleanup failed', error); this.recoveryError = 'Environment cleanup could not be confirmed. Start Docker and restart the server before starting more environments.'; job.record.status = 'failed'; job.record.error = this.recoveryError; }
    if (job.uncertainCreate) {
      this.recoveryError = 'Environment creation could not be confirmed. Check that Docker has settled and restart the server to reconcile before starting more environments.';
      job.record.cleanupPending = true; job.record.status = 'failed'; job.record.error = this.recoveryError;
    }
    this.saveSafely(job);
  }
  private async recover() {
    try {
      for (const job of this.jobs.values()) if (job.record.cleanupPending || environmentActive(job.record.status)) {
        await this.engine.remove(name(job), this.instance); job.record.cleanupPending = false; job.record.status = 'stopped'; job.record.error = 'The server restarted. Start the environment again when ready.'; this.persist(job);
      }
    } catch (error) { console.error('Environment recovery failed', error); this.recoveryError = 'Environment recovery failed. Start Docker and restart the server.'; }
    finally { this.recovering = false; }
  }
  reconcile(): Promise<void> {
    if (this.polling) return this.polling;
    this.polling = this.check().finally(() => { this.polling = undefined; }); return this.polling;
  }
  private async check() {
    if (this.closing || this.recovering) return;
    for (const job of this.jobs.values()) if (job.record.status === 'ready' && !job.task) {
      try {
        job.authorize?.();
        for (const session of job.commandSessions?.values() ?? []) session.authorize();
        if (Date.now() >= Date.parse(job.record.expiresAt)) { this.requestStop(job, 'The 15-minute environment session ended. Start again when needed.'); continue; }
        const state = await this.engine.inspect(name(job), this.instance);
        if (job.record.status === 'ready' && (!state?.running || state.health !== 'healthy')) this.requestStop(job, 'Environment health was lost. Start it again after checking Docker.', true);
      } catch (error) { console.error('Environment access/health check failed', error); this.requestStop(job, 'Environment access or health could not be confirmed.', true); }
    }
  }
  revoke(filter: { sessionHash?: string; userId?: string; room?: string }) {
    if (this.recovering) return;
    for (const job of this.jobs.values()) {
      const sessions = [{ userId: job.record.requestedBy, sessionHash: job.sessionHash }, ...[...(job.commandSessions ?? [])].map(([sessionHash, session]) => ({ userId: session.userId, sessionHash }))];
      if ((!filter.room || filter.room === job.record.room) && sessions.some(session => (!filter.userId || filter.userId === session.userId) && (!filter.sessionHash || filter.sessionHash === session.sessionHash))) this.requestStop(job, 'A starting or command session ended.');
    }
  }
  async shutdown() {
    this.closing = true; clearInterval(this.timer); await this.recovery; if (this.polling) await this.polling;
    for (const job of this.jobs.values()) this.requestStop(job, 'The collaboration server stopped.');
    await Promise.allSettled([...this.jobs.values()].map(job => job.task));
  }
}
