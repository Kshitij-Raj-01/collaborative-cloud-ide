import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { IdentityStore } from '../../server/identity';

const directories: string[] = [];
afterEach(() => { vi.useRealTimers(); for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true }); });
async function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'coderoom-invites-')); directories.push(directory);
  const path = join(directory, '_identity.json'); const identities = new IdentityStore(path, []);
  const register = async (name: string) => {
    const result = await identities.register(`${name}@example.test`, `Test-only-${randomUUID()}`);
    return identities.fromCookie(`coderoom_session=${result.token}`);
  };
  const owner = await register('owner'); const guest = await register('guest');
  identities.own('test-room', owner);
  return { path, identities, owner, guest, register };
}

it('stores only token hashes, persists invite usage and membership, and does not consume a repeat join', async () => {
  const { path, identities, owner, guest } = await setup();
  const { token, invitation } = identities.invite('test-room', owner, 24, 1);
  expect(readFileSync(path, 'utf8')).not.toContain(token);
  expect(JSON.stringify(identities.invitations('test-room', owner))).not.toContain('tokenHash');
  expect(identities.redeemInvite(guest, token)).toEqual({ room: 'test-room', alreadyMember: false });
  expect(identities.role('test-room', guest.id)).toBe('collaborator');
  expect(identities.audit('test-room', owner)[0]).toMatchObject({ action: 'invitation.redeemed', actorId: guest.id, targetId: invitation.id });
  const restarted = new IdentityStore(path, []);
  expect(restarted.redeemInvite(guest, token).alreadyMember).toBe(true);
  expect(restarted.invitations('test-room', owner)[0]).toMatchObject({ id: invitation.id, useCount: 1 });
  restarted.remove('test-room', owner, guest.id);
  expect(() => restarted.redeemInvite(guest, token)).toThrow('already been used');
});

it('rejects expired, revoked and invalid invites while revocation keeps accepted memberships', async () => {
  const { identities, owner, guest, register } = await setup();
  const unused = await register('unused');
  const short = identities.invite('test-room', owner, 1, 1);
  const long = identities.invite('test-room', owner, 24, 5);
  identities.redeemInvite(guest, long.token);
  identities.revokeInvite('test-room', owner, long.invitation.id);
  expect(() => identities.redeemInvite(unused, long.token)).toThrow('no longer available');
  expect(identities.role('test-room', guest.id)).toBe('collaborator');
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 3600001);
  expect(() => identities.redeemInvite(unused, short.token)).toThrow('no longer available');
  expect(() => identities.redeemInvite(unused, 'not-a-token')).toThrow('invalid');
  expect(identities.role('test-room', unused.id)).toBeNull();
});

it('restricts management to owners, validates budgets and prevents removed members replaying a multi-use invite', async () => {
  const { identities, owner, guest } = await setup();
  const invite = identities.invite('test-room', owner, 24, 5);
  identities.redeemInvite(guest, invite.token);
  expect(() => identities.invite('test-room', guest, 24, 1)).toThrow('access denied');
  expect(() => identities.invitations('test-room', guest)).toThrow('access denied');
  expect(() => identities.revokeInvite('test-room', guest, invite.invitation.id)).toThrow('access denied');
  for (const [hours, uses] of [[0, 1], [169, 1], [24, 0], [24, 11], [1.5, 1]]) expect(() => identities.invite('test-room', owner, hours, uses)).toThrow('Choose');
  identities.remove('test-room', owner, guest.id);
  expect(() => identities.redeemInvite(guest, invite.token)).toThrow('already been used');
  expect(identities.invitations('test-room', owner)[0].useCount).toBe(1);
});

it('does not publish membership or consume a use if persistence fails, and reads pre-invitation identity files', async () => {
  const { path, identities, owner, guest } = await setup();
  const invite = identities.invite('test-room', owner, 24, 1);
  const beforeAudit = identities.audit('test-room', owner);
  const failure = vi.spyOn(identities as unknown as { commit: (value: unknown) => void }, 'commit').mockImplementation(() => { throw new Error('Disk unavailable.'); });
  expect(() => identities.redeemInvite(guest, invite.token)).toThrow();
  expect(identities.role('test-room', guest.id)).toBeNull();
  expect(identities.invitations('test-room', owner)[0].useCount).toBe(0);
  expect(identities.audit('test-room', owner)).toEqual(beforeAudit);
  failure.mockRestore();
  identities.redeemInvite(guest, invite.token);
  const previous = JSON.parse(readFileSync(path, 'utf8')); delete previous.invitations;
  delete previous.audit;
  writeFileSync(path, JSON.stringify(previous));
  const legacy = new IdentityStore(path, []);
  expect(legacy.invitations('test-room', owner)).toEqual([]);
  expect(legacy.audit('test-room', owner)).toEqual([]);
  expect(legacy.role('test-room', guest.id)).toBe('collaborator');
});
