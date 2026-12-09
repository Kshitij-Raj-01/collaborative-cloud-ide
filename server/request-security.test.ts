import { expect, it } from 'vitest';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccessError, IdentityStore } from './identity';
import { identityRequest } from './identity-http';
import { canRegister, localControlHost, registrationAllowlist, sameOriginSafeFetch, sessionCookie } from './request-security';

it('permits originless safe browser fetches only from the public editor origin', () => {
  const request = (method: string, site: string, origin?: string) => ({ method, headers: { 'sec-fetch-site': site, origin } }) as any;
  const publicOrigin = 'https://ide.example.com';
  expect(sameOriginSafeFetch(request('GET', 'same-origin'), publicOrigin)).toBe(publicOrigin);
  expect(sameOriginSafeFetch(request('HEAD', 'same-origin'), publicOrigin)).toBe(publicOrigin);
  expect(sameOriginSafeFetch(request('GET', 'cross-site'), publicOrigin)).toBeUndefined();
  expect(sameOriginSafeFetch(request('POST', 'same-origin'), publicOrigin)).toBeUndefined();
  expect(sameOriginSafeFetch(request('GET', 'same-origin', 'https://attacker.example'), publicOrigin)).toBeUndefined();
  expect(sameOriginSafeFetch(request('GET', 'same-origin'))).toBeUndefined();
});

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

it('rejects unlisted sign-ups while allowing listed sign-ups and later sign-in', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'coderoom-private-registration-'));
  const identities = new IdentityStore(join(directory, 'identity.json'), []);
  const origins = new Set(['https://ide.example.test']);
  const allowlist = registrationAllowlist('member@example.test');
  const server = createServer((request, response) => {
    void identityRequest(request, response, identities, origins, () => {}, allowlist, true).catch(error => {
      response.writeHead(error instanceof AccessError ? error.status : 500).end();
    });
  });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test server address.');
    const url = `http://127.0.0.1:${address.port}/api/auth/`;
    const post = (route: string, email: string) => fetch(url + route, { method: 'POST', headers: { Origin: 'https://ide.example.test', 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'private-test-password' }) });
    expect((await post('register', 'outsider@example.test')).status).toBe(403);
    const allowed = await post('register', 'member@example.test');
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('set-cookie')).toContain('; Secure');
    expect((await post('login', 'member@example.test')).status).toBe(200);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(directory, { recursive: true, force: true });
  }
});
