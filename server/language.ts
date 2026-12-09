import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessError, type IdentityStore } from './identity';
import type { WorkspaceStore } from './workspaces';
import { workspaceSources } from '../src/workspace/source';

type Completion = { label: string; insertText: string; detail?: string; kind?: number };
const supported = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/i;
const languageId = (path: string) => /\.tsx$/i.test(path) ? 'typescriptreact' : /\.jsx$/i.test(path) ? 'javascriptreact' : /\.[cm]?ts$/i.test(path) ? 'typescript' : 'javascript';
const position = (text: string, offset: number) => { const before = text.slice(0, offset), line = before.split('\n'); return { line: line.length - 1, character: line.at(-1)!.length }; };

export class LanguageSession {
  private child: ChildProcessWithoutNullStreams;
  private buffer = Buffer.alloc(0);
  private sequence = 0;
  private pending = new Map<number, { resolve: (value: any) => void; reject: (reason: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private opened = new Map<string, number>();
  readonly directory: string;
  private disposing?: Promise<void>;
  lastUsed = Date.now();
  readonly ready: Promise<void>;
  constructor(room: string, root = resolve('work/language')) {
    mkdirSync(root, { recursive: true });
    this.directory = mkdtempSync(join(root, `${room}-`));
    writeFileSync(join(this.directory, 'tsconfig.json'), JSON.stringify({ compilerOptions: { allowJs: true, checkJs: false, jsx: 'react-jsx', noEmit: true, module: 'esnext', target: 'es2022' }, include: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'] }));
    this.child = spawn(process.execPath, [resolve('node_modules/typescript/bin/tsc'), '--lsp', '--stdio'], { cwd: this.directory, stdio: 'pipe', windowsHide: true });
    this.child.stdout.on('data', bytes => this.receive(bytes));
    this.child.on('error', error => this.fail(error));
    this.child.on('exit', () => this.fail(new Error('TypeScript language server stopped.')));
    this.ready = this.request('initialize', { processId: process.pid, rootUri: pathToFileURL(this.directory).href, capabilities: { textDocument: { completion: { completionItem: { snippetSupport: false } } } }, workspaceFolders: [{ uri: pathToFileURL(this.directory).href, name: room }] }).then(() => { this.send({ jsonrpc: '2.0', method: 'initialized', params: {} }); });
  }
  private send(message: object) {
    const body = Buffer.from(JSON.stringify(message));
    this.child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`); this.child.stdin.write(body);
  }
  private receive(bytes: Buffer) {
    this.buffer = Buffer.concat([this.buffer, bytes]);
    while (true) {
      const split = this.buffer.indexOf('\r\n\r\n'); if (split < 0) return;
      const header = this.buffer.subarray(0, split).toString('ascii');
      const length = Number(/(?:^|\r\n)Content-Length: (\d+)/i.exec(header)?.[1]);
      if (!Number.isInteger(length) || length < 0 || length > 4 * 1024 * 1024) { this.dispose(); return; }
      if (this.buffer.length < split + 4 + length) return;
      const message = JSON.parse(this.buffer.subarray(split + 4, split + 4 + length).toString('utf8'));
      this.buffer = this.buffer.subarray(split + 4 + length);
      if (typeof message.id === 'number' && !message.method) {
        const item = this.pending.get(message.id); if (!item) continue;
        this.pending.delete(message.id); clearTimeout(item.timer);
        message.error ? item.reject(new Error(message.error.message ?? 'Language request failed.')) : item.resolve(message.result);
      } else if (message.method && message.id !== undefined) {
        this.send({ jsonrpc: '2.0', id: message.id, result: message.method === 'workspace/configuration' ? [] : null });
      }
    }
  }
  private request(method: string, params: object): Promise<any> {
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Language server timed out.')); this.dispose(); }, 12000);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }
  private fail(error: Error) { for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(error); } this.pending.clear(); }
  async complete(path: string, text: string, offset: number, files: ReturnType<typeof workspaceSources>): Promise<Completion[]> {
    this.lastUsed = Date.now();
    await this.ready;
    for (const file of files) {
      if (file.kind !== 'file' || !supported.test(file.path)) continue;
      const target = join(this.directory, file.path); mkdirSync(resolve(target, '..'), { recursive: true });
      if (file.path !== path) writeFileSync(target, file.data);
    }
    const uri = pathToFileURL(join(this.directory, path)).href;
    const version = (this.opened.get(uri) ?? 0) + 1;
    this.opened.set(uri, version);
    if (version === 1) this.send({ jsonrpc: '2.0', method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: languageId(path), version, text } } });
    else this.send({ jsonrpc: '2.0', method: 'textDocument/didChange', params: { textDocument: { uri, version }, contentChanges: [{ text }] } });
    const result = await this.request('textDocument/completion', { textDocument: { uri }, position: position(text, offset), context: { triggerKind: 1 } });
    const items: any[] = Array.isArray(result) ? result : result?.items ?? [];
    const prefix = /[\w$]*$/.exec(text.slice(0, offset))?.[0] ?? '';
    return items.filter(item => typeof item.label === 'string' && item.label.length <= 120 && item.insertTextFormat !== 2 && (!prefix || item.label.toLowerCase().startsWith(prefix.toLowerCase()))).slice(0, 50).map(item => ({ label: item.label, insertText: typeof item.insertText === 'string' ? item.insertText : item.label, detail: typeof item.detail === 'string' ? item.detail.slice(0, 160) : undefined, kind: item.kind }));
  }
  dispose(): Promise<void> {
    if (this.disposing) return this.disposing;
    this.fail(new Error('Language session closed.'));
    this.disposing = new Promise(resolve => {
      const clean = () => { try { rmSync(this.directory, { recursive: true, force: true }); } catch { /* A locked Windows path can be cleared on next startup. */ } finally { resolve(); } };
      if (this.child.exitCode !== null || this.child.signalCode !== null) clean();
      else { this.child.once('exit', clean); this.child.kill(); }
    });
    return this.disposing;
  }
}

export class LanguageManager {
  private sessions = new Map<string, LanguageSession>();
  private queues = new Map<string, { tail: Promise<void>; count: number }>();
  constructor() { const timer = setInterval(() => { for (const [room, session] of this.sessions) if (!this.queues.has(room) && Date.now() - session.lastUsed > 120000) { void session.dispose(); this.sessions.delete(room); } }, 30000); timer.unref(); }
  async complete(room: string, path: string, text: string, offset: number, files: ReturnType<typeof workspaceSources>) {
    const prior = this.queues.get(room);
    if (prior && prior.count >= 16) throw new AccessError('Language suggestion queue is full. Retry shortly.', 429);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const ahead = prior?.tail ?? Promise.resolve();
    this.queues.set(room, { tail: ahead.then(() => gate), count: (prior?.count ?? 0) + 1 });
    await ahead;
    try {
      let session = this.sessions.get(room);
      if (!session) {
        if (this.sessions.size >= 2) {
          const idle = [...this.sessions].find(([name]) => !this.queues.has(name));
          if (idle) { await idle[1].dispose(); this.sessions.delete(idle[0]); }
          else throw new AccessError('Two language servers are already active. Retry shortly.', 429);
        }
        session = new LanguageSession(room); this.sessions.set(room, session);
      }
      try { return await session.complete(path, text, offset, files); }
      catch (error) { await session.dispose(); this.sessions.delete(room); throw error; }
    } finally {
      const current = this.queues.get(room)!;
      if (current.count === 1) this.queues.delete(room);
      else this.queues.set(room, { ...current, count: current.count - 1 });
      release();
    }
  }
  shutdown() { for (const session of this.sessions.values()) void session.dispose(); this.sessions.clear(); }
}

export async function languageRequest(request: IncomingMessage, response: ServerResponse, workspaces: WorkspaceStore, identities: IdentityStore | undefined, origins: Set<string>, manager: LanguageManager): Promise<boolean> {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  const match = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{2,47})\/language\/completions$/.exec(path);
  if (!match) return false;
  if (request.method !== 'POST') throw new AccessError('Unsupported language request.', 405);
  if (!identities) throw new AccessError('Sign in to use language suggestions.');
  if (!origins.has(request.headers.origin ?? '')) throw new AccessError('Local editor origin required.', 403);
  const actor = identities.fromCookie(request.headers.cookie), room = match[1]; identities.require(room, actor.id);
  if (!request.headers['content-type']?.startsWith('application/json')) throw new AccessError('JSON required.', 400);
  const parts: Buffer[] = []; let size = 0;
  for await (const part of request) { size += part.length; if (size > 120 * 1024) throw new AccessError('Language request too large.', 413); parts.push(Buffer.from(part)); }
  let body: any;
  try { body = JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { throw new AccessError('Invalid JSON.', 400); }
  if (!body || typeof body.fileId !== 'string' || typeof body.text !== 'string' || Buffer.byteLength(body.text) > 100 * 1024 || !Number.isInteger(body.offset) || body.offset < 0 || body.offset > body.text.length) throw new AccessError('Invalid language request.', 400);
  const files = workspaceSources(workspaces.exportSnapshot(room));
  const selected = files.find(file => file.id === body.fileId && file.kind === 'file' && supported.test(file.path));
  if (!selected) throw new AccessError('JavaScript or TypeScript source file not found.', 404);
  let suggestions: Completion[];
  try { suggestions = await manager.complete(room, selected.path, body.text, body.offset, files); }
  catch (error) { if (error instanceof AccessError) throw error; throw new AccessError('Language suggestions are temporarily unavailable.', 503); }
  identities.require(room, actor.id); response.end(JSON.stringify({ suggestions })); return true;
}
