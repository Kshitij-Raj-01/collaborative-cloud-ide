import type { IncomingMessage, ServerResponse } from 'node:http';

// The control server listens on IPv4 loopback. Reject another Host even for
// OAuth callbacks, which intentionally arrive without a browser Origin header.
export function localControlHost(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

// Same-origin GET fetches often omit Origin. Fetch Metadata is browser-set and
// must say same-origin; cross-site requests never gain the public origin here.
export function sameOriginSafeFetch(request: IncomingMessage, publicWebOrigin?: string): string | undefined {
  if (!publicWebOrigin || request.headers.origin || !['GET', 'HEAD'].includes(request.method ?? '')) return undefined;
  return request.headers['sec-fetch-site'] === 'same-origin' ? publicWebOrigin : undefined;
}

// Undefined preserves the local demo's open sign-up. An explicitly empty value
// closes registration while existing accounts can still sign in.
export function registrationAllowlist(value: string | undefined): ReadonlySet<string> | undefined {
  if (value === undefined) return undefined;
  const emails = value ? value.split(',').map(email => email.trim().toLowerCase()) : [];
  if (emails.some(email => !/^[^\s@,]{1,64}@[^\s@,]{1,190}$/.test(email))) throw new Error('Invalid COLLABORATION_REGISTRATION_EMAILS.');
  return new Set(emails);
}

export function canRegister(email: unknown, allowlist: ReadonlySet<string> | undefined): boolean {
  return allowlist === undefined || (typeof email === 'string' && allowlist.has(email.trim().toLowerCase()));
}

export function sessionCookie(token: string, secure: boolean, clear = false): string {
  return `coderoom_session=${clear ? '' : token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${clear ? 0 : 28800}${secure ? '; Secure' : ''}`;
}

export function controlResponseHeaders(response: ServerResponse) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
}
