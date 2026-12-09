import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import { WorkspaceStorage } from '../../server/storage';
import { WorkspaceStore } from '../../server/workspaces';
import { IdentityStore } from '../../server/identity';

const directories: string[] = [];
afterEach(() => { for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true }); });

it('migrates saved rooms and accounts into SQLite, then merges edits from two connections', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'coderoom-sqlite-')); directories.push(directory);
  const file = new WorkspaceStorage(directory), original = new WorkspaceStore(file);
  const room = original.import({ entries: [{ id: 'main', name: 'main.ts', parentId: null, kind: 'file', deleted: false }], contents: { main: 'base' } });
  const accounts = new IdentityStore(join(directory, '_identity.json'), [room]);
  const registered = await accounts.register('owner@example.test', 'a strong test password');
  const firstStorage = new WorkspaceStorage(directory, true, true), secondStorage = new WorkspaceStorage(directory, true, true);
  try {
    const first = new WorkspaceStore(firstStorage), second = new WorkspaceStore(secondStorage);
    const migrated = new IdentityStore(join(directory, '_identity.json'), [], firstStorage);
    expect(migrated.fromCookie(`coderoom_session=${registered.token}`).id).toBe(registered.user.id);
    expect(first.exportSnapshot(room).contents.main).toBe('base');
    const a = new Y.Doc(), b = new Y.Doc();
    Y.applyUpdate(a, first.loadDocument(room)!); Y.applyUpdate(b, second.loadDocument(room)!);
    a.getText('code').insert(0, 'A'); b.getText('code').insert(4, 'B');
    first.saveDocument(room, Y.encodeStateAsUpdate(a)); second.saveDocument(room, Y.encodeStateAsUpdate(b));
    expect(new WorkspaceStore(firstStorage).exportSnapshot(room).contents.main).toBe('AbaseB');
    a.destroy(); b.destroy();
  } finally { firstStorage.close(); secondStorage.close(); }
});
