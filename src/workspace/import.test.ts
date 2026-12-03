import { expect, it } from 'vitest';
import { Zip, ZipDeflate, strToU8, zipSync, type Zippable } from 'fflate';
import { readProjectZip, planProjectImport, IMPORT_MAX_BYTES } from './import';
import { initialTree, entryPath, applyFileOperation } from './files';
import { workspaceZip } from './archive';

function zip(files: Record<string, string>, level: 0 | 6 = 6) {
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])), { level });
}
function mutate(bytes: Uint8Array, edit: (view: DataView, central: number) => void) {
  const output = bytes.slice(); const view = new DataView(output.buffer);
  edit(view, view.getUint32(output.length - 6, true)); return output;
}

it('imports stored/Deflate text, Unicode names, empty files/folders and normalizes newlines', () => {
  for (const level of [0, 6] as const) {
    expect(readProjectZip(zip({ 'src/नमस्ते.ts': 'hello 🌍\r\nnext\rline', 'empty/': '', 'blank.txt': '' }, level))).toEqual([
      { path: 'src/नमस्ते.ts', kind: 'file', text: 'hello 🌍\nnext\nline' },
      { path: 'empty', kind: 'folder', text: '' }, { path: 'blank.txt', kind: 'file', text: '' },
    ]);
  }
});
it('accepts streaming ZIP data descriptors and verifies their metadata', () => {
  const chunks: Uint8Array[] = [];
  const stream = new Zip((error, data) => { if (error) throw error; chunks.push(data); });
  const file = new ZipDeflate('main.ts'); stream.add(file); file.push(strToU8('console.log(123);'), true); stream.end();
  const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0)); let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  expect(readProjectZip(bytes)[0].text).toBe('console.log(123);');
  const corrupted = bytes.slice(); const view = new DataView(corrupted.buffer);
  const central = view.getUint32(corrupted.length - 6, true); corrupted[central - 1] ^= 1;
  expect(() => readProjectZip(corrupted)).toThrow();
});
it('round trips the existing source ZIP without interpreting HTML or prototype-like names', () => {
  const project = readProjectZip(workspaceZip({ entries: initialTree().entries, contents: { main: '<script>alert(1)</script>' } }));
  const next = planProjectImport(initialTree(), { main: 'unsaved' }, project, 'copy');
  const importedFile = next.tree.entries.find(entry => entryPath(next.tree.entries, entry.id) === 'copy/workspace/main.ts')!;
  expect(next.contents[importedFile.id]).toBe('<script>alert(1)</script>');
  expect(next.contents.main).toBe('unsaved');
  expect(readProjectZip(zip({ '__proto__/constructor.txt': 'safe' }))[0].path).toBe('__proto__/constructor.txt');
});
it('rejects traversal, absolute, drive, backslash, reserved, empty and case/Unicode duplicate paths', () => {
  for (const path of ['../escape.ts', '/abs.ts', 'C:/a.ts', 'a\\b.ts', 'a//b.ts', 'a/./b.ts', 'CON', 'a./b', 'a/../b']) expect(() => readProjectZip(zip({ [path]: '' }))).toThrow();
  for (const paths of [['A.ts', 'a.ts'], ['é.ts', 'e\u0301.ts']]) expect(() => readProjectZip(zip(Object.fromEntries(paths.map(path => [path, '']))))).toThrow('colliding');
});
it('rejects binary, invalid UTF-8, large archives/files/expanded totals and excessive entries', () => {
  expect(() => readProjectZip(zip({ 'asset.bin': '\u0000ABC' }))).toThrow('text only');
  expect(() => readProjectZip(zipSync({ 'bad.txt': new Uint8Array([0xc0, 0xaf]) }))).toThrow();
  expect(() => readProjectZip(new Uint8Array(IMPORT_MAX_BYTES + 1))).toThrow('2 MiB');
  expect(() => readProjectZip(zip({ 'huge.txt': 'a'.repeat(100 * 1024 + 1) }))).toThrow('100 KiB');
  expect(() => readProjectZip(zip(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`${i}.txt`, 'a'.repeat(100 * 1024)]))))).toThrow('2 MiB');
  expect(() => readProjectZip(zip(Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`${i}`, '']))))).toThrow();
});
it('rejects corrupt checksums, forged expansion sizes, truncation, encryption, symlinks and unsupported methods', () => {
  const bytes = zip({ 'main.ts': 'a'.repeat(40000) });
  expect(() => readProjectZip(mutate(bytes, (v, c) => { v.setUint32(c + 16, 0, true); v.setUint32(14, 0, true); }))).toThrow('checksum');
  expect(() => readProjectZip(mutate(bytes, (v, c) => { v.setUint32(c + 24, 1, true); v.setUint32(22, 1, true); }))).toThrow('declared size');
  for (const edit of [
    (v: DataView, c: number) => v.setUint16(c + 8, 1, true),
    (v: DataView, c: number) => v.setUint32(c + 38, (0xa1ff << 16) >>> 0, true),
    (v: DataView, c: number) => v.setUint16(c + 10, 99, true),
    (v: DataView, c: number) => v.setUint32(c + 42, 0xffffffff, true),
    (v: DataView, c: number) => v.setUint32(c + 20, 0xffffffff, true),
    (v: DataView, c: number) => v.setUint16(c + 34, 1, true),
  ]) expect(() => readProjectZip(mutate(bytes, edit))).toThrow();
  for (const short of [bytes.slice(0, 8), bytes.slice(0, -1), new Uint8Array(22)]) expect(() => readProjectZip(short)).toThrow();
});
it('plans one atomic metadata version with inferred parents and fresh IDs without changing existing inputs', () => {
  const tree = initialTree(); const contents = { main: 'unsaved existing' }; const before = JSON.stringify({ tree, contents });
  const next = planProjectImport(tree, contents, readProjectZip(zip({ 'src/deep/a.ts': 'A', 'src/': '', 'empty/': '' })), 'project');
  expect(JSON.stringify({ tree, contents })).toBe(before); expect(next.tree.version).toBe(tree.version + 1);
  expect(next.tree.entries[0]).toEqual(tree.entries[0]); expect(next.contents.main).toBe(contents.main);
  expect(next.tree.entries.map(entry => entryPath(next.tree.entries, entry.id))).toEqual(['main.ts', 'project', 'project/src', 'project/src/deep', 'project/src/deep/a.ts', 'project/empty']);
  expect(next.imported).toEqual({ [next.tree.entries[4].id]: 'A' });
  const again = planProjectImport(tree, contents, readProjectZip(zip({ 'a.ts': '' })), 'project');
  expect(again.folderId).not.toBe(next.folderId);
});
it('refuses existing destinations, conflicting inferred parents and combined limits without partial mutations', () => {
  const tree = initialTree(); const before = JSON.stringify(tree);
  const project = readProjectZip(zip({ 'a.ts': '' }));
  expect(() => planProjectImport(tree, { main: '' }, project, 'MAIN.TS')).toThrow('already exists');
  const conflicts: Record<string, string>[] = [{ src: '', 'src/a.ts': '' }, { 'Src/a.ts': '', 'src/b.ts': '' }];
  for (const files of conflicts) expect(() => planProjectImport(tree, { main: '' }, readProjectZip(zip(files)), 'project')).toThrow('conflicting');
  const zippable: Zippable = {}; for (let i = 0; i < 63; i++) zippable[`a${i}.ts`] = new Uint8Array(0);
  expect(() => planProjectImport(tree, { main: '' }, readProjectZip(zipSync(zippable)), 'project')).toThrow('64 entries');
  let withDeleted = applyFileOperation(tree, { type: 'create', kind: 'file', name: 'gone', parentId: null }, crypto.randomUUID());
  withDeleted = applyFileOperation(withDeleted, { type: 'delete', id: withDeleted.entries[1].id }, 'unused');
  const next = planProjectImport(withDeleted, { main: '' }, project, 'new'); expect(next.tree.entries[1].deleted).toBe(true);
  expect(JSON.stringify(tree)).toBe(before);
});
it('enforces the combined sharing budget before publishing imported entries', () => {
  let tree = initialTree(); const contents: Record<string, string> = { main: 'a'.repeat(100 * 1024) };
  for (let i = 0; i < 19; i++) {
    const id = crypto.randomUUID(); tree = applyFileOperation(tree, { type: 'create', kind: 'file', parentId: null, name: `${i}.txt` }, id); contents[id] = contents.main;
  }
  const before = JSON.stringify(tree);
  expect(() => planProjectImport(tree, contents, [{ path: 'extra.txt', kind: 'file', text: contents.main }], 'project')).toThrow('2 MiB');
  expect(JSON.stringify(tree)).toBe(before);
});
