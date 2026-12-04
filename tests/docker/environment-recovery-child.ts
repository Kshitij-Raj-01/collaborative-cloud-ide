import { randomUUID } from 'node:crypto';
import { environmentRuntime } from '../../src/workspace/environment';
import { EnvironmentManager } from '../../server/environments';
const manager = new EnvironmentManager(process.argv[2]);
setInterval(() => {}, 1000);
while (manager.status('recovery-room').recovering) await new Promise(resolve => setTimeout(resolve, 50));
manager.start('recovery-room', { entries: [{ id: 'main', name: 'main.ts', parentId: null, kind: 'file', deleted: false }], contents: { main: 'console.log("saved source");' } }, randomUUID(), { id: 'owner', email: 'test@example.test', sessionHash: 'test-session', legacyOwner: false }, () => {}, environmentRuntime(process.argv[3]), process.argv[4] === 'writable');
const deadline = Date.now() + 20000;
while (Date.now() < deadline) {
  const state = manager.status('recovery-room').environment!;
  if (state.status === 'ready') { console.log(JSON.stringify({ generation: state.generation })); break; }
  if (state.status === 'failed') throw new Error(state.error);
  await new Promise(resolve => setTimeout(resolve, 100));
}
if (manager.status('recovery-room').environment?.status !== 'ready') throw new Error('Environment did not become ready.');
