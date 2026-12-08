import { createHash, randomBytes, randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import { applyFileOperation, documentName, entryPath } from '../src/workspace/files';
import { findReplacement } from '../src/editor/document';
import { assertAiSafeInput } from './ai-secret-guard';

type Grant = { hash: string; sessionHash: string; userId: string; room: string; expiresAt: number; windowStart: number; requests: number };
type Proposal = { id: string; sessionHash: string; room: string; kind: 'edit' | 'file' | 'folder'; fileId?: string; parentId?: string | null; name?: string; expectedVersion?: number; path: string; baseHash?: string; before: string; text: string; createdAt: number };
type LiveDocument = (room: string, fileId: string) => Y.Doc | undefined;
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const GRANT_MS = 60 * 60 * 1000;
const PROPOSAL_MS = 30 * 60 * 1000;

export class AgentBridge {
  private readonly grants = new Map<string, Grant>();
  private readonly proposals = new Map<string, Proposal>();
  constructor(private readonly identities: IdentityStore, private readonly workspaces: WorkspaceStore, private readonly live: LiveDocument) {}

  private prune() {
    const now = Date.now();
    for (const [key, item] of this.grants) if (item.expiresAt <= now) this.grants.delete(key);
    for (const [key, item] of this.proposals) if (item.createdAt + PROPOSAL_MS <= now) this.proposals.delete(key);
  }
  create(sessionHash: string, room: string) {
    this.prune();
    const actor = this.identities.fromHash(sessionHash); this.identities.require(room, actor.id);
    for (const [key, item] of this.grants) if (item.sessionHash === sessionHash && item.room === room) this.grants.delete(key);
    if (this.grants.size >= 32) throw new AccessError('Local AI connection limit reached.', 429);
    const token = randomBytes(32).toString('base64url');
    const grant: Grant = { hash: sha(token), sessionHash, userId: actor.id, room, expiresAt: Date.now() + GRANT_MS, windowStart: Date.now(), requests: 0 };
    this.grants.set(grant.hash, grant);
    return { token, expiresAt: grant.expiresAt };
  }
  status(sessionHash: string, room: string) {
    this.prune();
    return [...this.grants.values()].find(item => item.sessionHash === sessionHash && item.room === room)?.expiresAt ?? null;
  }
  disconnect(sessionHash: string, room?: string) {
    for (const [key, item] of this.grants) if (item.sessionHash === sessionHash && (!room || item.room === room)) this.grants.delete(key);
    for (const [key, item] of this.proposals) if (item.sessionHash === sessionHash && (!room || item.room === room)) this.proposals.delete(key);
  }
  authorize(token: string, room: string) {
    this.prune();
    if (!/^[\w-]{43}$/.test(token)) throw new AccessError('AI connection token is invalid.', 401);
    const grant = this.grants.get(sha(token));
    if (!grant || grant.room !== room) throw new AccessError('AI connection expired or revoked.', 401);
    const actor = this.identities.fromHash(grant.sessionHash);
    if (actor.id !== grant.userId) throw new AccessError('AI connection session changed.', 401);
    this.identities.require(room, actor.id);
    if (grant.windowStart + 60_000 <= Date.now()) { grant.windowStart = Date.now(); grant.requests = 0; }
    if (++grant.requests > 120) throw new AccessError('AI connection request limit reached. Try again shortly.', 429);
    return grant;
  }
  private file(room: string, fileId: string) {
    const entries = this.workspaces.exportSnapshot(room).entries;
    const entry = entries.find(item => item.id === fileId && item.kind === 'file');
    if (!entry) throw new AccessError('File no longer exists.', 404);
    return { path: entryPath(entries, fileId), entries };
  }
  listFiles(grant: Grant) {
    this.authorizeHash(grant);
    const entries = this.workspaces.exportSnapshot(grant.room).entries;
    return entries.filter(item => item.kind === 'file').map(item => ({ id: item.id, path: entryPath(entries, item.id) }));
  }
  listWorkspace(grant: Grant) {
    this.authorizeHash(grant);
    const tree = this.workspaces.get(grant.room);
    return { version: tree.version, entries: tree.entries.filter(item => !item.deleted).map(item => ({ id: item.id, parentId: item.parentId, kind: item.kind, path: entryPath(tree.entries, item.id) })) };
  }
  private authorizeHash(grant: Grant) {
    if (this.grants.get(grant.hash) !== grant || grant.expiresAt <= Date.now()) throw new AccessError('AI connection expired or revoked.', 401);
    const actor = this.identities.fromHash(grant.sessionHash); this.identities.require(grant.room, actor.id);
  }
  readFile(grant: Grant, fileId: string) {
    this.authorizeHash(grant);
    const file = this.currentFile(grant.room, fileId);
    assertAiSafeInput('', [file]);
    return file;
  }
  readForSession(sessionHash: string, room: string, fileId: string) {
    const actor = this.identities.fromHash(sessionHash); this.identities.require(room, actor.id);
    return this.currentFile(room, fileId);
  }
  private currentFile(room: string, fileId: string) {
    const { path } = this.file(room, fileId);
    const live = this.live(room, fileId);
    const text = live ? live.getText('code').toString() : this.workspaces.exportSnapshot(room).contents[fileId];
    return { fileId, path, text, hash: sha(text) };
  }
  propose(grant: Grant, fileId: string, baseHash: string, text: string) {
    this.authorizeHash(grant);
    return this.queueEdit(grant.sessionHash, grant.room, fileId, baseHash, text);
  }
  proposeForSession(sessionHash: string, room: string, fileId: string, baseHash: string, text: string) {
    const actor = this.identities.fromHash(sessionHash); this.identities.require(room, actor.id);
    return this.queueEdit(sessionHash, room, fileId, baseHash, text);
  }
  private queueEdit(sessionHash: string, room: string, fileId: string, baseHash: string, text: string) {
    if (!/^[a-f0-9]{64}$/.test(baseHash) || typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 100 * 1024) throw new AccessError('Invalid AI edit proposal.', 400);
    const current = this.currentFile(room, fileId);
    if (current.hash !== baseHash) throw new AccessError('File changed. Read it again before proposing an edit.', 409);
    if (current.text === text) throw new AccessError('Proposed text is unchanged.', 400);
    this.prune();
    if ([...this.proposals.values()].filter(item => item.sessionHash === sessionHash).length >= 4) throw new AccessError('Review existing AI proposals first.', 429);
    const proposal: Proposal = { id: randomUUID(), sessionHash, room, kind: 'edit', fileId, path: current.path, baseHash, before: current.text, text, createdAt: Date.now() };
    this.proposals.set(proposal.id, proposal);
    return { id: proposal.id, path: proposal.path, createdAt: proposal.createdAt };
  }
  proposeCreate(grant: Grant, expectedVersion: number, parentId: string | null, name: string, kind: 'file' | 'folder', text: string) {
    this.authorizeHash(grant);
    return this.queueCreate(grant.sessionHash, grant.room, expectedVersion, parentId, name, kind, text);
  }
  siblingTargetForSession(sessionHash: string, room: string, fileId: string, name: string) {
    const actor = this.identities.fromHash(sessionHash); this.identities.require(room, actor.id);
    const tree = this.workspaces.get(room);
    const sibling = tree.entries.find(item => item.id === fileId && item.kind === 'file' && !item.deleted);
    if (!sibling) throw new AccessError('Open a current file first.', 404);
    try { applyFileOperation(tree, { type: 'create', parentId: sibling.parentId, name, kind: 'file' }, randomUUID()); }
    catch (error) { throw new AccessError(error instanceof Error ? error.message : 'Invalid new file.', 400); }
    const parent = sibling.parentId ? entryPath(tree.entries, sibling.parentId) : '';
    return { expectedVersion: tree.version, parentId: sibling.parentId, path: parent ? `${parent}/${name}` : name };
  }
  proposeCreateForSession(sessionHash: string, room: string, expectedVersion: number, parentId: string | null, name: string, text: string) {
    const actor = this.identities.fromHash(sessionHash); this.identities.require(room, actor.id);
    return this.queueCreate(sessionHash, room, expectedVersion, parentId, name, 'file', text);
  }
  private queueCreate(sessionHash: string, room: string, expectedVersion: number, parentId: string | null, name: string, kind: 'file' | 'folder', text: string) {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || (parentId !== null && typeof parentId !== 'string') || !['file', 'folder'].includes(kind) || typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 100 * 1024 || (kind === 'folder' && text)) throw new AccessError('Invalid AI creation proposal.', 400);
    const tree = this.workspaces.get(room);
    if (tree.version !== expectedVersion) throw new AccessError('Workspace tree changed. List it again before proposing a new entry.', 409);
    try { applyFileOperation(tree, { type: 'create', parentId, name, kind }, randomUUID()); }
    catch (error) { throw new AccessError(error instanceof Error ? error.message : 'Invalid new entry.', 400); }
    this.prune();
    if ([...this.proposals.values()].filter(item => item.sessionHash === sessionHash).length >= 4) throw new AccessError('Review existing AI proposals first.', 429);
    const parent = parentId ? entryPath(tree.entries, parentId) : '';
    const proposal: Proposal = { id: randomUUID(), sessionHash, room, kind, parentId, name, expectedVersion, path: parent ? `${parent}/${name}` : name, before: '', text, createdAt: Date.now() };
    this.proposals.set(proposal.id, proposal);
    return { id: proposal.id, path: proposal.path, createdAt: proposal.createdAt };
  }
  pending(sessionHash: string, room: string) {
    this.prune();
    const actor = this.identities.fromHash(sessionHash); this.identities.require(room, actor.id);
    return [...this.proposals.values()].filter(item => item.sessionHash === sessionHash && item.room === room).map(item => ({ id: item.id, path: item.path, kind: item.kind, before: item.before, text: item.text, createdAt: item.createdAt }));
  }
  dismiss(sessionHash: string, room: string, id: string) {
    const item = this.proposals.get(id);
    if (!item || item.sessionHash !== sessionHash || item.room !== room) throw new AccessError('AI proposal not found.', 404);
    const actor = this.identities.fromHash(sessionHash); this.identities.require(room, actor.id);
    this.proposals.delete(id);
  }
  approve(sessionHash: string, room: string, id: string) {
    const item = this.proposals.get(id);
    if (!item || item.sessionHash !== sessionHash || item.room !== room) throw new AccessError('AI proposal not found.', 404);
    const actor = this.identities.fromHash(sessionHash); this.identities.require(room, actor.id);
    if (item.kind !== 'edit') {
      if (item.expectedVersion === undefined || item.parentId === undefined || !item.name) throw new AccessError('Invalid AI proposal.', 400);
      let created;
      try { created = this.workspaces.createAgentEntry(room, item.expectedVersion, item.parentId, item.name, item.kind, item.text); }
      catch (error) { throw new AccessError(error instanceof Error ? error.message : 'Could not create entry.', 409); }
      this.proposals.delete(id);
      return { id, path: item.path, fileId: created.id };
    }
    if (!item.fileId || !item.baseHash) throw new AccessError('Invalid AI proposal.', 400);
    const current = this.currentFile(room, item.fileId);
    if (current.hash !== item.baseHash || current.path !== item.path) throw new AccessError('File changed since this proposal. Dismiss it and ask the agent to read the file again.', 409);
    const name = documentName(room, item.fileId);
    const doc = this.live(room, item.fileId) ?? new Y.Doc();
    const owned = !this.live(room, item.fileId);
    try {
      if (owned) { const saved = this.workspaces.loadDocument(name); if (saved) Y.applyUpdate(doc, saved); }
      const code = doc.getText('code');
      if (sha(code.toString()) !== item.baseHash) throw new AccessError('File changed since this proposal.', 409);
      const change = findReplacement(code.toString(), item.text);
      doc.transact(() => { if (change.end > change.start) code.delete(change.start, change.end - change.start); if (change.text) code.insert(change.start, change.text); }, 'agent-approved');
      this.workspaces.saveDocument(name, Y.encodeStateAsUpdate(doc));
      this.proposals.delete(id);
      return { id, path: item.path };
    } finally { if (owned) doc.destroy(); }
  }
}
