import { applyFileOperation, initialTree, type FileTree, type FileOperation } from '../src/workspace/files';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';

export class WorkspaceStore {
  readonly trees = new Map<string, FileTree>();
  get(room: string): FileTree {
    if (!/^[a-z0-9][a-z0-9-]{2,47}$/.test(room)) throw new Error('Invalid room name.');
    let tree = this.trees.get(room);
    if (!tree) {
      if (this.trees.size >= 32) throw new Error('Local workspace limit reached; restart server.');
      tree = initialTree();
      this.trees.set(room, tree);
    }
    return tree;
  }
  mutate(room: string, expectedVersion: number, operation: FileOperation): FileTree {
    const tree = this.get(room);
    if (tree.version !== expectedVersion) throw new Error('Workspace changed. Review the refreshed file list and try again.');
    const next = applyFileOperation(tree, operation, randomUUID());
    this.trees.set(room, next);
    return next;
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
  if (!match) { response.writeHead(404).end(JSON.stringify({ error: 'Unknown API route.' })); return true; }
  try {
    const room = match[1];
    if (request.method === 'GET') { response.end(JSON.stringify(store.get(room))); return true; }
    if (request.method !== 'POST') { response.writeHead(405).end(); return true; }
    if (!request.headers['content-type']?.startsWith('application/json')) throw new Error('JSON required.');
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 4096) throw new Error('Request too large.');
      chunks.push(Buffer.from(chunk));
    }
    const { version, operation } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!Number.isInteger(version) || !operation || typeof operation !== 'object') throw new Error('Invalid file operation.');
    const tree = store.mutate(room, version, operation);
    if (operation.type === 'delete') deleted(room, operation.id);
    response.end(JSON.stringify(tree));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid file operation.';
    response.writeHead(message.startsWith('Workspace changed.') ? 409 : 400).end(JSON.stringify({ error: message }));
  }
  return true;
}
