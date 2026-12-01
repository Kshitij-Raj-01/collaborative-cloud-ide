import { expect, it } from 'vitest';
import { previewSource, PREVIEW_MAX_BYTES } from './preview';
import type { WorkspaceSnapshot } from './snapshot';
const snapshot = (): WorkspaceSnapshot => ({ entries: [
  { id: 'folder', name: 'pages', kind: 'folder', parentId: null, deleted: false },
  { id: 'main', name: 'index.html', kind: 'file', parentId: 'folder', deleted: false },
  { id: 'css', name: 'style.css', kind: 'file', parentId: null, deleted: false },
  { id: 'secret', name: 'server.ts', kind: 'file', parentId: null, deleted: false },
], contents: { main: '<h1>Hello</h1>', css: 'h1 { color: red; }', secret: 'server-only example' } });
it('selects HTML and local CSS without including unrelated source files', () => {
  const result = previewSource(snapshot(), 'main');
  expect(result).toEqual({ path: 'pages/index.html', html: '<h1>Hello</h1>', stylesheets: [{ path: 'style.css', text: 'h1 { color: red; }' }] });
});
it('rejects unsupported, missing and deleted selections and invalid source paths', () => {
  const source = snapshot();
  expect(() => previewSource(source, 'secret')).toThrow('HTML');
  expect(() => previewSource(source, 'absent')).toThrow('HTML');
  source.entries[1].deleted = true; expect(() => previewSource(source, 'main')).toThrow('HTML');
  source.entries[1].deleted = false; source.entries[1].name = '../escape.html'; expect(() => previewSource(source, 'main')).toThrow();
});
it('bounds UTF-8 preview payloads and omits deleted stylesheets', () => {
  const source = snapshot(); source.contents.css = '🌍'.repeat(PREVIEW_MAX_BYTES / 4);
  expect(() => previewSource(source, 'main')).toThrow('512 KiB');
  source.entries[2].deleted = true;
  expect(previewSource(source, 'main').stylesheets).toEqual([]);
});
