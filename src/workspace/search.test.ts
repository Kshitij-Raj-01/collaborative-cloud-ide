import { expect, it } from 'vitest';
import { searchWorkspace, sourceDigest, SEARCH_LIMIT } from './search';
import type { WorkspaceSnapshot } from './snapshot';
const snapshot = (): WorkspaceSnapshot => ({ entries: [{ id: 'main', name: 'z.ts', parentId: null, kind: 'file', deleted: false }, { id: 'folder', name: 'src', parentId: null, kind: 'folder', deleted: false }, { id: 'other', name: 'a.ts', parentId: 'folder', kind: 'file', deleted: false }, { id: 'gone', name: 'gone.ts', parentId: null, kind: 'file', deleted: true }], contents: { main: 'foo 😀 foo', other: 'intro\nfoo foo\ntail', gone: 'foo secret' } });
it('searches all live files with deterministic paths, UTF-16 ranges and exact source fingerprints', async () => {
  const source = snapshot(); const result = await searchWorkspace(source, 'foo'); expect(result.fileCount).toBe(2); expect(result.matches.map(item => [item.path, item.line, item.column])).toEqual([['src/a.ts', 2, 1], ['src/a.ts', 2, 5], ['z.ts', 1, 1], ['z.ts', 1, 8]]);
  for (const hit of result.matches) { expect(source.contents[hit.fileId].slice(hit.start, hit.end)).toBe('foo'); expect(hit.sourceHash).toBe(await sourceDigest(source.contents[hit.fileId])); } expect(result.truncated).toBe(false);
});
it('uses case-sensitive literal, non-overlapping matching and bounds previews around long-line hits', async () => {
  const source = snapshot(); source.contents.main = 'a.b A.B a.b'; expect((await searchWorkspace(source, 'a.b')).matches).toHaveLength(2); source.contents.main = 'a'.repeat(1000) + '<script>needle</script>' + 'z'.repeat(1000); const result = await searchWorkspace(source, 'needle'); expect(result.matches[0].preview).toContain('<script>needle</script>'); expect(result.matches[0].preview.length).toBeLessThanOrEqual(202); source.contents.main = 'aaaa'; expect((await searchWorkspace(source, 'aa')).matches).toHaveLength(2);
});
it('caps results and distinguishes exactly the limit from truncated output', async () => {
  const source = snapshot(); source.contents.other = ''; source.contents.main = 'x'.repeat(SEARCH_LIMIT); expect((await searchWorkspace(source, 'x')).truncated).toBe(false); source.contents.main += 'x'; const result = await searchWorkspace(source, 'x'); expect(result.truncated).toBe(true); expect(result.matches).toHaveLength(SEARCH_LIMIT);
});
it('rejects invalid queries and invalid sources without mutating the input', async () => {
  const source = snapshot(); const original = JSON.stringify(source); for (const query of ['', 'x'.repeat(257), 'a\nb', 'a\0b']) await expect(searchWorkspace(source, query)).rejects.toThrow('1–256'); expect(JSON.stringify(source)).toBe(original); source.entries[0].name = '../escape'; await expect(searchWorkspace(source, 'foo')).rejects.toThrow();
});
it('captures all file strings before asynchronous hashing and handles an empty workspace', async () => {
  const source = snapshot(); const pending = searchWorkspace(source, 'foo'); source.contents.main = 'modified after capture'; const result = await pending; expect(result.matches.filter(item => item.fileId === 'main')).toHaveLength(2); expect(result.matches.find(item => item.fileId === 'main')!.sourceHash).toBe(await sourceDigest('foo 😀 foo')); expect((await searchWorkspace({ entries: [], contents: {} }, 'x')).matches).toEqual([]);
});
