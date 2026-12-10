import { expect, it } from 'vitest';
import { PreviewAccess, previewCookie, previewRoom } from './preview-access';

it('uses one-time room-bound tickets and short-lived host-only sessions', () => {
  const access = new PreviewAccess();
  const ticket = access.ticket('room-one', 'generation', 'session', 100);
  expect(() => access.exchange(ticket, 'room-two', 'generation', 101)).toThrow();
  const second = access.ticket('room-one', 'generation', 'session', 100);
  const grant = access.exchange(second, 'room-one', 'generation', 101);
  expect(grant.sessionHash).toBe('session');
  expect(access.session(grant.token, 'room-one', 'generation', 102)).toBe('session');
  expect(() => access.exchange(second, 'room-one', 'generation', 102)).toThrow();
  expect(() => access.session(grant.token, 'room-two', 'generation', 102)).toThrow();
  access.revoke({ sessionHash: 'session' });
  expect(() => access.session(grant.token, 'room-one', 'generation', 102)).toThrow();
  const expired = access.ticket('room-one', 'generation', 'session', 100);
  expect(() => access.exchange(expired, 'room-one', 'generation', 60_101)).toThrow();
});

it('reuses an unspent ticket while the editor polls, then replaces it after exchange', () => {
  const access = new PreviewAccess();
  const first = access.ticket('room-one', 'generation', 'session', 100);
  expect(access.ticket('room-one', 'generation', 'session', 101)).toBe(first);
  expect(access.ticket('room-one', 'generation', 'other-session', 101)).not.toBe(first);
  access.exchange(first, 'room-one', 'generation', 102);
  expect(access.ticket('room-one', 'generation', 'session', 103)).not.toBe(first);
});

it('accepts only exact preview hosts and cookie values', () => {
  expect(previewRoom('preview-room-one.kshitij-raj.tech', 'kshitij-raj.tech')).toBe('room-one');
  expect(previewRoom('preview-room-one.kshitij-raj.tech.evil', 'kshitij-raj.tech')).toBeUndefined();
  expect(previewRoom('ide.kshitij-raj.tech', 'kshitij-raj.tech')).toBeUndefined();
  const token = 'a'.repeat(43);
  expect(previewCookie(`other=x; coderoom_preview=${token}`)).toBe(token);
  expect(previewCookie('coderoom_preview=broken')).toBeUndefined();
});
