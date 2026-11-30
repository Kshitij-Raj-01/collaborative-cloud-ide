import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import { WorkspaceStore } from '../../server/workspaces';
import { WorkspaceStorage } from '../../server/storage';
import { initialTree, documentName } from './files';
import { validateSnapshot } from './snapshot';

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });
function storage() { const directory = mkdtempSync(join(tmpdir(), 'coderoom-test-')); directories.push(directory); return new WorkspaceStorage(directory); }

it('restores imported Yjs identities, later edits, metadata versions and tombstones from disk', () => {
  const disk = storage();
  let store = new WorkspaceStore(disk);
  const room = store.import({ entries: initialTree().entries, contents: { main: 'print("Hello World");' } });
  const original = new Y.Doc(); Y.applyUpdate(original, store.loadDocument(room)!);
  original.getText('code').insert(original.getText('code').length, '\n// edited');
  store.saveDocument(room, Y.encodeStateAsUpdate(original));
  let tree = store.mutate(room, 1, { type: 'rename', id: 'main', name: 'hello.py' });
  tree = store.mutate(room, tree.version, { type: 'create', parentId: null, name: 'deleted.txt', kind: 'file' });
  const removed = tree.entries.at(-1)!.id;
  store.mutate(room, tree.version, { type: 'delete', id: removed });
  store = new WorkspaceStore(new WorkspaceStorage(disk.directory));
  const restored = new Y.Doc(); Y.applyUpdate(restored, store.loadDocument(room)!);
  expect(restored.getText('code').toString()).toBe('print("Hello World");\n// edited');
  expect(Buffer.from(Y.encodeStateVector(restored))).toEqual(Buffer.from(Y.encodeStateVector(original)));
  expect(store.get(room).entries[0].name).toBe('hello.py');
  expect(store.get(room).version).toBe(4);
  expect(() => store.loadDocument(documentName(room, removed))).toThrow('deleted');
  original.destroy(); restored.destroy();
});

it('rejects malformed imports without creating any room or overwriting existing work', () => {
  const disk = storage(); const store = new WorkspaceStore(disk);
  const snapshot = { entries: initialTree().entries, contents: { main: 'safe' } };
  const room = store.import(snapshot);
  const before = readFileSync(join(disk.directory, `${room}.json`), 'utf8');
  for (const entries of [
    [{ ...snapshot.entries[0], id: '../escape' }],
    [{ ...snapshot.entries[0], parentId: 'missing' }],
    [snapshot.entries[0], snapshot.entries[0]],
    [{ ...snapshot.entries[0], name: '../outside' }],
  ]) expect(() => store.import({ ...snapshot, entries })).toThrow();
  expect(() => store.import({ ...snapshot, contents: { main: 'x'.repeat(100 * 1024 + 1) } })).toThrow('100 KiB');
  expect(disk.rooms()).toEqual([room]);
  expect(readFileSync(join(disk.directory, `${room}.json`), 'utf8')).toBe(before);
});

it('rejects folder cycles and permits an intentionally empty workspace', () => {
  const id = '12345678-1234-1234-1234-123456789012';
  expect(() => validateSnapshot({ entries: [{ id, parentId: id, name: 'loop', kind: 'folder', deleted: false }], contents: {} })).toThrow('hierarchy');
  expect(validateSnapshot({ entries: [], contents: {} }).tree.entries).toEqual([]);
});

it('refuses to silently reset corrupt storage and ignores unfinished temp writes', () => {
  const disk = storage();
  writeFileSync(join(disk.directory, 'room-a.json.tmp'), 'incomplete');
  expect(new WorkspaceStore(disk).trees.size).toBe(0);
  writeFileSync(join(disk.directory, 'room-a.json'), 'broken');
  expect(() => new WorkspaceStore(disk)).toThrow();
});

it('does not publish metadata or an imported room when its disk write fails', () => {
  const disk = storage(); const store = new WorkspaceStore(disk);
  store.get('existing-room');
  const write = vi.spyOn(disk, 'write').mockImplementation(() => { throw new Error('Simulated disk failure'); });
  expect(() => store.mutate('existing-room', 0, { type: 'rename', id: 'main', name: 'lost.ts' })).toThrow('disk failure');
  expect(store.get('existing-room').entries[0].name).toBe('main.ts');
  expect(store.get('existing-room').version).toBe(0);
  expect(() => store.rename('existing-room', 0, 'Should not persist')).toThrow('disk failure');
  expect(store.summary('existing-room').name).toBe('Untitled workspace');
  expect(() => store.import({ entries: initialTree().entries, contents: { main: 'safe' } })).toThrow('disk failure');
  expect(store.trees.size).toBe(1);
  write.mockRestore();
});

it('persists workspace names without changing room IDs or file histories and rejects stale renames', () => {
  const disk = storage(); let store = new WorkspaceStore(disk);
  const room = store.import({ entries: initialTree().entries, contents: { main: 'keep identities' } });
  const state = store.loadDocument(room)!;
  const first = store.summary(room);
  expect(first.fileCount).toBe(1);
  expect(first.nameVersion).toBe(0);
  const renamed = store.rename(room, 0, '  Robotics Dashboard  ');
  expect(renamed.name).toBe('Robotics Dashboard');
  expect(renamed.room).toBe(room);
  expect(store.get(room).version).toBe(1);
  expect(() => store.rename(room, 0, 'Stale title')).toThrow('Workspace changed');
  expect(() => store.rename('not-a-room', 0, 'No ghost room')).toThrow('not found');
  expect(() => store.rename(room, 1, '\n')).toThrow('1–80');
  expect(() => store.rename(room, 1, 'x'.repeat(81))).toThrow('1–80');
  store.saveDocument(room, state);
  store = new WorkspaceStore(new WorkspaceStorage(disk.directory));
  expect(store.list()).toEqual([expect.objectContaining({ room, name: 'Robotics Dashboard', nameVersion: 1, fileCount: 1 })]);
  expect(store.loadDocument(room)).toEqual(state);
  const record = JSON.parse(readFileSync(join(disk.directory, `${room}.json`), 'utf8'));
  delete record.metadata; // Existing pre-library data remains readable.
  writeFileSync(join(disk.directory, `${room}.json`), JSON.stringify(record));
  store = new WorkspaceStore(new WorkspaceStorage(disk.directory));
  expect(store.summary(room).name).toBe('Untitled workspace');
  expect(store.loadDocument(room)).toEqual(state);
});
