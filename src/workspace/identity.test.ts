import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { IdentityStore } from '../../server/identity';

const directories: string[] = [];
afterEach(() => { vi.useRealTimers(); for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true }); });
function store(rooms: string[] = []) {
  const directory = mkdtempSync(join(tmpdir(), 'coderoom-identity-')); directories.push(directory);
  const path = join(directory, '_identity.json'); return { identities: new IdentityStore(path, rooms), path };
}
const password = () => `Test-only-${randomUUID()}`;

it('hashes passwords and sessions, persists login, and assigns legacy rooms only to the first local account', async () => {
  const { identities, path } = store(['old-room']); const secret = password();
  const owner = await identities.register('owner@example.test', secret);
  const actor = identities.fromCookie(`coderoom_session=${owner.token}`);
  expect(identities.role('old-room', actor.id)).toBe('owner');
  const other = await identities.register('other@example.test', password());
  expect(identities.role('old-room', other.user.id)).toBeNull();
  const disk = readFileSync(path, 'utf8'); expect(disk).not.toContain(secret); expect(disk).not.toContain(owner.token);
  const restarted = new IdentityStore(path, ['new-unowned-room']);
  expect(restarted.fromCookie(`coderoom_session=${owner.token}`).email).toBe('owner@example.test');
  expect(restarted.role('new-unowned-room', actor.id)).toBeNull();
  await expect(restarted.login('owner@example.test', password())).rejects.toThrow('incorrect');
  const login = await restarted.login('OWNER@example.test', secret);
  expect(login.user.id).toBe(actor.id);
  restarted.logout(actor);
  expect(() => restarted.fromCookie(`coderoom_session=${owner.token}`)).toThrow('expired');
  expect(restarted.fromCookie(`coderoom_session=${login.token}`).id).toBe(actor.id);
});

it('enforces owner-only membership management and rejects expired sessions', async () => {
  const { identities } = store();
  const owner = await identities.register('alice@example.test', password());
  const collaborator = await identities.register('bob@example.test', password());
  const a = identities.fromCookie(`coderoom_session=${owner.token}`); const b = identities.fromCookie(`coderoom_session=${collaborator.token}`);
  identities.own('test-room', a);
  expect(() => identities.require('test-room', b.id)).toThrow('access denied');
  identities.add('test-room', a, collaborator.user.email);
  identities.require('test-room', b.id);
  expect(() => identities.require('test-room', b.id, true)).toThrow('access denied');
  expect(() => identities.remove('test-room', b, a.id)).toThrow();
  expect(() => identities.remove('test-room', a, a.id)).toThrow('owner');
  identities.remove('test-room', a, b.id);
  expect(() => identities.require('test-room', b.id)).toThrow('access denied');
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 9 * 60 * 60 * 1000);
  expect(() => identities.fromCookie(`coderoom_session=${owner.token}`)).toThrow('expired');
});

it('rejects duplicate accounts and short passwords without granting another identity', async () => {
  const { identities } = store();
  await expect(identities.register('bad-email', password())).rejects.toThrow('valid email');
  await expect(identities.register('short@example.test', 'short')).rejects.toThrow('12');
  await identities.register('same@example.test', password());
  await expect(identities.register('SAME@example.test', password())).rejects.toThrow('cannot be registered');
});
