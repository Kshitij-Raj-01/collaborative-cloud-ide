import { expect, it } from 'vitest';
import { quickOpenFiles } from './quick-open';
import type { Entry } from './files';
const file = (id: string, name: string, parentId: string | null = null): Entry => ({ id, name, parentId, kind: 'file', deleted: false });
const folder = (id: string, name: string): Entry => ({ ...file(id, name), kind: 'folder' });

it('ranks exact names, prefixes, contained names then matching parent paths', () => {
  const entries = [folder('folder', 'app.ts'), file('path', 'other.js', 'folder'), file('contains', 'my-app.ts'), file('prefix', 'app.tsx'), file('exact', 'app.ts')];
  expect(quickOpenFiles(entries, 'APP.ts').map(item => item.id)).toEqual(['exact', 'prefix', 'contains', 'path']);
});
it('uses normalized case-insensitive literal path search and accepts Windows separators', () => {
  const entries = [folder('folder', 'Café'), file('id', 'A[1].ts', 'folder')];
  expect(quickOpenFiles(entries, 'cafe\u0301\\a[1]')).toEqual([{ id: 'id', name: 'A[1].ts', path: 'Café/A[1].ts' }]); expect(quickOpenFiles(entries, '.*')).toEqual([]);
});
it('keeps duplicate basenames distinct by full path and stable file identity', () => {
  const entries = [folder('src', 'src'), folder('lib', 'lib'), file('a', 'app.ts', 'src'), file('b', 'app.ts', 'lib')];
  expect(quickOpenFiles(entries, 'app').map(item => item.path)).toEqual(['lib/app.ts', 'src/app.ts']); entries[0].name = 'core'; expect(quickOpenFiles(entries, 'core/app')[0].id).toBe('a');
});
it('excludes deleted files and folders, sorts deterministically and never mutates metadata', () => {
  const entries = [file('z', 'z.ts'), folder('folder', 'folder'), { ...file('gone', 'deleted.ts'), deleted: true }, file('a', 'a.ts')]; const original = JSON.stringify(entries);
  expect(quickOpenFiles(entries, '  ').map(item => item.id)).toEqual(['a', 'z']); expect(quickOpenFiles(entries, 'missing')).toEqual([]); expect(JSON.stringify(entries)).toBe(original); expect(quickOpenFiles([], '')).toEqual([]);
});
