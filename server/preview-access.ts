import { randomBytes } from 'node:crypto';
import { AccessError } from './identity';

type Grant = { room: string; generation: string; sessionHash: string; expires: number };
const ticketLifetime = 60_000;
const sessionLifetime = 8 * 60 * 60_000;

// Preview credentials are host-only and never shared with the editor. The
// short ticket appears once in a URL; the longer credential stays HttpOnly.
export class PreviewAccess {
  private readonly tickets = new Map<string, Grant>();
  private readonly sessions = new Map<string, Grant>();
  private prune(now: number) {
    for (const [key, item] of this.tickets) if (item.expires <= now) this.tickets.delete(key);
    for (const [key, item] of this.sessions) if (item.expires <= now) this.sessions.delete(key);
  }
  ticket(room: string, generation: string, sessionHash: string, now = Date.now()): string {
    this.prune(now);
    for (const [key, item] of this.tickets) {
      if (item.room === room && item.generation === generation && item.sessionHash === sessionHash) return key;
    }
    if (this.tickets.size >= 256) throw new AccessError('Preview is busy. Retry shortly.', 429);
    const key = randomBytes(32).toString('base64url');
    this.tickets.set(key, { room, generation, sessionHash, expires: now + ticketLifetime });
    return key;
  }
  exchange(key: string, room: string, generation: string, now = Date.now()): { token: string; sessionHash: string } {
    const item = this.tickets.get(key);
    this.tickets.delete(key);
    if (!item || item.expires <= now || item.room !== room || item.generation !== generation) throw new AccessError('Preview link expired. Reopen it from CodeRoom.', 403);
    this.prune(now);
    if (this.sessions.size >= 512) throw new AccessError('Preview is busy. Retry shortly.', 429);
    const token = randomBytes(32).toString('base64url');
    this.sessions.set(token, { ...item, expires: now + sessionLifetime });
    return { token, sessionHash: item.sessionHash };
  }
  session(token: string | undefined, room: string, generation: string, now = Date.now()): string {
    const item = token && this.sessions.get(token);
    if (!item || item.expires <= now || item.room !== room || item.generation !== generation) throw new AccessError('Preview session ended. Reopen it from CodeRoom.', 403);
    return item.sessionHash;
  }
  revoke(filter: { room?: string; sessionHash?: string }) {
    for (const [key, item] of this.tickets) if ((!filter.room || item.room === filter.room) && (!filter.sessionHash || item.sessionHash === filter.sessionHash)) this.tickets.delete(key);
    for (const [key, item] of this.sessions) if ((!filter.room || item.room === filter.room) && (!filter.sessionHash || item.sessionHash === filter.sessionHash)) this.sessions.delete(key);
  }
}

export function previewRoom(host: string | undefined, domain: string): string | undefined {
  const match = /^preview-([a-z0-9][a-z0-9-]{2,47})\.([a-z0-9.-]+)$/.exec(host ?? '');
  return match?.[2] === domain ? match[1] : undefined;
}

export function previewCookie(header: string | undefined): string | undefined {
  const item = header?.split(';').map(part => part.trim()).find(part => part.startsWith('coderoom_preview='));
  const token = item?.slice('coderoom_preview='.length);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
}
