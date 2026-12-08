import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import { AgentBridge } from '../../server/agent-bridge';
import { IdentityStore } from '../../server/identity';
import { WorkspaceStore } from '../../server/workspaces';
import { initialTree } from './files';

async function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'coderoom-agent-'));
  const workspaces = new WorkspaceStore();
  const room = workspaces.import({ entries: initialTree().entries, contents: { main: 'hello\n' } });
  const identities = new IdentityStore(join(directory, 'identity.json'), []);
  const owner = await identities.register('owner@example.test', 'password-for-agent-test');
  const actor = identities.fromCookie(`coderoom_session=${owner.token}`);
  identities.own(room, actor);
  const live = new Y.Doc();
  live.getText('code').insert(0, 'hello\n');
  const bridge = new AgentBridge(identities, workspaces, () => live);
  return { directory, identities, workspaces, room, actor, live, bridge };
}

it('requires review and rejects a proposal after a concurrent file change', async () => {
  const value = await setup();
  try {
    const { bridge, actor, room, live } = value;
    const { token } = bridge.create(actor.sessionHash, room);
    const grant = bridge.authorize(token, room);
    expect(bridge.listFiles(grant)).toEqual([{ id: 'main', path: 'main.ts' }]);
    const read = bridge.readFile(grant, 'main');
    const proposal = bridge.propose(grant, 'main', read.hash, 'agent edit\n');
    expect(live.getText('code').toString()).toBe('hello\n');
    live.getText('code').insert(0, 'teammate ');
    expect(() => bridge.approve(actor.sessionHash, room, proposal.id)).toThrow(/File changed since this proposal/);
    expect(live.getText('code').toString()).toBe('teammate hello\n');
    bridge.dismiss(actor.sessionHash, room, proposal.id);
    expect(bridge.pending(actor.sessionHash, room)).toEqual([]);
  } finally { value.live.destroy(); rmSync(value.directory, { recursive: true, force: true }); }
});

it('applies an approved edit to live Yjs and revokes the agent on disconnect', async () => {
  const value = await setup();
  try {
    const { bridge, actor, room, live, workspaces } = value;
    const { token } = bridge.create(actor.sessionHash, room);
    const grant = bridge.authorize(token, room);
    const read = bridge.readFile(grant, 'main');
    expect(() => bridge.propose(grant, 'main', '0'.repeat(64), 'bad')).toThrow(/File changed/);
    const proposal = bridge.propose(grant, 'main', read.hash, 'hello agent\n');
    bridge.approve(actor.sessionHash, room, proposal.id);
    expect(live.getText('code').toString()).toBe('hello agent\n');
    expect(workspaces.exportSnapshot(room).contents.main).toBe('hello agent\n');
    expect(bridge.pending(actor.sessionHash, room)).toEqual([]);
    bridge.disconnect(actor.sessionHash, room);
    expect(() => bridge.authorize(token, room)).toThrow(/expired or revoked/);
  } finally { value.live.destroy(); rmSync(value.directory, { recursive: true, force: true }); }
});

it('cuts off a collaborator agent when workspace membership is removed', async () => {
  const value = await setup();
  try {
    const { identities, bridge, actor, room } = value;
    const registered = await identities.register('member@example.test', 'password-for-member-test');
    const member = identities.fromCookie(`coderoom_session=${registered.token}`);
    identities.add(room, actor, member.email);
    const { token } = bridge.create(member.sessionHash, room);
    const grant = bridge.authorize(token, room);
    expect(bridge.listFiles(grant)).toHaveLength(1);
    const read = bridge.readFile(grant, 'main');
    bridge.propose(grant, 'main', read.hash, 'private proposal\n');
    expect(bridge.pending(actor.sessionHash, room)).toEqual([]);
    identities.remove(room, actor, member.id);
    expect(() => bridge.authorize(token, room)).toThrow(/access denied/);
    expect(() => bridge.pending(member.sessionHash, room)).toThrow(/access denied/);
  } finally { value.live.destroy(); rmSync(value.directory, { recursive: true, force: true }); }
});

it('creates reviewed files atomically and rejects stale tree versions', async () => {
  const value = await setup();
  try {
    const { bridge, actor, room, workspaces } = value;
    const grant = bridge.authorize(bridge.create(actor.sessionHash, room).token, room);
    const version = bridge.listWorkspace(grant).version;
    const proposal = bridge.proposeCreate(grant, version, null, 'new.js', 'file', 'console.log(1);\n');
    expect(workspaces.exportSnapshot(room).entries.some(item => item.name === 'new.js')).toBe(false);
    bridge.approve(actor.sessionHash, room, proposal.id);
    const snapshot = workspaces.exportSnapshot(room);
    const created = snapshot.entries.find(item => item.name === 'new.js');
    expect(created && snapshot.contents[created.id]).toBe('console.log(1);\n');
    expect(() => bridge.proposeCreate(grant, version, null, 'late.js', 'file', '')).toThrow(/tree changed/);
  } finally { value.live.destroy(); rmSync(value.directory, { recursive: true, force: true }); }
});

it('keeps private paths and newly added credentials out of external agent reads', async () => {
  const value = await setup();
  try {
    const { bridge, actor, room, live, workspaces } = value;
    const grant = bridge.authorize(bridge.create(actor.sessionHash, room).token, room);
    expect(bridge.readFile(grant, 'main').text).toBe('hello\n');

    const secret = `ghp_${'a'.repeat(36)}`;
    live.getText('code').insert(0, `const token = '${secret}';\n`);
    let error: Error | undefined;
    try { bridge.readFile(grant, 'main'); } catch (reason) { error = reason as Error; }
    expect(error?.message).toMatch(/recognizable credential/);
    expect(error?.message).not.toContain(secret);

    live.getText('code').delete(0, live.getText('code').length);
    live.getText('code').insert(0, 'safe\n');
    workspaces.mutate(room, workspaces.get(room).version, { type: 'rename', id: 'main', name: '.env.local' });
    expect(() => bridge.readFile(grant, 'main')).toThrow(/may contain credentials/);
  } finally { value.live.destroy(); rmSync(value.directory, { recursive: true, force: true }); }
});
