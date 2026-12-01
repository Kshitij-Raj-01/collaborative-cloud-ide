import { mkdirSync, readFileSync, readdirSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FileTree } from '../src/workspace/files';
import type { WorkspaceMetadata } from '../src/workspace/catalog';

export type WorkspaceRecord = { tree: FileTree; documents: Record<string, string>; metadata?: WorkspaceMetadata };

// One process owns this directory. A complete replacement keeps tree and text
// in the same snapshot; a failed write never publishes half an imported room.
export class WorkspaceStorage {
  readonly directory: string;
  constructor(directory: string) {
    this.directory = resolve(directory);
    mkdirSync(this.directory, { recursive: true });
  }
  rooms(): string[] {
    return readdirSync(this.directory).filter(name => /^[a-z0-9][a-z0-9-]{2,47}\.json$/.test(name)).map(name => name.slice(0, -5));
  }
  read(room: string): WorkspaceRecord {
    return JSON.parse(readFileSync(this.path(room), 'utf8'));
  }
  write(room: string, record: WorkspaceRecord) {
    const target = this.path(room);
    // flush asks Node to fsync the completed file before replacing the old one.
    writeFileSync(`${target}.tmp`, JSON.stringify(record), { encoding: 'utf8', flush: true });
    renameSync(`${target}.tmp`, target);
  }
  private path(room: string) {
    if (!/^[a-z0-9][a-z0-9-]{2,47}$/.test(room)) throw new Error('Invalid room name.');
    return join(this.directory, `${room}.json`);
  }
}
