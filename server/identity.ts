import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';

type User = { id: string; email: string; salt: string; passwordHash: string };
type Session = { hash: string; userId: string; expiresAt: number };
type Access = { ownerId: string; members: string[] };
type State = { version: 1; users: User[]; sessions: Session[]; workspaces: Record<string, Access> };
export type Identity = { id: string; email: string; sessionHash: string; legacyOwner: boolean };
export class AccessError extends Error { constructor(message: string, readonly status = 401) { super(message); } }
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const emailOf = (value: unknown) => {
  if (typeof value !== 'string' || value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new AccessError('Enter a valid email address.', 400);
  return value.trim().toLowerCase();
};
async function derive(password: unknown, salt: string): Promise<Buffer> {
  if (typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password) > 1024) throw new AccessError('Use a password of at least 12 characters and at most 1024 bytes.', 400);
  return new Promise((resolve, reject) => scrypt(password, Buffer.from(salt, 'hex'), 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
}

export class IdentityStore {
  private state: State = { version: 1, users: [], sessions: [], workspaces: {} };
  private hashing = 0;
  constructor(private readonly path: string, private readonly legacyRooms: string[]) {
    if (existsSync(path)) {
      const value = JSON.parse(readFileSync(path, 'utf8'));
      if (value.version !== 1 || !Array.isArray(value.users) || !Array.isArray(value.sessions) || !value.workspaces || typeof value.workspaces !== 'object') throw new Error('Identity storage is invalid. Restore a backup before starting.');
      this.state = value;
    }
  }
  get firstAccount() { return this.state.users.length === 0; }
  private commit(next: State) {
    writeFileSync(`${this.path}.tmp`, JSON.stringify(next), { encoding: 'utf8', flush: true, mode: 0o600 });
    renameSync(`${this.path}.tmp`, this.path); this.state = next;
  }
  private async hash(password: unknown, salt: string) {
    if (this.hashing >= 2) throw new AccessError('Sign-in is busy. Try again shortly.', 429);
    this.hashing++;
    try { return await derive(password, salt); } finally { this.hashing--; }
  }
  async register(email: unknown, password: unknown) {
    const normalized = emailOf(email);
    const salt = randomBytes(16).toString('hex');
    const passwordHash = (await this.hash(password, salt)).toString('hex');
    // Recheck after hashing: concurrent registrations must not duplicate email
    // or race the assignment of pre-account rooms to the first local owner.
    if (this.state.users.some(user => user.email === normalized)) throw new AccessError('This email cannot be registered. Try signing in.', 409);
    if (this.state.users.length >= 256) throw new AccessError('Local account limit reached.', 429);
    const next = structuredClone(this.state);
    const user = { id: randomUUID(), email: normalized, salt, passwordHash };
    if (next.users.length === 0) for (const room of this.legacyRooms) next.workspaces[room] = { ownerId: user.id, members: [] };
    next.users.push(user);
    return this.issue(next, user);
  }
  async login(email: unknown, password: unknown) {
    const normalized = emailOf(email);
    const user = this.state.users.find(item => item.email === normalized);
    const key = await this.hash(password, user?.salt ?? '00'.repeat(16));
    if (!user || !timingSafeEqual(key, Buffer.from(user.passwordHash, 'hex'))) throw new AccessError('Email or password is incorrect.');
    return this.issue(structuredClone(this.state), user);
  }
  private issue(next: State, user: User) {
    const token = randomBytes(32).toString('base64url');
    next.sessions = next.sessions.filter(session => session.expiresAt > Date.now());
    if (next.sessions.filter(session => session.userId === user.id).length >= 8 || next.sessions.length >= 1024) throw new AccessError('Session limit reached. Sign out of another browser first.', 429);
    next.sessions.push({ hash: digest(token), userId: user.id, expiresAt: Date.now() + 8 * 60 * 60 * 1000 });
    this.commit(next);
    return { token, user: { id: user.id, email: user.email, legacyOwner: this.state.users[0]?.id === user.id } };
  }
  fromCookie(cookie: string | undefined): Identity {
    const token = cookie?.split(';').map(part => part.trim()).find(part => part.startsWith('coderoom_session='))?.slice('coderoom_session='.length);
    if (!token || !/^[\w-]{43}$/.test(token)) throw new AccessError('Sign in to access shared workspaces.');
    return this.fromHash(digest(token));
  }
  fromHash(hash: string): Identity {
    const session = this.state.sessions.find(item => item.hash === hash && item.expiresAt > Date.now());
    const user = session && this.state.users.find(item => item.id === session.userId);
    if (!user) throw new AccessError('Session expired. Sign in again.');
    return { id: user.id, email: user.email, sessionHash: hash, legacyOwner: this.state.users[0]?.id === user.id };
  }
  logout(identity: Identity) { const next = structuredClone(this.state); next.sessions = next.sessions.filter(item => item.hash !== identity.sessionHash); this.commit(next); }
  role(room: string, userId: string): 'owner' | 'collaborator' | null {
    const access = this.state.workspaces[room];
    return access?.ownerId === userId ? 'owner' : access?.members.includes(userId) ? 'collaborator' : null;
  }
  require(room: string, userId: string, owner = false) {
    const role = this.role(room, userId);
    if (!role || (owner && role !== 'owner')) throw new AccessError('Workspace not found or access denied.', 404);
  }
  own(room: string, identity: Identity) {
    if (this.state.workspaces[room]) throw new AccessError('Workspace already has an owner.', 409);
    const next = structuredClone(this.state); next.workspaces[room] = { ownerId: identity.id, members: [] }; this.commit(next);
  }
  members(room: string, identity: Identity) {
    this.require(room, identity.id);
    const access = this.state.workspaces[room];
    return { owner: access.ownerId === identity.id, members: [access.ownerId, ...access.members].map(id => {
      const user = this.state.users.find(item => item.id === id)!;
      return { id, email: user.email, role: id === access.ownerId ? 'owner' : 'collaborator' };
    }) };
  }
  add(room: string, identity: Identity, email: unknown) {
    this.require(room, identity.id, true);
    const normalized = emailOf(email); const user = this.state.users.find(item => item.email === normalized);
    if (!user) throw new AccessError('Ask this collaborator to create a local account first.', 400);
    if (this.role(room, user.id)) return;
    const next = structuredClone(this.state); next.workspaces[room].members.push(user.id); this.commit(next);
  }
  remove(room: string, identity: Identity, userId: unknown) {
    this.require(room, identity.id, true);
    if (typeof userId !== 'string' || this.state.workspaces[room].ownerId === userId) throw new AccessError('The workspace owner cannot be removed.', 400);
    const next = structuredClone(this.state); next.workspaces[room].members = next.workspaces[room].members.filter(id => id !== userId); this.commit(next);
  }
}
