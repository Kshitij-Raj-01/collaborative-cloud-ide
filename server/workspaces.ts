import { applyFileOperation, initialTree, type FileTree, type FileOperation } from '../src/workspace/files';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import { WorkspaceStorage, type WorkspaceRecord } from './storage';
import { SHARE_MAX_BYTES, validateSnapshot } from '../src/workspace/snapshot';
import { validateWorkspaceName, type WorkspaceMetadata, type WorkspaceSummary } from '../src/workspace/catalog';
import type { Identity, IdentityStore } from './identity';
import { workspaceZip, projectZip, archiveFilename } from '../src/workspace/archive';
import { findReplacement } from '../src/editor/document';
import type { WorkspaceSnapshot } from '../src/workspace/snapshot';
import { planProjectImport } from '../src/workspace/import';
import { projectTemplate, type ProjectTemplate } from '../src/workspace/project-templates';

export class WorkspaceStore {
  readonly trees = new Map<string, FileTree>();
  private readonly documents = new Map<string, Record<string, string>>();
  private readonly metadata = new Map<string, WorkspaceMetadata>();
  constructor(private readonly storage?: WorkspaceStorage) {
    for (const room of storage?.rooms() ?? []) {
      this.applyRecord(room, storage!.read(room));
    }
  }
  private applyRecord(room: string, record: WorkspaceRecord) {
    if (!record.tree || !Number.isInteger(record.tree.version) || !Array.isArray(record.tree.entries) || !record.documents || typeof record.documents !== 'object') throw new Error(`Invalid stored workspace: ${room}. Restore a backup before starting.`);
    this.trees.set(room, record.tree);
    this.documents.set(room, record.documents);
    const metadata = record.metadata ?? { name: 'Untitled workspace', nameVersion: 0, updatedAt: new Date(0).toISOString() };
    if (validateWorkspaceName(metadata.name) !== metadata.name || !Number.isSafeInteger(metadata.nameVersion) || metadata.nameVersion < 0 || !Number.isFinite(Date.parse(metadata.updatedAt))) throw new Error(`Invalid stored workspace details: ${room}.`);
    this.metadata.set(room, metadata);
  }
  sync(room?: string) {
    if (!this.storage?.shared) return;
    const rooms = room ? [room] : this.storage.rooms();
    for (const name of rooms) {
      try { this.applyRecord(name, this.storage.read(name)); }
      catch (error) { if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') continue; throw error; }
    }
  }
  private commit(room: string, record: WorkspaceRecord) {
    const metadata = { ...(record.metadata ?? this.metadata.get(room) ?? { name: 'Untitled workspace', nameVersion: 0 }), updatedAt: new Date().toISOString() };
    const saved = { ...record, metadata };
    this.applyRecord(room, this.storage?.write(room, saved) ?? saved);
  }
  summary(room: string): WorkspaceSummary {
    this.sync(room);
    const metadata = this.metadata.get(room);
    const tree = this.trees.get(room);
    if (!metadata || !tree) throw new Error('Workspace not found.');
    return { ...metadata, room, fileCount: tree.entries.filter(entry => entry.kind === 'file' && !entry.deleted).length };
  }
  list(): WorkspaceSummary[] {
    this.sync();
    return [...this.trees.keys()].map(room => this.summary(room)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.room.localeCompare(b.room));
  }
  rename(room: string, expectedVersion: number, value: unknown): WorkspaceSummary {
    const current = this.summary(room);
    const name = validateWorkspaceName(value);
    if (current.nameVersion !== expectedVersion) throw new Error('Workspace changed. Cancel rename and try again with the refreshed details.');
    this.commit(room, { tree: this.trees.get(room)!, documents: this.documents.get(room)!, metadata: { name, nameVersion: current.nameVersion + 1, updatedAt: current.updatedAt } });
    return this.summary(room);
  }
  import(snapshot: unknown): string {
    const { tree, contents } = validateSnapshot(snapshot);
    if (this.trees.size >= 32) throw new Error('Local workspace limit reached (32).');
    let room: string;
    do { room = randomUUID(); } while (this.trees.has(room));
    const documents: Record<string, string> = {};
    for (const [id, text] of Object.entries(contents)) {
      const doc = new Y.Doc();
      doc.getText('code').insert(0, text);
      documents[id] = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
      doc.destroy();
    }
    this.commit(room, { tree, documents });
    return room;
  }
  loadDocument(name: string): Uint8Array | undefined {
    const { room, fileId } = this.resolveDocument(name);
    const state = this.documents.get(room)?.[fileId];
    return state ? Buffer.from(state, 'base64') : undefined;
  }
  saveDocument(name: string, state: Uint8Array) {
    const { room, fileId } = this.resolveDocument(name);
    if (this.storage?.shared) { this.applyRecord(room, this.storage.writeDocument(room, fileId, state)); return; }
    this.commit(room, { tree: this.get(room), documents: { ...this.documents.get(room), [fileId]: Buffer.from(state).toString('base64') } });
  }
  get(room: string): FileTree {
    if (!/^[a-z0-9][a-z0-9-]{2,47}$/.test(room)) throw new Error('Invalid room name.');
    this.sync(room);
    let tree = this.trees.get(room);
    if (!tree) {
      if (this.trees.size >= 32) throw new Error('Local workspace limit reached (32).');
      tree = initialTree();
      this.commit(room, { tree, documents: {} });
    }
    return tree;
  }
  mutate(room: string, expectedVersion: number, operation: FileOperation): FileTree {
    const tree = this.get(room);
    if (tree.version !== expectedVersion) throw new Error('Workspace changed. Review the refreshed file list and try again.');
    const next = applyFileOperation(tree, operation, randomUUID());
    this.commit(room, { tree: next, documents: this.documents.get(room) ?? {} });
    return next;
  }
  createAgentEntry(room: string, expectedVersion: number, parentId: string | null, name: string, kind: 'file' | 'folder', text: string) {
    const tree = this.get(room);
    if (tree.version !== expectedVersion) throw new Error('Workspace changed. Review the refreshed file list and try again.');
    if (kind === 'folder' && text) throw new Error('A folder cannot contain source text.');
    if (Buffer.byteLength(text, 'utf8') > 100 * 1024) throw new Error('File exceeds 100 KiB.');
    const id = randomUUID();
    const next = applyFileOperation(tree, { type: 'create', parentId, name, kind }, id);
    const documents = { ...this.documents.get(room) };
    if (kind === 'file') {
      const contents = { ...this.exportSnapshot(room).contents, [id]: text };
      validateSnapshot({ entries: next.entries.filter(item => !item.deleted), contents });
      const doc = new Y.Doc();
      try { doc.getText('code').insert(0, text); documents[id] = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'); }
      finally { doc.destroy(); }
    }
    this.commit(room, { tree: next, documents });
    return { id, tree: next };
  }
  createProject(room: string, expectedVersion: number, kind: unknown, folderName: unknown) {
    const tree = this.get(room);
    if (tree.version !== expectedVersion) throw new Error('Workspace changed. Review the refreshed file list and try again.');
    if (kind !== 'react' && kind !== 'node') throw new Error('Choose a supported project type.');
    const planned = planProjectImport(tree, this.exportSnapshot(room).contents, projectTemplate(kind as ProjectTemplate), folderName as string);
    const documents = { ...this.documents.get(room) };
    for (const [id, text] of Object.entries(planned.imported)) {
      const doc = new Y.Doc();
      try { doc.getText('code').insert(0, text); documents[id] = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'); }
      finally { doc.destroy(); }
    }
    // Publish the whole tree and all starter documents in one durable record.
    this.commit(room, { tree: planned.tree, documents });
    return { ...planned.tree, folderId: planned.folderId, folderIds: planned.folderIds, workspace: this.summary(room) };
  }
  exportSnapshot(room: string): WorkspaceSnapshot {
    this.sync(room);
    // No get(): exporting an unknown room must not create it.
    const tree = this.trees.get(room);
    if (!tree) throw new Error('Workspace not found.');
    const entries = tree.entries.filter(entry => !entry.deleted).map(entry => ({ ...entry }));
    const contents: Record<string, string> = Object.create(null);
    for (const entry of entries) if (entry.kind === 'file') {
      const document = new Y.Doc();
      try {
        const state = this.documents.get(room)?.[entry.id];
        if (state) Y.applyUpdate(document, Buffer.from(state, 'base64'));
        contents[entry.id] = document.getText('code').toString();
      } finally { document.destroy(); }
    }
    return { entries, contents };
  }
  importRuntime(room: string, snapshot: WorkspaceSnapshot, live: (id: string) => Y.Doc | undefined, removed: (id: string) => void) {
    const { tree: parsed, contents } = validateSnapshot(snapshot); const current = this.get(room);
    const ids = new Set(parsed.entries.map(item => item.id));
    const entries = [...current.entries.filter(item => !ids.has(item.id)).map(item => ({ ...item, deleted: true })), ...parsed.entries];
    if (entries.length > 64) throw new Error('Workspace entry limit reached (including deleted entries). Import into a new workspace instead.');
    const metadataChanged = JSON.stringify(current.entries.filter(item => !item.deleted)) !== JSON.stringify(parsed.entries);
    const documents = { ...this.documents.get(room) }; const updates: { id: string; update: Uint8Array }[] = [];
    for (const entry of parsed.entries.filter(item => item.kind === 'file')) {
      const doc = new Y.Doc();
      try {
        const active = live(entry.id), saved = documents[entry.id];
        if (active) Y.applyUpdate(doc, Y.encodeStateAsUpdate(active)); else if (saved) Y.applyUpdate(doc, Buffer.from(saved, 'base64'));
        const text = doc.getText('code'); const change = findReplacement(text.toString(), contents[entry.id]);
        if (change.start !== change.end || change.text) {
          const vector = Y.encodeStateVector(doc);
          doc.transact(() => { if (change.end > change.start) text.delete(change.start, change.end - change.start); if (change.text) text.insert(change.start, change.text); }, 'runtime-import');
          updates.push({ id: entry.id, update: Y.encodeStateAsUpdate(doc, vector) });
        }
        documents[entry.id] = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
      } finally { doc.destroy(); }
    }
    // Publish one durable tree+document record before notifying connected editors.
    this.commit(room, { tree: { version: current.version + (metadataChanged ? 1 : 0), entries }, documents });
    for (const item of updates) { const doc = live(item.id); if (doc) Y.applyUpdate(doc, item.update, 'runtime-import'); }
    for (const item of current.entries) if (!item.deleted && item.kind === 'file' && !ids.has(item.id)) removed(item.id);
  }
  resolveDocument(name: string): { room: string; fileId: string } {
    const [room, fileId = 'main', extra] = name.split('~');
    if ((fileId === 'main' && name.includes('~')) || extra !== undefined || (fileId !== 'main' && !/^[a-f0-9-]{36}$/.test(fileId))) throw new Error('Invalid document ID.');
    const entry = this.get(room).entries.find(entry => entry.id === fileId && entry.kind === 'file' && !entry.deleted);
    if (!entry) throw new Error('This file was deleted or does not exist.');
    return { room, fileId };
  }
}

export async function workspaceRequest(
  request: IncomingMessage, response: ServerResponse, store: WorkspaceStore,
  origins: Set<string>, deleted: (room: string, fileId: string) => void,
  access?: { actor: Identity; identities: IdentityStore },
): Promise<boolean> {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  if (!path.startsWith('/api/')) return false;
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Vary', 'Origin');
  const origin = request.headers.origin ?? '';
  if (!origins.has(origin)) { response.writeHead(403).end(); return true; }
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (request.method === 'OPTIONS') { response.writeHead(204).end(); return true; }
  response.setHeader('Content-Type', 'application/json');
  const match = /^\/api\/workspaces\/([a-z0-9-]+)\/files$/.exec(path);
  const projectCreating = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/projects$/.exec(path);
  const naming = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/name$/.exec(path);
  const exporting = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/export$/.exec(path);
  const importing = path === '/api/workspaces';
  if (!match && !projectCreating && !importing && !naming && !exporting) { response.writeHead(404).end(JSON.stringify({ error: 'Unknown API route.' })); return true; }
  try {
    const room = match?.[1] ?? exporting?.[1] ?? projectCreating?.[1];
    if (room) access?.identities.require(room, access.actor.id);
    if (naming) access?.identities.require(naming[1], access.actor.id, true);
    if (exporting) {
      if (request.method !== 'GET') { response.writeHead(405).end(); return true; }
      const projectId = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams.get('projectId');
      const snapshot = store.exportSnapshot(room!);
      const archive = projectId === null ? null : projectZip(snapshot, projectId);
      const bytes = archive?.bytes ?? workspaceZip(snapshot);
      response.setHeader('Content-Type', 'application/zip');
      response.setHeader('Content-Disposition', `attachment; filename="${archiveFilename(archive?.name ?? store.summary(room!).name)}"`);
      response.setHeader('Content-Length', bytes.length);
      response.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      response.end(Buffer.from(bytes)); return true;
    }
    if (request.method === 'GET' && importing) { response.end(JSON.stringify({ workspaces: store.list().filter(item => !access || access.identities.role(item.room, access.actor.id)).map(item => ({ ...item, ...(access ? { role: access.identities.role(item.room, access.actor.id) } : {}) })) })); return true; }
    if (request.method === 'GET' && match) {
      const tree = store.get(room!), workspace = store.summary(room!);
      const etag = `"${tree.version}-${workspace.nameVersion}"`;
      response.setHeader('ETag', etag);
      response.setHeader('Cache-Control', 'private, no-cache');
      if (request.headers['if-none-match'] === etag) { response.writeHead(304).end(); return true; }
      response.end(JSON.stringify({ ...tree, workspace })); return true;
    }
    if (request.method !== 'POST') { response.writeHead(405).end(); return true; }
    if (!request.headers['content-type']?.startsWith('application/json')) throw new Error('JSON required.');
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > (importing ? SHARE_MAX_BYTES : 4096)) throw new Error('Request too large.');
      chunks.push(Buffer.from(chunk));
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    // The body is asynchronous: access may have ended since the initial check.
    if (access) {
      const current = access.identities.fromHash(access.actor.sessionHash);
      if (room) access.identities.require(room, current.id);
      if (naming) access.identities.require(naming[1], current.id, true);
    }
    if (naming) {
      if (!body || !Number.isSafeInteger(body.version) || body.version < 0) throw new Error('Invalid workspace name version.');
      response.end(JSON.stringify(store.rename(naming[1], body.version, body.name)));
      return true;
    }
    if (importing) {
      const room = store.import(body);
      access?.identities.own(room, access.actor);
      response.writeHead(201).end(JSON.stringify({ room }));
      return true;
    }
    if (projectCreating) {
      if (!body || !Number.isSafeInteger(body.version) || body.version < 0) throw new Error('Invalid workspace version.');
      const project = store.createProject(room!, body.version, body.kind, body.folder);
      response.writeHead(201).end(JSON.stringify(project));
      return true;
    }
    const { version, operation } = body;
    if (!Number.isInteger(version) || !operation || typeof operation !== 'object') throw new Error('Invalid file operation.');
    const tree = store.mutate(room!, version, operation);
    if (operation.type === 'delete') deleted(room!, operation.id);
    response.end(JSON.stringify(tree));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid file operation.';
    const status = error && typeof error === 'object' && 'status' in error && typeof error.status === 'number' ? error.status : message.startsWith('Workspace changed.') ? 409 : message === 'Workspace not found.' ? 404 : 400;
    response.writeHead(status).end(JSON.stringify({ error: message }));
  }
  return true;
}
