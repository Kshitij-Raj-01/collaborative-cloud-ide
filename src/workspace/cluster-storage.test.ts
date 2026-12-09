import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import { WorkspaceStorage } from '../../server/storage';
import { WorkspaceStore } from '../../server/workspaces';

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

it('merges concurrent Yjs snapshots from two processes without losing a tree change', () => {
  const directory = mkdtempSync(join(tmpdir(), 'coderoom-cluster-')); directories.push(directory);
  const first = new WorkspaceStore(new WorkspaceStorage(directory, true));
  const room = first.import({ entries: [{ id: 'main', name: 'main.ts', parentId: null, kind: 'file', deleted: false }], contents: { main: 'base' } });
  const second = new WorkspaceStore(new WorkspaceStorage(directory, true));
  const a = new Y.Doc(), b = new Y.Doc();
  Y.applyUpdate(a, first.loadDocument(room)!); Y.applyUpdate(b, second.loadDocument(room)!);
  a.getText('code').insert(0, 'A'); b.getText('code').insert(4, 'B');
  first.saveDocument(room, Y.encodeStateAsUpdate(a));
  first.mutate(room, first.get(room).version, { type: 'create', parentId: null, name: 'other.ts', kind: 'file' });
  second.saveDocument(room, Y.encodeStateAsUpdate(b));
  const restarted = new WorkspaceStore(new WorkspaceStorage(directory, true));
  expect(restarted.exportSnapshot(room).contents.main).toBe('AbaseB');
  expect(restarted.get(room).entries.some(item => item.name === 'other.ts')).toBe(true);
  expect(readFileSync(join(directory, `${room}.json`), 'utf8')).toContain('other.ts');
  a.destroy(); b.destroy();
});
