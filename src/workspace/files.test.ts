import { describe, expect, it } from 'vitest';
import { applyFileOperation, documentName, entryPath, initialTree, languageFor, validateName } from './files';
import { WorkspaceStore } from '../../server/workspaces';

it('preserves IDs and parent identity through file and folder rename', () => {
  let tree = applyFileOperation(initialTree(), { type: 'create', name: 'src', kind: 'folder', parentId: null }, 'folder');
  tree = applyFileOperation(tree, { type: 'create', name: 'app.ts', kind: 'file', parentId: 'folder' }, 'file');
  tree = applyFileOperation(tree, { type: 'rename', id: 'folder', name: 'lib' }, 'unused');
  tree = applyFileOperation(tree, { type: 'rename', id: 'file', name: 'index.ts' }, 'unused');
  expect(entryPath(tree.entries, 'file')).toBe('lib/index.ts');
  expect(tree.entries.find(entry => entry.id === 'file')?.parentId).toBe('folder');
});

it('rejects duplicate sibling names across kinds but allows separate folders', () => {
  let tree = applyFileOperation(initialTree(), { type: 'create', name: 'src', kind: 'folder', parentId: null }, 'folder');
  expect(() => applyFileOperation(tree, { type: 'create', name: 'MAIN.TS', kind: 'folder', parentId: null }, 'duplicate')).toThrow('already exists');
  tree = applyFileOperation(tree, { type: 'create', name: 'main.ts', kind: 'file', parentId: 'folder' }, 'other');
  expect(tree.entries).toHaveLength(3);
});

it('rejects traversal and reserved names', () => {
  for (const name of ['..', '.', '../escape', 'a/b', 'a\\b', 'CON', 'LPT1.txt', 'nul.json', 'trailing.', ' white', 'x\u0000y']) expect(() => validateName(name)).toThrow();
  expect(validateName('नमस्ते.ts')).toBe('नमस्ते.ts');
});

it('tombstones deleted files and rejects stale parents without mutating input', () => {
  const first = initialTree();
  const next = applyFileOperation(first, { type: 'delete', id: 'main' }, 'unused');
  expect(first.entries[0].deleted).toBe(false);
  expect(next.entries[0].deleted).toBe(true);
  expect(() => applyFileOperation(next, { type: 'rename', id: 'main', name: 'restored.ts' }, 'unused')).toThrow('no longer');
  expect(() => applyFileOperation(next, { type: 'create', kind: 'file', name: 'a', parentId: 'missing' }, 'new')).toThrow('destination');
});

it('does not recursively delete nonempty folders', () => {
  let tree = applyFileOperation(initialTree(), { type: 'create', name: 'src', kind: 'folder', parentId: null }, 'folder');
  tree = applyFileOperation(tree, { type: 'create', name: 'index.ts', kind: 'file', parentId: 'folder' }, 'file');
  expect(() => applyFileOperation(tree, { type: 'delete', id: 'folder' }, 'unused')).toThrow('contents');
});

it('serializes optimistic metadata changes and rejects document access after deletion', () => {
  const store = new WorkspaceStore();
  const first = store.get('test-room');
  const next = store.mutate('test-room', first.version, { type: 'rename', id: 'main', name: 'index.ts' });
  expect(() => store.mutate('test-room', first.version, { type: 'rename', id: 'main', name: 'other.ts' })).toThrow('Workspace changed');
  expect(() => store.resolveDocument('test-room~main')).toThrow('Invalid document');
  expect(store.resolveDocument('test-room')).toEqual({ room: 'test-room', fileId: 'main' });
  store.mutate('test-room', next.version, { type: 'delete', id: 'main' });
  expect(() => store.resolveDocument('test-room')).toThrow('deleted');
});

it('keeps new document identity independent of its path', () => {
  expect(documentName('test-room', 'main')).toBe('test-room');
  expect(documentName('test-room', 'file-id')).toBe('test-room~file-id');
  expect(languageFor('app.tsx')).toBe('TypeScript JSX');
  expect(languageFor('NOTES')).toBe('Plain text');
});
