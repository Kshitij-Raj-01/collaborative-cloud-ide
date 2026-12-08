import { expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { GithubOAuth } from '../../server/github-oauth';
import { GithubPublisher } from '../../server/github';

const clientId = 'Iv1.testclient';
const secret = 's'.repeat(40);
const token = 'ghu_' + 'x'.repeat(40);

it('uses state and PKCE, exchanges the code on the server, and rejects callback replay', async () => {
  let exchangeCount = 0;
  const oauth = new GithubOAuth(clientId, secret, 1234, 5173, 'coderoom-test', (async (input, init) => {
    expect(input).toBe('https://github.com/login/oauth/access_token');
    expect(init?.method).toBe('POST');
    const body = init?.body as URLSearchParams;
    expect(body.get('client_secret')).toBe(secret);
    expect(body.get('code')).toBe('test-code-123');
    expect(body.get('redirect_uri')).toBe(oauth.callbackUrl);
    expect(createHash('sha256').update(body.get('code_verifier')!).digest('base64url')).toBe(challenge);
    exchangeCount++;
    return Response.json({ access_token: token, token_type: 'bearer', expires_in: 28800 });
  }) as typeof fetch);
  const publisher = new GithubPublisher((async (input, init) => {
    expect(input).toBe('https://api.github.com/user');
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`);
    return Response.json({ login: 'student', id: 7 });
  }) as typeof fetch);
  const url = new URL(oauth.start('session-a', 'http://127.0.0.1:5173', 'room-123'));
  expect(url.origin).toBe('https://github.com');
  expect(url.searchParams.get('client_id')).toBe(clientId);
  expect(url.searchParams.get('redirect_uri')).toBe(oauth.callbackUrl);
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.has('client_secret')).toBe(false);
  const challenge = url.searchParams.get('code_challenge');
  const state = url.searchParams.get('state')!;
  const query = new URLSearchParams({ state, code: 'test-code-123' });
  expect(await oauth.finish(query, session => expect(session).toBe('session-a'), publisher)).toBe('http://127.0.0.1:5173/?room=room-123&github=connected');
  expect(publisher.connection('session-a')).toEqual({ login: 'student', id: 7 });
  expect(exchangeCount).toBe(1);
  await expect(oauth.finish(query, () => {}, publisher)).rejects.toThrow('expired');
});

it('handles denial, revoked sessions, missing setup, and token expiry', async () => {
  const oauth = new GithubOAuth(clientId, secret, 1234, 5173, undefined, (async () => { throw new Error('should not exchange'); }) as typeof fetch);
  const publisher = new GithubPublisher((async () => Response.json({ login: 'student', id: 7 })) as typeof fetch);
  const deniedState = new URL(oauth.start('session-a', 'http://localhost:5173', 'room-123')).searchParams.get('state')!;
  expect(await oauth.finish(new URLSearchParams({ state: deniedState, error: 'access_denied' }), () => {}, publisher)).toBe('http://localhost:5173/?room=room-123&github=denied');
  const revokedState = new URL(oauth.start('session-a', 'http://localhost:5173', 'room-123')).searchParams.get('state')!;
  oauth.revoke('session-a');
  await expect(oauth.finish(new URLSearchParams({ state: revokedState, code: 'test-code-123' }), () => {}, publisher)).rejects.toThrow('expired');
  expect(() => new GithubOAuth(undefined, undefined, 1234, 5173).start('session-a', 'http://localhost:5173', 'room-123')).toThrow('not configured');
  expect(() => oauth.start('session-a', 'https://unrelated.example', 'room-123')).toThrow('origin');
  await publisher.connect('session-a', token, 60);
  const now = Date.now(); const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 61000);
  expect(publisher.connection('session-a')).toBeNull();
  clock.mockRestore();
});

it('returns to the editor without retaining an invalid GitHub token', async () => {
  const oauth = new GithubOAuth(clientId, secret, 1234, 5173, undefined, (async () => Response.json({ error: 'bad_verification_code' })) as typeof fetch);
  const publisher = new GithubPublisher((async () => { throw new Error('should not read user'); }) as typeof fetch);
  const state = new URL(oauth.start('session-a', 'http://127.0.0.1:5173', 'room-123')).searchParams.get('state')!;
  expect(await oauth.finish(new URLSearchParams({ state, code: 'test-code-123' }), () => {}, publisher)).toBe('http://127.0.0.1:5173/?room=room-123&github=error');
  expect(publisher.connection('session-a')).toBeNull();
});
