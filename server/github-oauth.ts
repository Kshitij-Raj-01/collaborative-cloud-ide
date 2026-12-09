import { createHash, randomBytes } from 'node:crypto';
import { AccessError } from './identity';
import type { GithubPublisher } from './github';

const authorizeUrl = 'https://github.com/login/oauth/authorize';
const exchangeUrl = 'https://github.com/login/oauth/access_token';
const maxPending = 32;
const pendingLifetime = 5 * 60 * 1000;
type Pending = { session: string; origin: string; room: string; verifier: string; expiresAt: number };

export class GithubOAuth {
  private readonly pending = new Map<string, Pending>();
  private readonly allowedOrigins: Set<string>;
  readonly configured: boolean;
  readonly callbackUrl: string;
  readonly installationUrl: string | null;
  constructor(private readonly clientId: string | undefined, private readonly clientSecret: string | undefined, port: number, webPort: number, appSlug?: string, private readonly transport: typeof fetch = fetch, publicWebOrigin?: string) {
    if (!!clientId !== !!clientSecret) throw new Error('Set both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or neither.');
    if (clientId && !/^[A-Za-z0-9.]{8,100}$/.test(clientId)) throw new Error('Invalid GITHUB_CLIENT_ID.');
    if (clientSecret && !/^[A-Za-z0-9]{20,255}$/.test(clientSecret)) throw new Error('Invalid GITHUB_CLIENT_SECRET.');
    this.configured = !!clientId && !!clientSecret;
    this.allowedOrigins = new Set([`http://127.0.0.1:${webPort}`, `http://localhost:${webPort}`]);
    if (publicWebOrigin) this.allowedOrigins.add(publicWebOrigin);
    this.callbackUrl = `${publicWebOrigin ?? `http://127.0.0.1:${port}`}/api/github/oauth/callback`;
    if (appSlug && !/^[a-z0-9][a-z0-9-]{0,99}$/.test(appSlug)) throw new Error('Invalid GITHUB_APP_SLUG.');
    this.installationUrl = appSlug ? `https://github.com/apps/${appSlug}/installations/new` : null;
  }
  private requireConfigured() { if (!this.configured) throw new AccessError('GitHub sign-in is not configured on this server. Set up the GitHub App first.', 503); }
  private pruneExpired() { for (const [state, item] of this.pending) if (item.expiresAt <= Date.now()) this.pending.delete(state); }
  revoke(session: string) { for (const [state, item] of this.pending) if (item.session === session) this.pending.delete(state); }
  prune(active: (session: string) => boolean) { this.pruneExpired(); for (const [state, item] of this.pending) if (!active(item.session)) this.pending.delete(state); }
  start(session: string, origin: string, room: string) {
    this.requireConfigured();
    if (!this.allowedOrigins.has(origin)) throw new AccessError('Local editor origin required.', 403);
    if (!/^[a-z0-9][a-z0-9-]{2,47}$/.test(room)) throw new AccessError('Invalid workspace.', 400);
    this.pruneExpired();
    this.revoke(session);
    if (this.pending.size >= maxPending) throw new AccessError('Too many GitHub connections in progress. Retry shortly.', 429);
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    this.pending.set(state, { session, origin, room, verifier, expiresAt: Date.now() + pendingLifetime });
    const url = new URL(authorizeUrl);
    for (const [key, value] of Object.entries({ client_id: this.clientId!, redirect_uri: this.callbackUrl, state, code_challenge: challenge, code_challenge_method: 'S256' })) url.searchParams.set(key, value);
    return url.toString();
  }
  async finish(query: URLSearchParams, active: (session: string) => void, publisher: GithubPublisher) {
    const state = query.get('state');
    if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state)) throw new AccessError('Invalid GitHub authorization state.', 400);
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || pending.expiresAt <= Date.now()) throw new AccessError('GitHub authorization expired. Return to CodeRoom and try again.', 400);
    const location = new URL('/', pending.origin);
    location.searchParams.set('room', pending.room);
    if (query.has('error')) { location.searchParams.set('github', query.get('error') === 'access_denied' ? 'denied' : 'error'); return location.toString(); }
    const code = query.get('code');
    if (!code || !/^[A-Za-z0-9_-]{8,255}$/.test(code)) throw new AccessError('GitHub did not return an authorization code.', 400);
    this.requireConfigured();
    active(pending.session);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const body = new URLSearchParams({ client_id: this.clientId!, client_secret: this.clientSecret!, code, redirect_uri: this.callbackUrl, code_verifier: pending.verifier });
      const response = await this.transport(exchangeUrl, { method: 'POST', redirect: 'error', signal: controller.signal, headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body });
      if (!response.ok) throw new AccessError('GitHub authorization failed. Try connecting again.', 502);
      const result = await response.json() as { access_token?: unknown; token_type?: unknown; expires_in?: unknown; error?: unknown };
      if (result.error || typeof result.access_token !== 'string' || result.token_type !== 'bearer') throw new AccessError('GitHub authorization was not completed. Try connecting again.', 502);
      if (result.expires_in !== undefined && (!Number.isInteger(result.expires_in) || (result.expires_in as number) < 60 || (result.expires_in as number) > 86400)) throw new AccessError('GitHub returned an invalid token lifetime.', 502);
      active(pending.session);
      try {
        await publisher.connect(pending.session, result.access_token, result.expires_in as number | undefined);
        active(pending.session);
      } catch (error) { publisher.disconnect(pending.session); throw error; }
      location.searchParams.set('github', 'connected');
      return location.toString();
    } catch (error) {
      publisher.disconnect(pending.session);
      location.searchParams.set('github', 'error');
      return location.toString();
    } finally { clearTimeout(timeout); }
  }
}
