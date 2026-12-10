import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, IdentityStore } from './identity';
import { canRegister, sessionCookie } from './request-security';

export type Revoke = (filter: { sessionHash?: string; room?: string; userId?: string }) => void | Promise<void>;
const attempts = new Map<string, { count: number; until: number }>();
const redemptionAttempts = new Map<string, { count: number; until: number }>();
export async function identityRequest(request: IncomingMessage, response: ServerResponse, identities: IdentityStore | undefined, origins: Set<string>, revoke: Revoke, registrationEmails?: ReadonlySet<string>, secureCookies = false): Promise<boolean> {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  if (!path.startsWith('/api/')) return false;
  const origin = request.headers.origin ?? '';
  if (!origins.has(origin)) throw new AccessError('Local editor origin required.', 403);
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Access-Control-Allow-Credentials', 'true');
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  response.setHeader('Vary', 'Origin');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json');
  if (request.method === 'OPTIONS') { response.writeHead(204).end(); return true; }
  if (path === '/api/auth/me' && request.method === 'GET') {
    let user = null;
    try { const actor = identities?.fromCookie(request.headers.cookie); if (actor) user = { id: actor.id, email: actor.email, displayName: actor.displayName, legacyOwner: actor.legacyOwner }; } catch (error) { if (!(error instanceof AccessError)) throw error; }
    response.end(JSON.stringify({ enabled: !!identities, firstAccount: identities?.firstAccount ?? false, user })); return true;
  }
  if (!identities) return false;
  const members = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/members(?:\/(remove))?$/.exec(path);
  const invitations = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/invitations(?:\/([a-f0-9-]{36})\/revoke)?$/.exec(path);
  const audit = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/audit$/.exec(path);
  const redeeming = path === '/api/invitations/redeem';
  if (!path.startsWith('/api/auth/') && !members && !invitations && !audit && !redeeming) return false;
  if (audit) {
    if (request.method !== 'GET') throw new AccessError('GET required.', 405);
    response.end(JSON.stringify({ events: identities.audit(audit[1], identities.fromCookie(request.headers.cookie)) })); return true;
  }
  if (invitations && request.method === 'GET' && !invitations[2]) {
    response.end(JSON.stringify({ invitations: identities.invitations(invitations[1], identities.fromCookie(request.headers.cookie)) })); return true;
  }
  if (members && request.method === 'GET' && !members[2]) {
    response.end(JSON.stringify(identities.members(members[1], identities.fromCookie(request.headers.cookie)))); return true;
  }
  if (request.method !== 'POST') throw new AccessError('Unsupported account request.', 405);
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > 4096) throw new AccessError('Account request too large.', 413); chunks.push(Buffer.from(chunk)); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AccessError('Invalid JSON.', 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AccessError('Invalid account request.', 400);
  if (path === '/api/auth/register' || path === '/api/auth/login') {
    const ip = request.socket.remoteAddress ?? 'local'; const now = Date.now();
    for (const [key, window] of attempts) if (window.until <= now) attempts.delete(key);
    const window = attempts.get(ip) ?? { count: 0, until: now + 60000 };
    attempts.set(ip, window);
    if (++window.count > 30) throw new AccessError('Too many sign-in attempts. Wait one minute.', 429);
    if (path.endsWith('/register') && !canRegister(body.email, registrationEmails)) throw new AccessError('Registration is unavailable for this account.', 403);
    const result = path.endsWith('/register') ? await identities.register(body.email, body.password, body.displayName) : await identities.login(body.email, body.password);
    response.setHeader('Set-Cookie', sessionCookie(result.token, secureCookies));
    response.end(JSON.stringify({ user: result.user })); return true;
  }
  const actor = identities.fromCookie(request.headers.cookie);
  if (path === '/api/auth/profile') {
    response.end(JSON.stringify({ user: identities.updateProfile(actor, body.displayName) })); return true;
  }
  if (redeeming) {
    const now = Date.now();
    for (const [key, window] of redemptionAttempts) if (window.until <= now) redemptionAttempts.delete(key);
    const window = redemptionAttempts.get(actor.sessionHash) ?? { count: 0, until: now + 60000 };
    redemptionAttempts.set(actor.sessionHash, window);
    if (++window.count > 30) throw new AccessError('Too many invitation attempts. Wait one minute.', 429);
    response.end(JSON.stringify(identities.redeemInvite(actor, body.token))); return true;
  }
  if (invitations) {
    const result = invitations[2] ? { invitation: identities.revokeInvite(invitations[1], actor, invitations[2]) } : identities.invite(invitations[1], actor, body.hours, body.maxUses);
    response.end(JSON.stringify(result)); return true;
  }
  if (path === '/api/auth/logout') {
    identities.logout(actor); await revoke({ sessionHash: actor.sessionHash });
    response.setHeader('Set-Cookie', sessionCookie('', secureCookies, true));
    response.end(JSON.stringify({ ok: true })); return true;
  }
  if (members) {
    if (members[2]) { identities.remove(members[1], actor, body.userId); await revoke({ room: members[1], userId: body.userId }); }
    else identities.add(members[1], actor, body.email);
    response.end(JSON.stringify(identities.members(members[1], actor))); return true;
  }
  throw new AccessError('Unknown account route.', 404);
}
