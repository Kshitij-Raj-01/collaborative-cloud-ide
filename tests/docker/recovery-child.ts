import { RunManager } from '../../server/runs';
import { initialTree } from '../../src/workspace/files';
import { randomUUID } from 'node:crypto';
const directory = process.argv[2]; if (!directory) throw new Error('Test directory required');
const manager = new RunManager(directory);
const run = manager.start('recovery-room', 'main', randomUUID(), { entries: initialTree().entries, contents: { main: 'while (true) {}' } }, { id: 'test-owner', email: 'test@example.test', sessionHash: 'test-session', legacyOwner: false }, () => {});
console.log(JSON.stringify({ id: run.id }));
