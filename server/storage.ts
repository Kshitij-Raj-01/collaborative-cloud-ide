import { mkdirSync, readFileSync, readdirSync, writeFileSync, renameSync, openSync, closeSync, unlinkSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import * as Y from 'yjs';
import type { FileTree } from '../src/workspace/files';
import type { WorkspaceMetadata } from '../src/workspace/catalog';
import { SqliteStore } from './sqlite-store';

export type WorkspaceRecord = { tree: FileTree; documents: Record<string, string>; metadata?: WorkspaceMetadata };

// Shared mode requires the same filesystem on both local processes. The lock
// serializes room replacements; Yjs state merges keep a document update from
// one process from being lost under a concurrent snapshot write.
export class WorkspaceStorage {
  readonly directory: string;
  readonly shared: boolean;
  readonly database?: SqliteStore;
  constructor(directory: string, shared = false, sqlite = false) {
    this.directory = resolve(directory);
    mkdirSync(this.directory, { recursive: true });
    this.shared = shared || sqlite;
    if (sqlite) this.database = new SqliteStore(this.directory);
  }
  rooms(): string[] {
    if (this.database) return this.database.rooms();
    return readdirSync(this.directory).filter(name => /^[a-z0-9][a-z0-9-]{2,47}\.json$/.test(name)).map(name => name.slice(0, -5));
  }
  read(room: string): WorkspaceRecord {
    this.path(room);
    if (this.database) return this.database.read(room);
    return JSON.parse(readFileSync(this.path(room), 'utf8'));
  }
  private locked<T>(room: string, action: () => T): T {
    const lock = `${this.path(room)}.lock`;
    const deadline = Date.now() + 5000;
    let descriptor: number;
    for (;;) {
      try { descriptor = openSync(lock, 'wx', 0o600); break; }
      catch (error) {
        if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')) throw error;
        if (Date.now() >= deadline) throw new Error(`Workspace ${room} is locked. Stop both servers and inspect the lock file before retrying.`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
    try { return action(); }
    finally { closeSync(descriptor); unlinkSync(lock); }
  }
  private replace(room: string, record: WorkspaceRecord) {
    if (this.database) { this.database.write(room, record); return; }
    const target = this.path(room);
    // flush asks Node to fsync the completed file before replacing the old one.
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(record), { encoding: 'utf8', flush: true });
      // Windows may briefly deny replacement while a reader or file scanner
      // holds the old file. Keep the old record intact and retry the same temp.
      for (let attempt = 0; ; attempt++) {
        try { renameSync(temporary, target); break; }
        catch (error) {
          const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
          if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EACCES') || attempt >= 19) throw error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        }
      }
    }
    finally { if (existsSync(temporary)) unlinkSync(temporary); }
  }
  write(room: string, record: WorkspaceRecord): WorkspaceRecord {
    if (!this.shared) { this.replace(room, record); return record; }
    const action = () => {
      const prior = this.database ? this.database.has(room) ? this.read(room) : undefined : existsSync(this.path(room)) ? this.read(room) : undefined;
      const documents = { ...prior?.documents, ...record.documents };
      for (const [id, incoming] of Object.entries(record.documents)) if (prior?.documents[id]) {
        documents[id] = Buffer.from(Y.mergeUpdates([Buffer.from(prior.documents[id], 'base64'), Buffer.from(incoming, 'base64')])).toString('base64');
      }
      const merged = { ...record, documents };
      this.replace(room, merged); return merged;
    };
    return this.database ? this.database.transaction(action) : this.locked(room, action);
  }
  writeDocument(room: string, fileId: string, state: Uint8Array): WorkspaceRecord {
    const action = () => {
      const prior = this.read(room);
      if (!prior.tree.entries.some(entry => entry.id === fileId && entry.kind === 'file' && !entry.deleted)) throw new Error('Document was deleted before it could be saved.');
      const older = prior.documents[fileId];
      const merged = older ? Y.mergeUpdates([Buffer.from(older, 'base64'), state]) : state;
      const record = { ...prior, documents: { ...prior.documents, [fileId]: Buffer.from(merged).toString('base64') }, metadata: prior.metadata ? { ...prior.metadata, updatedAt: new Date().toISOString() } : undefined };
      this.replace(room, record); return record;
    };
    return this.database ? this.database.transaction(action) : this.locked(room, action);
  }
  readIdentity() { return this.database?.readIdentity(); }
  writeIdentity(state: string) { if (!this.database) throw new Error('Database mode is not enabled.'); this.database.writeIdentity(state); }
  close() { this.database?.close(); }
  private path(room: string) {
    if (!/^[a-z0-9][a-z0-9-]{2,47}$/.test(room)) throw new Error('Invalid room name.');
    return join(this.directory, `${room}.json`);
  }
}
