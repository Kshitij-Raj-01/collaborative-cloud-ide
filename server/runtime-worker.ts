import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RuntimeQueue, type ClaimedRun } from './runtime-queue';
import { RunManager } from './runs';
import { runActive, type RunView } from '../src/workspace/run';
import type { Identity } from './identity';

const url = process.env.COLLABORATION_DATABASE_URL;
const directory = process.env.CODEROOM_WORKER_DATA_DIR;
if (!url || !directory) throw new Error('Set COLLABORATION_DATABASE_URL and CODEROOM_WORKER_DATA_DIR for the runtime worker.');
mkdirSync(resolve(directory), { recursive: true, mode: 0o700 });
const queue = await RuntimeQueue.open(url);
const runs = new RunManager(resolve(directory));
const workerId = randomUUID();
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { stopping = true; });
const delay = (milliseconds: number) => new Promise(resolveDelay => setTimeout(resolveDelay, milliseconds));
async function completed(room: string, id: string): Promise<RunView> {
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    const view = runs.result(room, id);
    if (!runActive(view.status)) return view;
    await delay(100);
  }
  throw new Error('Runtime cleanup did not complete before its worker lease expired.');
}
function clearLocal(room: string) {
  runs.clear(room);
  if (runs.status(room).recoveryError) throw new Error('Runtime cleanup could not be confirmed.');
}

async function execute(job: ClaimedRun) {
  const actor: Identity = { id: job.requestedBy, sessionHash: job.sessionHash, email: 'worker@internal.invalid', legacyOwner: false };
  let localId: string | undefined;
  try {
    if (!await queue.authorized(job)) {
      await queue.finish(job, workerId, { ...job.view, status: 'cancelled', finishedAt: new Date().toISOString(), error: 'Workspace access ended before execution.' });
      return;
    }
    runs.clear(job.room);
    localId = runs.start(job.room, job.fileId, job.requestId, job.snapshot, actor, () => {}, job.input).id;
    for (;;) {
      const view = runs.result(job.room, localId);
      if (!runActive(view.status)) {
        await queue.finish(job, workerId, view);
        clearLocal(job.room);
        return;
      }
      let lease: 'continue' | 'stop' | 'lost';
      try { lease = await queue.heartbeat(job.id, workerId, view); }
      catch (error) { await runs.cancel(job.room, localId); throw error; }
      if (stopping || lease !== 'continue' || !await queue.authorized(job)) {
        await runs.cancel(job.room, localId);
        const terminal = await completed(job.room, localId);
        const stopped = await queue.finish(job, workerId, { ...terminal, status: 'cancelled', finishedAt: new Date().toISOString() });
        if (!stopped && lease !== 'lost') console.warn('Runtime result was not saved after cancellation.');
        clearLocal(job.room);
        return;
      }
      await delay(500);
    }
  } catch (error) {
    if (localId) try { await runs.cancel(job.room, localId); await completed(job.room, localId); clearLocal(job.room); } catch (cleanupError) { console.error('Runtime cleanup failed', cleanupError); stopping = true; }
    const failed: RunView = { ...job.view, status: 'failed', finishedAt: new Date().toISOString(), error: 'Runtime worker failed. Inspect worker logs and retry.' };
    try { await queue.finish(job, workerId, failed); } catch (saveError) { console.error('Runtime result could not be saved', saveError); }
    console.error('Runtime worker job failed', error);
  }
}

try {
  const readyUntil = Date.now() + 30000;
  while (runs.status('worker-ready').recovering) {
    if (Date.now() > readyUntil) throw new Error('Runtime checkpoint recovery timed out.');
    await delay(200);
  }
  if (runs.status('worker-ready').recoveryError) throw new Error('Runtime checkpoint recovery failed.');
  const checkpointRoot = join(resolve(directory), '_runs');
  const oldRooms = new Set<string>();
  for (const id of readdirSync(checkpointRoot).filter(name => /^[a-f0-9-]{36}$/.test(name))) {
    const record = JSON.parse(readFileSync(join(checkpointRoot, id, 'run.json'), 'utf8'));
    if (typeof record.room !== 'string') throw new Error('Invalid worker checkpoint.');
    oldRooms.add(record.room);
  }
  for (const room of oldRooms) clearLocal(room);
  console.log(`Runtime worker ${workerId} ready.`);
  while (!stopping) {
    try {
      const job = await queue.claim(workerId);
      if (job) await execute(job);
      else await delay(500);
    } catch (error) { console.error('Runtime queue polling failed', error); await delay(1000); }
  }
} finally {
  await runs.shutdown();
  await queue.shutdown();
}
