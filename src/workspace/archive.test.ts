import { expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { workspaceZip, projectZip, archiveFilename, EXPORT_MAX_BYTES } from './archive';
import { initialTree, type Entry } from './files';
import { WorkspaceStore } from '../../server/workspaces';
import * as Y from 'yjs';

const file = (id: string, name: string, parentId: string | null = null): Entry => ({ id, name, parentId, kind: 'file', deleted: false });
it('exports UTF-8 text, nested and empty folders, empty files and prototype-like names without deleted text', () => {
  const entries: Entry[] = [file('main', 'main.ts'), { ...file('folder', 'src'), kind: 'folder' }, file('helper', 'hello.py', 'folder'), { ...file('empty', 'empty', 'folder'), kind: 'folder' }, file('blank', '__proto__'), { ...file('gone', 'deleted.ts'), deleted: true }];
  const snapshot = { entries, contents: { main: 'const x = 1;\r\n', helper: 'print("नमस्ते 🌍")\n', blank: '', gone: 'deleted secret' } };
  const before = JSON.stringify(snapshot);
  const zip = unzipSync(workspaceZip(snapshot));
  expect(Object.keys(zip).sort()).toEqual(['workspace/', 'workspace/__proto__', 'workspace/main.ts', 'workspace/src/', 'workspace/src/empty/', 'workspace/src/hello.py'].sort());
  expect(strFromU8(zip['workspace/main.ts'])).toBe(snapshot.contents.main);
  expect(strFromU8(zip['workspace/src/hello.py'])).toBe(snapshot.contents.helper);
  expect(zip['workspace/__proto__'].length).toBe(0);
  expect(JSON.stringify(snapshot)).toBe(before);
});

it('rejects traversal, absolute paths, cycles, invalid parents, duplicate paths and missing contents', () => {
  for (const name of ['../escape', '/absolute', 'a\\b', '..', 'CON']) expect(() => workspaceZip({ entries: [file('main', name)], contents: { main: '' } })).toThrow();
  const loop: Entry = { ...file('folder', 'loop', 'folder'), kind: 'folder' };
  for (const entries of [[loop], [file('main', 'main.ts', 'missing')], [file('main', 'a'), file('other', 'A')], [file('main', 'a'), file('main', 'b')]]) expect(() => workspaceZip({ entries, contents: { main: '', other: '' } })).toThrow();
  expect(() => workspaceZip({ entries: [file('main', 'a')], contents: {} })).toThrow('Missing');
  expect(() => workspaceZip({ entries: [file('main', 'a')], contents: { main: 'x'.repeat(EXPORT_MAX_BYTES + 1) } })).toThrow('8 MiB');
});

it('supports empty projects and produces safe download filenames independent of workspace names', () => {
  expect(Object.keys(unzipSync(workspaceZip({ entries: [], contents: {} })))).toEqual(['workspace/']);
  expect(archiveFilename('../../ Robot\r\n"/ Project')).toBe('coderoom-robot-project.zip');
  expect(archiveFilename('🌍')).toBe('coderoom-workspace.zip');
});

it('exports one top-level project with its nested files and empty folders', () => {
  const snapshot = { entries: [
    { ...file('project', 'react-app'), kind: 'folder' as const },
    { ...file('src', 'src', 'project'), kind: 'folder' as const },
    file('app', 'App.tsx', 'src'),
    { ...file('empty', 'empty', 'project'), kind: 'folder' as const },
    { ...file('other', 'node-app'), kind: 'folder' as const },
    file('server', 'server.js', 'other'),
  ], contents: { app: 'export default 1;', server: 'console.log("other")' } };
  const { name, bytes } = projectZip(snapshot, 'project');
  expect(name).toBe('react-app');
  const zip = unzipSync(bytes);
  expect(Object.keys(zip).sort()).toEqual(['react-app/', 'react-app/src/', 'react-app/src/App.tsx', 'react-app/empty/'].sort());
  expect(strFromU8(zip['react-app/src/App.tsx'])).toBe('export default 1;');
  expect(() => projectZip(snapshot, 'other-missing')).toThrow('top-level');
  expect(() => projectZip(snapshot, 'src')).toThrow('top-level');
});

it('reads the authoritative Yjs state of unopened shared files without changing identity or history', () => {
  const store = new WorkspaceStore();
  const second = '12345678-1234-1234-1234-123456789012';
  const room = store.import({ entries: [...initialTree().entries, file(second, 'unopened.ts')], contents: { main: 'start', [second]: 'never opened' } });
  const doc = new Y.Doc(); Y.applyUpdate(doc, store.loadDocument(room)!); doc.getText('code').insert(5, '\nlatest'); store.saveDocument(room, Y.encodeStateAsUpdate(doc));
  const state = store.loadDocument(room)!; const version = store.get(room).version;
  const zip = unzipSync(workspaceZip(store.exportSnapshot(room)));
  expect(strFromU8(zip['workspace/main.ts'])).toBe('start\nlatest');
  expect(strFromU8(zip['workspace/unopened.ts'])).toBe('never opened');
  expect(store.loadDocument(room)).toEqual(state); expect(store.get(room).version).toBe(version);
  expect(() => store.exportSnapshot('missing-room')).toThrow('not found'); doc.destroy();
});
