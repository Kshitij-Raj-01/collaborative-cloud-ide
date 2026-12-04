import { mkdirSync, lstatSync, realpathSync, readdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { DockerEngine, type RuntimeEngine } from './docker';
import { workspaceSources } from '../src/workspace/source';
import type { WorkspaceSnapshot } from '../src/workspace/snapshot';
import { RUN_TIMEOUT_MS, RUN_OUTPUT_BYTES, runInput, runActive, runnableFile, type RunStatus, type RunView, type RunSummary } from '../src/workspace/run';
import { AccessError, type Identity } from './identity';

type Record = RunView & { requestId: string; requestedBy: string; imageId?: string; stdin?: string; sequence?: number; cleanupPending: boolean };
type Job = { record: Record; authorize?: () => void; sessionHash?: string; reason?: RunStatus; task?: Promise<void>; removal?: Promise<void> };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export class RunManager {
  readonly root: string;
  readonly instance: string;
  private readonly jobs = new Map<string, Job>();
  private recovering = true;
  private closing = false;
  private recoveryError = '';
  constructor(dataDirectory: string, private readonly engine: RuntimeEngine = new DockerEngine()) {
    const parent = realpathSync(dataDirectory);
    this.root = join(parent, '_runs');
    try { mkdirSync(this.root, { mode: 0o700 }); } catch (error) { if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')) throw error; }
    if (lstatSync(this.root).isSymbolicLink() || !lstatSync(this.root).isDirectory() || this.root.includes(',')) throw new Error('Invalid runtime data directory.');
    this.instance = createHash('sha256').update(realpathSync(this.root)).digest('hex').slice(0, 24);
    for (const id of readdirSync(this.root)) if (uuid.test(id)) {
      const directory = this.directory(id);
      if (lstatSync(directory).isSymbolicLink() || !lstatSync(directory).isDirectory()) throw new Error('Invalid runtime checkpoint.');
      let record: Record;
      try { record = JSON.parse(readFileSync(join(directory, 'run.json'), 'utf8')); }
      catch (error) { if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') continue; throw error; }
      if (record.id !== id || !/^[a-z0-9][a-z0-9-]{2,47}$/.test(record.room) || typeof record.cleanupPending !== 'boolean' || typeof record.status !== 'string' || typeof record.stdout !== 'string' || typeof record.stderr !== 'string') throw new Error('Invalid runtime record.');
      if (record.sequence !== undefined && (!Number.isSafeInteger(record.sequence) || record.sequence < 1)) throw new Error('Invalid runtime sequence.');
      this.jobs.set(id, { record });
    }
    void this.recover();
  }
  private directory(id: string) {
    if (!uuid.test(id)) throw new Error('Invalid run ID.');
    const path = resolve(this.root, id); const rel = relative(this.root, path);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Invalid run path.');
    return path;
  }
  private persist(job: Job) {
    const target = join(this.directory(job.record.id), 'run.json');
    writeFileSync(`${target}.tmp`, JSON.stringify(job.record), { encoding: 'utf8', flush: true, mode: 0o600 }); renameSync(`${target}.tmp`, target);
  }
  private view(job: Job): RunView {
    const { id, room, fileId, path, status, createdAt, finishedAt, exitCode, stdout, stderr, error, snapshotHash } = job.record;
    return { id, room, fileId, path, status, createdAt, finishedAt, exitCode, stdout, stderr, error, snapshotHash };
  }
  status(room: string) {
    // New runs use a persisted sequence. Legacy timestamps/IDs supply a stable fallback.
    const ordered = [...this.jobs.values()].filter(job => job.record.room === room).sort((a, b) => (b.record.sequence ?? 0) - (a.record.sequence ?? 0) || b.record.createdAt.localeCompare(a.record.createdAt) || b.record.id.localeCompare(a.record.id));
    const history: RunSummary[] = ordered.map(job => {
      const { stdout: _stdout, stderr: _stderr, error: _error, ...summary } = this.view(job);
      return summary;
    });
    return { run: ordered[0] ? this.view(ordered[0]) : null, history, recovering: this.recovering, recoveryError: this.recoveryError };
  }
  result(room: string, id: string): RunView {
    const job = this.jobs.get(id);
    if (!job || job.record.room !== room) throw new AccessError('Run not found.', 404);
    return this.view(job);
  }
  start(room: string, fileId: unknown, requestId: unknown, snapshot: WorkspaceSnapshot, actor: Identity, authorize: () => void, input: unknown = ''): RunView {
    authorize();
    if (typeof fileId !== 'string' || typeof requestId !== 'string' || !uuid.test(requestId)) throw new AccessError('Invalid run request.', 400);
    const previous = [...this.jobs.values()].find(job => job.record.room === room && job.record.requestId === requestId);
    if (previous) return this.view(previous);
    if (this.closing || this.recovering || this.recoveryError) throw new AccessError(this.recoveryError || 'Runtime is recovering. Retry shortly.', 503);
    if ([...this.jobs.values()].some(job => job.record.room === room && runActive(job.record.status))) throw new AccessError('A run is already active in this workspace.', 409);
    if ([...this.jobs.values()].filter(job => runActive(job.record.status)).length >= 2) throw new AccessError('Two runs are already active. Wait or stop a run.', 429);
    if (readdirSync(this.root).filter(id => uuid.test(id)).length >= 64) throw new AccessError('Local runtime checkpoint limit reached (64). See the runtime guide for cleanup.', 429);
    let stdin: string;
    try { stdin = runInput(input); } catch (error) { throw new AccessError((error as Error).message, 400); }
    let sources;
    try { sources = workspaceSources(snapshot); } catch (error) { throw new AccessError(error instanceof Error ? error.message : 'Invalid source snapshot.', 400); }
    const entry = sources.find(source => source.id === fileId && source.kind === 'file');
    if (!entry || !runnableFile(entry.path)) throw new AccessError('Select a JavaScript, TypeScript or Python file (.js, .mjs, .cjs, .ts, .mts, .cts, .py).', 400);
    const id = randomUUID(); const directory = this.directory(id); mkdirSync(directory, { mode: 0o755 });
    const sourceDirectory = join(directory, 'source'); mkdirSync(sourceDirectory, { mode: 0o755 });
    for (const folder of sources.filter(item => item.kind === 'folder').sort((a, b) => a.path.length - b.path.length)) mkdirSync(join(sourceDirectory, ...folder.path.split('/')), { mode: 0o755 });
    for (const file of sources.filter(item => item.kind === 'file')) writeFileSync(join(sourceDirectory, ...file.path.split('/')), file.data, { flag: 'wx', mode: 0o644 });
    const hash = createHash('sha256');
    for (const source of [...sources].sort((a, b) => a.path.localeCompare(b.path))) { hash.update(JSON.stringify([source.path, source.kind, createHash('sha256').update(source.data).digest('hex')])); }
    const sequence = Math.max(0, ...[...this.jobs.values()].filter(job => job.record.room === room).map(job => job.record.sequence ?? 0)) + 1;
    const record: Record = { id, room, fileId, path: entry.path, status: 'preparing', createdAt: new Date().toISOString(), finishedAt: null, exitCode: null, stdout: '', stderr: '', error: '', snapshotHash: hash.digest('hex'), requestId, requestedBy: actor.id, stdin, sequence, cleanupPending: false };
    const job: Job = { record, authorize, sessionHash: actor.sessionHash }; this.persist(job); this.jobs.set(id, job);
    job.task = this.execute(job); return this.view(job);
  }
  private async recover() {
    try {
      for (const job of this.jobs.values()) if (job.record.cleanupPending || runActive(job.record.status)) {
        await this.remove(job);
        job.record.cleanupPending = false; job.record.status = 'interrupted'; job.record.error = 'The server restarted during execution. Run the file again.'; job.record.finishedAt = new Date().toISOString(); this.persist(job);
      }
    } catch (error) { console.error('Runtime recovery failed', error); this.recoveryError = 'Runtime recovery failed. Start Docker Desktop and restart the server before running code.'; }
    finally { this.recovering = false; }
  }
  private async stop(job: Job, reason: RunStatus) {
    if (!runActive(job.record.status)) return;
    job.reason ??= reason; job.record.status = 'stopping';
    try { this.persist(job); } catch (error) { console.error('Runtime stop status could not be saved', error); this.recoveryError = 'Runtime status could not be saved. Check disk storage and restart the server.'; }
    if (job.record.cleanupPending) await this.remove(job);
  }
  private remove(job: Job): Promise<void> {
    // Cancellation can unblock attach while Docker is still removing the container.
    // Completion, timeout and revocation must await that same removal, not race it.
    job.removal ??= this.engine.remove(`coderoom-run-${job.record.id}`, this.instance).finally(() => { job.removal = undefined; });
    return job.removal;
  }
  async cancel(room: string, id: unknown) {
    const job = typeof id === 'string' ? this.jobs.get(id) : undefined;
    if (!job || job.record.room !== room) throw new AccessError('Run not found.', 404);
    await this.stop(job, 'cancelled'); return this.view(job);
  }
  clear(room: string) {
    const selected = [...this.jobs.values()].filter(job => job.record.room === room);
    if (selected.some(job => runActive(job.record.status) || job.record.cleanupPending)) throw new AccessError('Stop the run and confirm cleanup before clearing history.', 409);
    for (const job of selected) {
      const target = this.directory(job.record.id);
      const actual = realpathSync(target); const rel = relative(realpathSync(this.root), actual);
      if (!rel || rel.startsWith('..') || isAbsolute(rel) || lstatSync(target).isSymbolicLink()) throw new Error('Unsafe runtime checkpoint cleanup.');
      rmSync(target, { recursive: true }); this.jobs.delete(job.record.id);
    }
  }
  revoke(filter: { sessionHash?: string; userId?: string; room?: string }) {
    for (const job of this.jobs.values()) if ((!filter.sessionHash || job.sessionHash === filter.sessionHash) && (!filter.userId || job.record.requestedBy === filter.userId) && (!filter.room || job.record.room === filter.room)) void this.stop(job, 'cancelled').catch(error => console.error('Runtime cancellation failed', error));
  }
  checkAccess() {
    for (const job of this.jobs.values()) if (runActive(job.record.status)) try { job.authorize?.(); } catch { void this.stop(job, 'cancelled').catch(error => console.error('Runtime access cancellation failed', error)); }
  }
  private async execute(job: Job) {
    const record = job.record; const name = `coderoom-run-${record.id}`;
    let terminal: RunStatus = 'failed';
    const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') }; let remaining = RUN_OUTPUT_BYTES; let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const image = await this.engine.image(record.path); record.imageId = image; job.authorize?.(); if (job.reason) return;
      record.cleanupPending = true; this.persist(job);
      await this.engine.create(name, image, join(this.directory(record.id), 'source'), record.path, this.instance);
      job.authorize?.(); if (job.reason) return;
      record.status = 'running'; this.persist(job);
      timer = setTimeout(() => { void this.stop(job, 'timed_out').catch(error => console.error('Runtime timeout cleanup failed', error)); }, RUN_TIMEOUT_MS);
      await this.engine.attach(name, (stream, bytes) => {
        if (job.reason) return;
        const accepted = bytes.subarray(0, remaining); remaining -= accepted.length; record[stream] += decoders[stream].write(accepted);
        if (accepted.length < bytes.length || remaining === 0) void this.stop(job, 'output_limit').catch(error => console.error('Runtime output cleanup failed', error));
      }, record.stdin ?? '');
      const state = await this.engine.inspect(name, this.instance);
      if (!job.reason && (!state || state.running)) throw new Error('Runtime exit could not be verified.');
      record.exitCode = state?.exitCode ?? null; terminal = record.exitCode === 0 ? 'succeeded' : 'failed';
    } catch (error) {
      terminal = 'failed'; console.error('Runtime failed', error);
      record.error = error instanceof Error && error.message.startsWith('Docker or the runtime image') ? error.message : 'Runtime failed. Check the local server logs and Docker setup.';
    } finally {
      if (timer) clearTimeout(timer);
      record.stdout += decoders.stdout.end(); record.stderr += decoders.stderr.end();
      if (record.cleanupPending) try { await this.remove(job); record.cleanupPending = false; }
      catch (error) { console.error('Runtime cleanup failed', error); this.recoveryError = 'Container cleanup could not be confirmed. Start Docker Desktop and restart the server before running more code.'; record.error = this.recoveryError; }
      record.status = job.reason ?? terminal; record.finishedAt = new Date().toISOString();
      try { this.persist(job); } catch (error) { console.error('Runtime result persistence failed', error); this.recoveryError = 'Runtime result could not be saved. Check disk storage and restart the server.'; }
    }
  }
  async shutdown() {
    this.closing = true;
    await Promise.allSettled([...this.jobs.values()].filter(job => runActive(job.record.status)).map(job => this.stop(job, 'cancelled')));
    await Promise.allSettled([...this.jobs.values()].map(job => job.task));
  }
}
