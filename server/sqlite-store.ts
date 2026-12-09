import { DatabaseSync } from 'node:sqlite';
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WorkspaceRecord } from './storage';

const roomFile = /^[a-z0-9][a-z0-9-]{2,47}\.json$/;
export class SqliteStore {
  readonly path: string;
  private readonly db: DatabaseSync;
  constructor(directory: string) {
    this.path = join(directory, '_coderoom.sqlite');
    const marker = join(directory, '_sqlite-migrated');
    if (!existsSync(this.path) && existsSync(marker)) throw new Error('CodeRoom database is missing. Restore a database backup; old JSON files may be stale.');
    if (existsSync(this.path) && lstatSync(this.path).isSymbolicLink()) throw new Error('CodeRoom database path cannot be a symbolic link.');
    this.db = new DatabaseSync(this.path, { timeout: 5000, defensive: true });
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;');
    const version = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (version !== 0 && version !== 1) throw new Error(`Unsupported CodeRoom database version ${version}.`);
    if (version === 0 && readdirSync(directory).some(name => name.startsWith('_active-') && name.endsWith('.lock'))) throw new Error('Stop all CodeRoom servers before migrating JSON data to SQLite.');
    if (version === 0) this.transaction(() => {
      // A second server may have finished migration while we waited for the
      // write lock. Recheck after BEGIN IMMEDIATE before creating tables.
      const lockedVersion = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
      if (lockedVersion === 1) return;
      if (lockedVersion !== 0) throw new Error(`Unsupported CodeRoom database version ${lockedVersion}.`);
      this.db.exec('CREATE TABLE workspaces (room TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT; CREATE TABLE identity (key TEXT PRIMARY KEY, state TEXT NOT NULL) STRICT;');
      const insert = this.db.prepare('INSERT INTO workspaces (room, record) VALUES (?, ?)');
      for (const name of readdirSync(directory).filter(value => roomFile.test(value))) {
        const record = readFileSync(join(directory, name), 'utf8');
        const parsed = JSON.parse(record);
        if (!parsed.tree || !Array.isArray(parsed.tree.entries) || !parsed.documents) throw new Error(`Invalid workspace during database migration: ${name}`);
        insert.run(name.slice(0, -5), record);
      }
      const identityPath = join(directory, '_identity.json');
      if (existsSync(identityPath)) {
        const state = readFileSync(identityPath, 'utf8'), parsed = JSON.parse(state);
        if (parsed.version !== 1 || !Array.isArray(parsed.users) || !parsed.workspaces) throw new Error('Invalid account data during database migration.');
        this.db.prepare('INSERT INTO identity (key, state) VALUES (?, ?)').run('main', state);
      }
      this.db.exec('PRAGMA user_version=1');
    });
    if (!existsSync(marker)) try { writeFileSync(marker, '1', { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')) throw error; }
  }
  transaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = action(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  rooms(): string[] { return (this.db.prepare('SELECT room FROM workspaces ORDER BY room').all() as { room: string }[]).map(item => item.room); }
  has(room: string): boolean { return !!this.db.prepare('SELECT 1 FROM workspaces WHERE room = ?').get(room); }
  read(room: string): WorkspaceRecord {
    const row = this.db.prepare('SELECT record FROM workspaces WHERE room = ?').get(room) as { record: string } | undefined;
    if (!row) throw Object.assign(new Error(`Workspace ${room} not found.`), { code: 'ENOENT' });
    return JSON.parse(row.record);
  }
  write(room: string, record: WorkspaceRecord) {
    this.db.prepare('INSERT INTO workspaces (room, record) VALUES (?, ?) ON CONFLICT(room) DO UPDATE SET record = excluded.record').run(room, JSON.stringify(record));
  }
  readIdentity(): string | undefined { return (this.db.prepare("SELECT state FROM identity WHERE key = 'main'").get() as { state: string } | undefined)?.state; }
  writeIdentity(state: string) { this.transaction(() => this.db.prepare("INSERT INTO identity (key, state) VALUES ('main', ?) ON CONFLICT(key) DO UPDATE SET state = excluded.state").run(state)); }
  close() { this.db.close(); }
}
