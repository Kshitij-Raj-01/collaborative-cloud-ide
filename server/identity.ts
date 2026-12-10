import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import type { InvitationSummary } from '../src/account/invitations';
import type { WorkspaceStorage } from './storage';

type User = { id: string; email: string; displayName?: string; salt: string; passwordHash: string };
type Session = { hash: string; userId: string; expiresAt: number };
type Access = { ownerId: string; members: string[] };
type Invitation = InvitationSummary & { room: string; tokenHash: string; createdBy: string; redeemedBy: string[] };
export type AuditAction = 'workspace.created' | 'member.added' | 'member.removed' | 'invitation.created' | 'invitation.revoked' | 'invitation.redeemed' | 'environment.start_requested' | 'environment.stop_requested' | 'environment.resume_requested' | 'command.start_requested' | 'file_run.start_requested' | 'app.start_requested';
export type AuditEvent = { id: string; at: number; room: string; actorId: string; action: AuditAction; targetId?: string; correlationId: string };
type State = { version: 1; users: User[]; sessions: Session[]; workspaces: Record<string, Access>; invitations: Invitation[]; audit: AuditEvent[] };
export type Identity = { id: string; email: string; displayName?: string; sessionHash: string; legacyOwner: boolean };
export class AccessError extends Error { constructor(message: string, readonly status = 401) { super(message); } }
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const emailOf = (value: unknown) => {
  if (typeof value !== 'string' || value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new AccessError('Enter a valid email address.', 400);
  return value.trim().toLowerCase();
};
const displayNameOf = (value: unknown) => {
  if (typeof value !== 'string') throw new AccessError('Enter a display name.', 400);
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 40 || !/^[\p{L}\p{N}][\p{L}\p{N} ._'-]*$/u.test(name)) throw new AccessError('Use 2–40 letters, numbers, spaces, dots, apostrophes, underscores, or hyphens.', 400);
  return name;
};
const publicUser = (user: User, legacyOwner: boolean) => ({ id: user.id, email: user.email, displayName: user.displayName ?? user.email.split('@')[0], legacyOwner });
async function derive(password: unknown, salt: string): Promise<Buffer> {
  if (typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password) > 1024) throw new AccessError('Use a password of at least 12 characters and at most 1024 bytes.', 400);
  return new Promise((resolve, reject) => scrypt(password, Buffer.from(salt, 'hex'), 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
}

export class IdentityStore {
  private state: State = { version: 1, users: [], sessions: [], workspaces: {}, invitations: [], audit: [] };
  private hashing = 0;
  constructor(private readonly path: string, private readonly legacyRooms: string[], private readonly database?: WorkspaceStorage) {
    this.refresh();
  }
  refresh() {
    const source = this.database ? this.database.readIdentity() : existsSync(this.path) ? readFileSync(this.path, 'utf8') : undefined;
    if (source) {
      const value = JSON.parse(source);
      if (value.version !== 1 || !Array.isArray(value.users) || !Array.isArray(value.sessions) || !value.workspaces || typeof value.workspaces !== 'object') throw new Error('Identity storage is invalid. Restore a backup before starting.');
      if (value.invitations !== undefined && !Array.isArray(value.invitations)) throw new Error('Invitation storage is invalid. Restore a backup before starting.');
      if (value.audit !== undefined && (!Array.isArray(value.audit) || value.audit.length > 512 || value.audit.some((event: AuditEvent) => !event || typeof event !== 'object' || typeof event.id !== 'string' || typeof event.at !== 'number' || typeof event.room !== 'string' || typeof event.actorId !== 'string' || typeof event.action !== 'string' || typeof event.correlationId !== 'string'))) throw new Error('Audit storage is invalid. Restore a backup before starting.');
      this.state = { ...value, invitations: value.invitations ?? [], audit: value.audit ?? [] };
    }
  }
  get firstAccount() { return this.state.users.length === 0; }
  private commit(next: State) {
    if (this.database) { this.database.writeIdentity(JSON.stringify(next)); this.state = next; return; }
    const temporary = `${this.path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(next), { encoding: 'utf8', flush: true, mode: 0o600 });
      for (let attempt = 0; ; attempt++) {
        try { renameSync(temporary, this.path); break; }
        catch (error) {
          const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
          if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EACCES') || attempt >= 19) throw error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        }
      }
      this.state = next;
    } finally { if (existsSync(temporary)) unlinkSync(temporary); }
  }
  private append(next: State, room: string, actorId: string, action: AuditAction, targetId?: string, correlationId: string = randomUUID()) {
    const prior = next.audit.find(item => item.room === room && item.actorId === actorId && item.action === action && item.correlationId === correlationId);
    if (prior) return prior;
    const event: AuditEvent = { id: randomUUID(), at: Date.now(), room, actorId, action, correlationId, ...(targetId ? { targetId } : {}) };
    next.audit = [...next.audit, event].slice(-512);
    this.commit(next);
    return event;
  }
  audit(room: string, identity: Identity): AuditEvent[] {
    this.require(room, identity.id, true);
    return this.state.audit.filter(event => event.room === room).slice(-100).reverse();
  }
  recordAudit(room: string, identity: Identity, action: AuditAction, correlationId: unknown) {
    this.require(room, identity.id, true);
    if (typeof correlationId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(correlationId)) throw new AccessError('Invalid management request ID.', 400);
    return this.append(structuredClone(this.state), room, identity.id, action, undefined, correlationId);
  }
  private async hash(password: unknown, salt: string) {
    if (this.hashing >= 2) throw new AccessError('Sign-in is busy. Try again shortly.', 429);
    this.hashing++;
    try { return await derive(password, salt); } finally { this.hashing--; }
  }
  async register(email: unknown, password: unknown, displayName?: unknown) {
    const normalized = emailOf(email);
    const salt = randomBytes(16).toString('hex');
    const passwordHash = (await this.hash(password, salt)).toString('hex');
    // Recheck after hashing: concurrent registrations must not duplicate email
    // or race the assignment of pre-account rooms to the first local owner.
    if (this.state.users.some(user => user.email === normalized)) throw new AccessError('This email cannot be registered. Try signing in.', 409);
    if (this.state.users.length >= 256) throw new AccessError('Local account limit reached.', 429);
    const next = structuredClone(this.state);
    const user = { id: randomUUID(), email: normalized, ...(displayName === undefined ? {} : { displayName: displayNameOf(displayName) }), salt, passwordHash };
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
    return { token, user: publicUser(user, this.state.users[0]?.id === user.id) };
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
    return { id: user.id, email: user.email, displayName: user.displayName ?? user.email.split('@')[0], sessionHash: hash, legacyOwner: this.state.users[0]?.id === user.id };
  }
  updateProfile(identity: Identity, displayName: unknown) {
    const next = structuredClone(this.state);
    const user = next.users.find(item => item.id === identity.id);
    if (!user) throw new AccessError('Account no longer exists.', 401);
    user.displayName = displayNameOf(displayName);
    this.commit(next);
    return publicUser(user, next.users[0]?.id === user.id);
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
    const next = structuredClone(this.state); next.workspaces[room] = { ownerId: identity.id, members: [] }; this.append(next, room, identity.id, 'workspace.created');
  }
  members(room: string, identity: Identity) {
    this.require(room, identity.id);
    const access = this.state.workspaces[room];
    return { owner: access.ownerId === identity.id, members: [access.ownerId, ...access.members].map(id => {
      const user = this.state.users.find(item => item.id === id)!;
      return { id, email: user.email, displayName: user.displayName ?? user.email.split('@')[0], role: id === access.ownerId ? 'owner' : 'collaborator' };
    }) };
  }
  add(room: string, identity: Identity, email: unknown) {
    this.require(room, identity.id, true);
    const normalized = emailOf(email); const user = this.state.users.find(item => item.email === normalized);
    if (!user) throw new AccessError('Ask this collaborator to create a local account first.', 400);
    if (this.role(room, user.id)) return;
    const next = structuredClone(this.state); next.workspaces[room].members.push(user.id); this.append(next, room, identity.id, 'member.added', user.id);
  }
  remove(room: string, identity: Identity, userId: unknown) {
    this.require(room, identity.id, true);
    if (typeof userId !== 'string' || this.state.workspaces[room].ownerId === userId) throw new AccessError('The workspace owner cannot be removed.', 400);
    if (!this.state.workspaces[room].members.includes(userId)) return;
    const next = structuredClone(this.state); next.workspaces[room].members = next.workspaces[room].members.filter(id => id !== userId); this.append(next, room, identity.id, 'member.removed', userId);
  }
  invitations(room: string, identity: Identity): InvitationSummary[] {
    this.require(room, identity.id, true);
    return this.state.invitations.filter(item => item.room === room).map(item => this.invitationSummary(item)).reverse();
  }
  private invitationSummary(item: Invitation): InvitationSummary {
    const { id, expiresAt, revokedAt, maxUses, useCount, createdAt } = item;
    return { id, expiresAt, revokedAt, maxUses, useCount, createdAt };
  }
  invite(room: string, identity: Identity, hours: unknown, uses: unknown) {
    this.require(room, identity.id, true);
    if (typeof hours !== 'number' || !Number.isSafeInteger(hours) || hours < 1 || hours > 168 || typeof uses !== 'number' || !Number.isSafeInteger(uses) || uses < 1 || uses > 10) throw new AccessError('Choose 1–168 hours and 1–10 uses.', 400);
    if (this.state.invitations.filter(item => item.room === room).length >= 128) throw new AccessError('Local invitation history limit reached for this workspace (128).', 429);
    const token = randomBytes(32).toString('base64url'); const createdAt = Date.now();
    const item: Invitation = { id: randomUUID(), room, tokenHash: digest(token), createdBy: identity.id, expiresAt: createdAt + hours * 3600000, maxUses: uses, useCount: 0, revokedAt: null, createdAt, redeemedBy: [] };
    const next = structuredClone(this.state); next.invitations.push(item); this.append(next, room, identity.id, 'invitation.created', item.id);
    // The raw token is returned once and is never part of persisted state/listing.
    return { token, invitation: this.invitationSummary(item) };
  }
  revokeInvite(room: string, identity: Identity, id: string) {
    this.require(room, identity.id, true);
    const next = structuredClone(this.state); const item = next.invitations.find(invite => invite.id === id && invite.room === room);
    if (!item) throw new AccessError('Invitation not found.', 404);
    if (item.revokedAt === null) { item.revokedAt = Date.now(); this.append(next, room, identity.id, 'invitation.revoked', item.id); }
    return this.invitationSummary(item);
  }
  redeemInvite(identity: Identity, token: unknown) {
    if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) throw new AccessError('Invitation is invalid or no longer available.', 410);
    const tokenHash = digest(token);
    const item = this.state.invitations.find(invite => invite.tokenHash === tokenHash);
    if (!item || item.revokedAt !== null || item.expiresAt <= Date.now() || !this.state.workspaces[item.room]) throw new AccessError('Invitation is invalid or no longer available.', 410);
    if (this.role(item.room, identity.id)) return { room: item.room, alreadyMember: true };
    if (item.useCount >= item.maxUses || item.redeemedBy.includes(identity.id)) throw new AccessError('Invitation has already been used or reached its usage limit.', 410);
    // No await occurs between checking the budget and committing membership and
    // usage in one snapshot: concurrent requests serialize in this one process.
    const next = structuredClone(this.state); const invitation = next.invitations.find(invite => invite.id === item.id)!;
    next.workspaces[item.room].members.push(identity.id); invitation.useCount++; invitation.redeemedBy.push(identity.id);
    this.append(next, item.room, identity.id, 'invitation.redeemed', item.id);
    return { room: item.room, alreadyMember: false };
  }
}
