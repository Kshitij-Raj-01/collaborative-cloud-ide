import { RunManager } from '../../server/runs';
import { initialTree } from '../../src/workspace/files';
import { randomUUID } from 'node:crypto';
const directory = process.argv[2]; if (!directory) throw new Error('Test directory required');
const manager = new RunManager(directory);
const python = process.argv[3] === 'python';
const run = manager.start('recovery-room', 'main', randomUUID(), { entries: [{ ...initialTree().entries[0], name: python ? 'main.py' : 'main.ts' }], contents: { main: python ? 'import time\ntime.sleep(60)' : 'while (true) {}' } }, { id: 'test-owner', email: 'test@example.test', sessionHash: 'test-session', legacyOwner: false }, () => {});
console.log(JSON.stringify({ id: run.id }));
