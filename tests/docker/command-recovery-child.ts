import { randomUUID } from 'node:crypto';
import { EnvironmentManager } from '../../server/environments';
import { CommandManager } from '../../server/commands';
const environments = new EnvironmentManager(process.argv[2]); const commands = new CommandManager(process.argv[2], environments); setInterval(() => {}, 1000);
const actor = { id: 'owner', email: 'test@example.test', sessionHash: 'test-session', legacyOwner: false };
while (environments.status('recovery-room').recovering || commands.status('recovery-room').recovering) await new Promise(resolve => setTimeout(resolve, 50));
const value = environments.start('recovery-room', { entries: [], contents: {} }, randomUUID(), actor, () => {});
const deadline = Date.now() + 25000;
while (environments.status('recovery-room').environment?.status !== 'ready') { if (Date.now() > deadline) throw new Error('Environment not ready'); await new Promise(resolve => setTimeout(resolve, 100)); }
const requestId = randomUUID(); const command = commands.start('recovery-room', value.generation, 'printf running; sleep 30', requestId, actor, () => {}, '', process.argv[3] === 'terminal');
while (!commands.status('recovery-room').command?.stdout.includes('running')) { if (Date.now() > deadline) throw new Error('Command not running'); await new Promise(resolve => setTimeout(resolve, 50)); }
console.log(JSON.stringify({ id: command.id, generation: value.generation, requestId }));
