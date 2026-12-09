import { expect, it } from 'vitest';
import { canRegister, localControlHost, registrationAllowlist, sessionCookie } from './request-security';

it('accepts only the two loopback Host values for the configured control port', () => {
  expect(localControlHost('127.0.0.1:1234', 1234)).toBe(true);
  expect(localControlHost('localhost:1234', 1234)).toBe(true);
  for (const host of [undefined, 'attacker.example:1234', '127.0.0.1:1235', '127.0.0.1:1234.attacker.example'])
    expect(localControlHost(host, 1234)).toBe(false);
});

it('restricts private-team registration and lets the operator close sign-up', () => {
  expect(canRegister('anyone@example.test', registrationAllowlist(undefined))).toBe(true);
  const allowed = registrationAllowlist(' Owner@Example.test , member@example.test ');
  expect(canRegister('owner@example.test', allowed)).toBe(true);
  expect(canRegister('outsider@example.test', allowed)).toBe(false);
  expect(canRegister('owner@example.test', registrationAllowlist(''))).toBe(false);
  expect(() => registrationAllowlist('owner@example.test,invalid')).toThrow('COLLABORATION_REGISTRATION_EMAILS');
});

it('adds Secure to both session creation and clearing when HTTPS termination is configured', () => {
  expect(sessionCookie('token', true)).toContain('; Secure');
  expect(sessionCookie('', true, true)).toContain('Max-Age=0; Secure');
  expect(sessionCookie('token', false)).not.toContain('; Secure');
});
