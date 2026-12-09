import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { AccessError, type IdentityStore } from './identity';
import type { AgentBridge } from './agent-bridge';
import { assertAiSafeInput } from './ai-secret-guard';

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const tokenUrl = `${issuer}/api/accounts/oauth/token`;
const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
type Saved = { hostId: string; accounts: Record<string, { clientId: string; subject: string; email: string }> };
type Pending = { session: string; userId: string; room: string; origin: string; nonce: string; verifier: string; expires: number; previous?: Saved['accounts'][string] };
type Connection = { clientId: string; subject: string; email: string; accessToken: string; refreshToken: string; expires: number; scopes: string[] };
type TokenResponse = { access_token?: unknown; refresh_token?: unknown; id_token?: unknown; token_type?: unknown; scope?: unknown; expires_in?: unknown };
const validRoom = /^[a-z0-9][a-z0-9-]{2,47}$/;
const encode = (value: string) => createHash('sha256').update(value).digest('base64url');
const requestLimit = 20;
const requestWindowMs = 10 * 60_000;
const concurrentLimit = 2;

export class ChatGptConnection {
  private readonly path: string;
  private readonly saved: Saved;
  private readonly pending = new Map<string, Pending>();
  private readonly connections = new Map<string, Connection>();
  private readonly refreshing = new Map<string, Promise<void>>();
  private readonly running = new Map<string, AbortController>();
  private readonly usage = new Map<string, { count: number; resetsAt: number }>();
  readonly callbackUrl: string;
  constructor(directory: string, port: number, private readonly webPort: number, private readonly transport: typeof fetch = fetch, private readonly verify: (token: string, clientId: string, nonce: string) => Promise<{ sub: string; email: string }> = ChatGptConnection.verifyIdToken, private readonly publicWebOrigin?: string) {
    this.path = join(directory, '_chatgpt_registration.json');
    this.saved = existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) as Saved : { hostId: `urn:uuid:${randomUUID()}`, accounts: {} };
    if (!/^urn:uuid:[0-9a-f-]{36}$/.test(this.saved.hostId) || !this.saved.accounts || typeof this.saved.accounts !== 'object') throw new Error('ChatGPT registration file is invalid.');
    if (!existsSync(this.path)) this.persist();
    this.callbackUrl = `${publicWebOrigin ?? `http://127.0.0.1:${port}`}/auth/callback`;
  }
  private persist() {
    writeFileSync(`${this.path}.tmp`, JSON.stringify(this.saved), { encoding: 'utf8', mode: 0o600, flush: true });
    renameSync(`${this.path}.tmp`, this.path);
  }
  static async verifyIdToken(token: string, clientId: string, nonce: string) {
    const { payload } = await jwtVerify(token, jwks, { issuer, audience: clientId, requiredClaims: ['sub', 'exp', 'iat'], algorithms: ['RS256'] });
    if (payload.nonce !== nonce || typeof payload.sub !== 'string' || !payload.sub) throw new AccessError('ChatGPT identity validation failed.', 502);
    return { sub: payload.sub, email: typeof payload.email === 'string' ? payload.email : 'ChatGPT account' };
  }
  private budget(userId: string) {
    const current = this.usage.get(userId);
    if (current && current.resetsAt <= Date.now()) { this.usage.delete(userId); return null; }
    return current ?? null;
  }
  status(session: string, userId?: string) {
    const item = this.connections.get(session);
    const current = userId ? this.budget(userId) : null;
    const allowance = userId ? { requestLimit, requestsRemaining: requestLimit - (current?.count ?? 0), resetsAt: current?.resetsAt ?? null } : {};
    return item ? { connected: true, email: item.email, running: this.running.has(session), ...allowance } : { connected: false, email: null, running: false, ...allowance };
  }
  cancel(session: string) {
    const controller = this.running.get(session);
    if (!controller) return false;
    controller.abort();
    return true;
  }
  private charge(userId: string) {
    const current = this.budget(userId);
    if (current && current.count >= requestLimit) throw new AccessError('ChatGPT request limit reached. Try again when the 10-minute window resets.', 429);
    this.usage.set(userId, current ? { ...current, count: current.count + 1 } : { count: 1, resetsAt: Date.now() + requestWindowMs });
  }
  async disconnect(session: string): Promise<boolean> {
    this.cancel(session);
    for (const [state, item] of this.pending) if (item.session === session) this.pending.delete(state);
    const item = this.connections.get(session); this.connections.delete(session);
    if (!item?.refreshToken) return true;
    try {
      const response = await this.transport(`${issuer}/api/accounts/oauth/revoke`, { method: 'POST', body: new URLSearchParams({ token: item.refreshToken, token_type_hint: 'refresh_token', client_id: item.clientId }), signal: AbortSignal.timeout(12000), redirect: 'error' });
      return response.ok;
    } catch { return false; }
  }
  start(session: string, userId: string, room: string, origin: string) {
    if (!validRoom.test(room) || ![`http://127.0.0.1:${this.webPort}`, `http://localhost:${this.webPort}`, this.publicWebOrigin].includes(origin)) throw new AccessError('Editor origin required.', 403);
    for (const [state, item] of this.pending) if (item.expires <= Date.now() || item.session === session) this.pending.delete(state);
    if (this.pending.size >= 32) throw new AccessError('Too many ChatGPT sign-ins in progress.', 429);
    const state = randomBytes(32).toString('base64url'), nonce = randomBytes(32).toString('base64url'), verifier = randomBytes(32).toString('base64url');
    const previous = this.saved.accounts[userId];
    this.pending.set(state, { session, userId, room, origin, nonce, verifier, previous, expires: Date.now() + 5 * 60_000 });
    const url = new URL(`${issuer}/api/accounts/authorize`);
    const args = { client_id: previous?.clientId ?? 'dynamic_agent_client', ext_agent_host_id: this.saved.hostId, response_type: 'code', redirect_uri: this.callbackUrl, scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct', resource, state, nonce, code_challenge_method: 'S256', code_challenge: encode(verifier) };
    for (const [key, value] of Object.entries(args)) url.searchParams.set(key, value);
    if (previous) url.searchParams.set('login_hint', previous.email);
    else url.searchParams.set('agent_name_hint', 'CodeRoom');
    return url.toString();
  }
  async finish(query: URLSearchParams, identities: IdentityStore) {
    const state = query.get('state') ?? '';
    const pending = this.pending.get(state); this.pending.delete(state);
    if (!pending || pending.expires <= Date.now()) throw new AccessError('ChatGPT sign-in expired. Try again.', 400);
    const result = new URL('/', pending.origin); result.searchParams.set('room', pending.room);
    if (query.has('error')) { result.searchParams.set('chatgpt', query.get('error') === 'access_denied' ? 'denied' : 'error'); return result.toString(); }
    try {
      const actor = identities.fromHash(pending.session); identities.require(pending.room, actor.id);
      if (actor.id !== pending.userId) throw new AccessError('CodeRoom session changed.', 401);
      const code = query.get('code'); const returnedId = query.get('client_id');
      const clientId = pending.previous?.clientId ?? returnedId;
      if (!code || !clientId || (pending.previous && returnedId && returnedId !== clientId) || clientId === 'dynamic_agent_client') throw new AccessError('ChatGPT authorization was incomplete.', 400);
      const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: pending.verifier, redirect_uri: this.callbackUrl, resource });
      const response = await this.transport(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(12000), redirect: 'error' });
      if (!response.ok) throw new AccessError('ChatGPT token exchange failed.', 502);
      const token = await response.json() as TokenResponse;
      const validated = this.parseToken(token);
      if (typeof token.id_token !== 'string') throw new AccessError('ChatGPT identity token missing.', 502);
      const profile = await this.verify(token.id_token, clientId, pending.nonce);
      if (pending.previous && pending.previous.subject !== profile.sub) throw new AccessError('Choose the previously connected ChatGPT account.', 409);
      identities.fromHash(pending.session); identities.require(pending.room, actor.id);
      this.connections.set(pending.session, { clientId, subject: profile.sub, email: profile.email, ...validated });
      this.saved.accounts[actor.id] = { clientId, subject: profile.sub, email: profile.email }; this.persist();
      result.searchParams.set('chatgpt', 'connected');
    } catch { result.searchParams.set('chatgpt', 'error'); }
    return result.toString();
  }
  private parseToken(token: TokenResponse) {
    if (typeof token.access_token !== 'string' || typeof token.refresh_token !== 'string' || token.token_type?.toString().toLowerCase() !== 'bearer' || typeof token.scope !== 'string' || typeof token.expires_in !== 'number' || token.expires_in < 60 || token.expires_in > 86400) throw new AccessError('ChatGPT returned an invalid grant.', 502);
    const scopes = token.scope.split(/\s+/);
    if (!scopes.includes('chatgpt.tokens.use.direct')) throw new AccessError('ChatGPT plan usage was not granted.', 403);
    return { accessToken: token.access_token, refreshToken: token.refresh_token, scopes, expires: Date.now() + token.expires_in * 1000 };
  }
  private async access(session: string) {
    const item = this.connections.get(session); if (!item) throw new AccessError('Connect ChatGPT first.', 401);
    if (item.expires > Date.now() + 60000) return item.accessToken;
    if (!this.refreshing.has(session)) {
      const task = (async () => {
        const response = await this.transport(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', client_id: item.clientId, refresh_token: item.refreshToken, resource }), signal: AbortSignal.timeout(12000), redirect: 'error' });
        if (!response.ok) throw new AccessError('ChatGPT session expired. Connect again.', 401);
        const updated = this.parseToken(await response.json() as TokenResponse);
        if (this.connections.get(session) === item) Object.assign(item, updated);
      })().finally(() => this.refreshing.delete(session));
      this.refreshing.set(session, task);
    }
    try { await this.refreshing.get(session); } catch { this.connections.delete(session); throw new AccessError('ChatGPT session expired. Connect again.', 401); }
    if (this.connections.get(session) !== item) throw new AccessError('ChatGPT was disconnected.', 401);
    return item.accessToken;
  }
  async models(session: string) {
    const token = await this.access(session);
    const response = await this.transport(`${resource}/models`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(12000), redirect: 'error' });
    if (!response.ok) throw new AccessError('Could not list ChatGPT models for this account.', 502);
    const data = await response.json() as { models?: { slug?: unknown; display_name?: unknown; visibility?: unknown }[] };
    return (data.models ?? []).filter(item => item.visibility === 'list' && typeof item.slug === 'string').map(item => ({ slug: item.slug as string, name: typeof item.display_name === 'string' ? item.display_name : item.slug as string })).slice(0, 30);
  }
  async ask(session: string, room: string, fileId: string, prompt: string, model: string, identities: IdentityStore, bridge: AgentBridge, newFileName?: string, explain = false, contextFileIds: string[] = []) {
    const actor = identities.fromHash(session); identities.require(room, actor.id);
    if (!prompt.trim() || prompt.length > 2000 || !/^[a-zA-Z0-9._-]{2,100}$/.test(model)) throw new AccessError('Enter a short request and choose a model.', 400);
    if (this.running.has(session)) throw new AccessError('Wait for the current AI request.', 429);
    const file = bridge.readForSession(session, room, fileId);
    if (!Array.isArray(contextFileIds) || contextFileIds.length > 3 || contextFileIds.some(id => typeof id !== 'string' || id === fileId) || new Set(contextFileIds).size !== contextFileIds.length) throw new AccessError('Choose at most three different related files.', 400);
    const relatedFiles = contextFileIds.map(id => bridge.readForSession(session, room, id));
    if (explain && newFileName !== undefined) throw new AccessError('Choose one AI task.', 400);
    const target = newFileName === undefined ? undefined : bridge.siblingTargetForSession(session, room, fileId, newFileName);
    if (Buffer.byteLength(file.text, 'utf8') > 24 * 1024) throw new AccessError('This file is too large for the simple AI editor.', 413);
    if (relatedFiles.some(item => Buffer.byteLength(item.text, 'utf8') > 16 * 1024) || Buffer.byteLength(file.text, 'utf8') + relatedFiles.reduce((total, item) => total + Buffer.byteLength(item.text, 'utf8'), 0) > 48 * 1024) throw new AccessError('Selected AI context is too large. Choose fewer or smaller files.', 413);
    assertAiSafeInput(prompt, [file, ...relatedFiles]);
    if (this.running.size >= concurrentLimit) throw new AccessError('The local AI server is busy. Try again shortly.', 429);
    const controller = new AbortController();
    this.running.set(session, controller);
    const timeout = setTimeout(() => controller.abort(), 90000);
    try {
      const connection = this.connections.get(session);
      const token = await this.access(session);
      if (controller.signal.aborted) throw new AccessError('ChatGPT request canceled.', 409);
      this.charge(actor.id);
      const instructions = explain ? 'Answer the user question about the primary source file in plain text. Related files are read-only context. Explain relevant code and point out uncertainty. Keep the answer under 500 words. Do not propose or apply changes.' : target ? 'You create one new source file. Related files are read-only context. Return only a JSON object with keys summary and code. code must be the COMPLETE contents of the NEW file. Do not include Markdown fences. The user reviews before creating it.' : 'You edit only the primary source file. Related files are read-only context. Return only a JSON object with keys summary and code. code must be the COMPLETE replacement contents of the primary file. Keep unrelated code. Do not include Markdown fences. The user reviews before applying.';
      const related = relatedFiles.map(item => ({ path: item.path, code: item.text }));
      const input = target ? { request: prompt, newFilePath: target.path, referenceFilePath: file.path, referenceCode: file.text, relatedFiles: related } : { request: prompt, path: file.path, code: file.text, relatedFiles: related };
      const response = await this.transport(`${resource}/responses`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, store: false, stream: true, instructions, input: [{ role: 'user', content: JSON.stringify(input) }] }), signal: controller.signal, redirect: 'error' });
      if (controller.signal.aborted) throw new AccessError('ChatGPT request canceled.', 409);
      if (!response.ok) throw new AccessError(`ChatGPT request failed (${response.status}). Check the model and account.`, 502);
      if (!response.body) throw new AccessError('ChatGPT returned no response.', 502);
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '', output = '', completed = false, bytes = 0;
      while (true) {
        const next = await reader.read(); if (controller.signal.aborted) throw new AccessError('ChatGPT request canceled.', 409); if (next.done) break;
        bytes += next.value.byteLength; if (bytes > 512 * 1024) { await reader.cancel(); throw new AccessError('AI response exceeded the size limit.', 413); }
        buffer += decoder.decode(next.value, { stream: true }); buffer = buffer.replace(/\r\n/g, '\n');
        for (;;) {
          const end = buffer.indexOf('\n\n'); if (end < 0) break;
          const event = buffer.slice(0, end); buffer = buffer.slice(end + 2);
          const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('');
          if (!data || data === '[DONE]') continue;
          let value: { type?: string; delta?: string; response?: { error?: { message?: string } } };
          try { value = JSON.parse(data); } catch { continue; }
          if (value.type === 'response.output_text.delta') output += value.delta ?? '';
          if (value.type === 'response.completed') completed = true;
          if (value.type === 'response.failed') throw new AccessError('ChatGPT could not complete the request.', 502);
        }
      }
      if (!completed) throw new AccessError('ChatGPT response ended early.', 502);
      if (controller.signal.aborted) throw new AccessError('ChatGPT request canceled.', 409);
      if (!connection || this.connections.get(session) !== connection) throw new AccessError('ChatGPT was disconnected.', 401);
      identities.fromHash(session); identities.require(room, actor.id);
      if (explain) {
        if (!output.trim()) throw new AccessError('ChatGPT returned an empty explanation.', 502);
        return { answer: output.trim().slice(0, 12000), path: file.path };
      }
      let proposal: { summary?: unknown; code?: unknown };
      try { proposal = JSON.parse(output.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new AccessError('AI response was not a valid code proposal. Try a more specific request.', 502); }
      if (typeof proposal.code !== 'string' || typeof proposal.summary !== 'string') throw new AccessError('AI response was incomplete.', 502);
      const queued = target ? bridge.proposeCreateForSession(session, room, target.expectedVersion, target.parentId, newFileName!, proposal.code) : bridge.proposeForSession(session, room, fileId, file.hash, proposal.code);
      return { summary: proposal.summary.slice(0, 500), proposal: queued };
    } catch (error) {
      if (controller.signal.aborted) throw new AccessError('ChatGPT request canceled or timed out.', 409);
      throw error;
    } finally { clearTimeout(timeout); this.running.delete(session); }
  }
}
