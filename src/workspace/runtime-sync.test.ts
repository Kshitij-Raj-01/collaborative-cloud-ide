import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { runtimeMerge } from './runtime-sync';
import { runtimeSnapshot } from '../../server/runtime-files';
import type { WorkspaceStorage } from '../../server/storage';
import { WorkspaceStore } from '../../server/workspaces';
import { EditorDocument } from '../editor/document';
import type { WorkspaceSnapshot } from './snapshot';
const base = (): WorkspaceSnapshot => ({ entries: [{ id: 'main', parentId: null, name: 'main.ts', kind: 'file', deleted: false }], contents: { main: 'alpha\nbeta' } });
const snap = (items: { path: string; kind?: string; text?: string }[], prior = base()) => runtimeSnapshot(items.map(item => ({ kind: 'file', text: '', ...item })), prior);
it('plans safe modifications, additions and deletions while preserving editor-only changes', () => {
  const original = snap([{ path: 'main.ts', text: 'base' }, { path: 'old.txt', text: 'old' }, { path: 'keep.txt', text: 'keep' }]);
  const incoming = snap([{ path: 'main.ts', text: 'formatted' }, { path: 'new.txt', text: 'new' }, { path: 'keep.txt', text: 'keep' }], original);
  const current = snap([{ path: 'main.ts', text: 'base' }, { path: 'old.txt', text: 'old' }, { path: 'keep.txt', text: 'peer' }], original);
  const plan = runtimeMerge(original, incoming, current); expect(plan.conflicts).toBe(false); expect(plan.files.get('keep.txt')?.text).toBe('peer'); expect(plan.files.has('old.txt')).toBe(false); expect(plan.files.get('new.txt')?.text).toBe('new');
  expect(plan.changes.map(item => [item.path,item.action])).toEqual([['main.ts','modify'],['new.txt','create'],['old.txt','delete']]);
});
it('blocks simultaneous content, path identity, folder-child and case-collision changes', () => {
  const original = base(), incoming = snap([{ path: 'main.ts', text: 'runtime' }]);
  expect(runtimeMerge(original, incoming, snap([{ path: 'main.ts', text: 'editor' }])).conflicts).toBe(true);
  expect(runtimeMerge(original, snap([]), snap([{ path: 'main.ts', text: 'editor' }])).conflicts).toBe(true);
  const replacement = snap([{ path: 'main.ts', text: original.contents.main }], { entries: [], contents: {} });
  expect(runtimeMerge(original,incoming,replacement).conflicts).toBe(true);
  const folders = snap([{ path: 'lib', kind: 'folder' }, { path: 'lib/a.txt', text: 'a' }]);
  const changed = snap([{ path: 'lib', kind: 'folder' }, { path: 'lib/a.txt', text: 'a' }, { path: 'lib/peer.txt', text: 'peer' }], folders);
  expect(runtimeMerge(folders,snap([]),changed).conflicts).toBe(true);
  const empty = snap([]); expect(runtimeMerge(empty,snap([{path:'A.txt',text:'a'}]),snap([{path:'a.txt',text:'b'}])).conflicts).toBe(true);
  expect(runtimeMerge(original,incoming,incoming).conflicts).toBe(false);
});
it('rejects unsafe names, binary data, invalid hierarchy, count/size limits and normalizes CRLF', () => {
  for(const path of ['../secret','/root','a//b','a\\b','CON','a/../b','e\u0301.txt']) expect(()=>snap([{path,text:'a'}])).toThrow();
  expect(()=>snap([{path:'a',text:'x\0y'}])).toThrow(); expect(()=>snap([{path:'a',text:'x'.repeat(102401)}])).toThrow();
  expect(()=>snap(Array.from({length:65},(_,i)=>({path:`${i}.txt`,text:''})))).toThrow();
  expect(snap([{path:'main.ts',text:'a\r\nb'}]).contents.main).toBe('a\nb');
});
it('atomically publishes runtime changes to live Yjs documents without adding them to local undo', () => {
  const store = new WorkspaceStore(); const room = store.import(base()); const doc = new Y.Doc(); Y.applyUpdate(doc,store.loadDocument(room)!);
  const editor = new EditorDocument('',doc); editor.replace({start:0,end:1,text:'A'},{start:0,end:0},{start:1,end:1},true); store.saveDocument(room,Y.encodeStateAsUpdate(doc));
  const original = store.exportSnapshot(room); const runtime = snap([{path:'main.ts',text:'Alpha\nbeta!'}, {path:'created.txt',text:'created'}],original);
  store.importRuntime(room,runtime,id=>id==='main'?doc:undefined,()=>{});
  expect(editor.value).toBe('Alpha\nbeta!'); expect(store.exportSnapshot(room).contents.main).toBe(editor.value); expect(store.get(room).entries.find(item=>item.name==='created.txt')).toBeTruthy();
  editor.undo(); expect(editor.value).toBe('alpha\nbeta!'); editor.redo(); expect(editor.value).toBe('Alpha\nbeta!'); editor.destroy();
});
it('retains concurrent offline peer edits when imported deltas are delivered', () => {
  const store = new WorkspaceStore(); const room = store.import(base()); const live = new Y.Doc(); Y.applyUpdate(live,store.loadDocument(room)!);
  const peerDoc = new Y.Doc(); Y.applyUpdate(peerDoc,Y.encodeStateAsUpdate(live)); const peer = new EditorDocument('',peerDoc);
  peer.replace({start:1,end:2,text:'PEER'},{start:1,end:2},{start:5,end:5},true);
  store.importRuntime(room,snap([{path:'main.ts',text:'alpha\nbeta!'}]),()=>live,()=>{});
  Y.applyUpdate(peerDoc,Y.encodeStateAsUpdate(live),'remote'); expect(peer.value).toBe('aPEERpha\nbeta!'); peer.undo(); expect(peer.value).toBe('alpha\nbeta!'); peer.destroy(); live.destroy();
});

it('leaves stored metadata and live text unchanged if the atomic import write fails', () => {
  const storage = { rooms: () => [], write: vi.fn() } as unknown as WorkspaceStorage;
  const store = new WorkspaceStore(storage); const room = store.import(base()); const doc = new Y.Doc(); Y.applyUpdate(doc,store.loadDocument(room)!);
  const before = store.exportSnapshot(room), version = store.get(room).version;
  vi.mocked(storage.write).mockImplementation(() => { throw new Error('disk full'); });
  expect(() => store.importRuntime(room,snap([{path:'main.ts',text:'runtime'}]),()=>doc,()=>{})).toThrow('disk full');
  expect(doc.getText('code').toString()).toBe(before.contents.main); expect(store.exportSnapshot(room)).toEqual(before); expect(store.get(room).version).toBe(version); doc.destroy();
});

it('preserves a BOM and untouched text exactly during an unrelated runtime change', () => {
  const original = snap([{path:'main.ts',text:'\ufeffalpha'}, {path:'other.txt',text:'before'}]);
  const incoming = snap([{path:'main.ts',text:'\ufeffalpha'}, {path:'other.txt',text:'after'}],original);
  const plan = runtimeMerge(original,incoming,original); expect(plan.files.get('main.ts')?.text).toBe('\ufeffalpha'); expect(plan.changes.map(item=>item.path)).toEqual(['other.txt']);
});

it('resolves individual conflicts and can skip safe changes without replacing other editor files', () => {
  const original=snap([{path:'main.ts',text:'base'},{path:'other.txt',text:'base'},{path:'safe.txt',text:'base'}]);
  const incoming=snap([{path:'main.ts',text:'runtime'},{path:'other.txt',text:'runtime'},{path:'safe.txt',text:'runtime'}],original);
  const current=snap([{path:'main.ts',text:'editor'},{path:'other.txt',text:'editor'},{path:'safe.txt',text:'base'}],original);
  const plan=runtimeMerge(original,incoming,current,[{path:'main.ts',version:'editor'},{path:'other.txt',version:'runtime'},{path:'safe.txt',version:'editor'}]);
  expect(plan.conflicts).toBe(false); expect(plan.files.get('main.ts')?.text).toBe('editor'); expect(plan.files.get('other.txt')?.text).toBe('runtime'); expect(plan.files.get('safe.txt')?.text).toBe('base');
  expect(runtimeMerge(original,incoming,current,[{path:'main.ts',version:'editor'}]).conflicts).toBe(true);
});
it('rejects invalid, duplicate and unknown choices and retains structural conflict checks after choices', () => {
  const original=base(), incoming=snap([{path:'main.ts',text:'runtime'}]);
  for(const choices of [null,{},[{path:'missing',version:'editor'}],[{path:'main.ts',version:'force'}],[{path:'main.ts',version:'editor',extra:true}],[{path:'main.ts',version:'editor'},{path:'main.ts',version:'runtime'}]]) expect(()=>runtimeMerge(original,incoming,original,choices as never)).toThrow();
  const folders=snap([{path:'lib',kind:'folder'},{path:'lib/a.txt',text:'base'}]);
  const current=snap([{path:'lib',kind:'folder'},{path:'lib/a.txt',text:'base'},{path:'lib/peer.txt',text:'peer'}],folders);
  expect(runtimeMerge(folders,snap([]),current,[{path:'lib',version:'runtime'},{path:'lib/a.txt',version:'runtime'}]).conflicts).toBe(true);
  expect(runtimeMerge(folders,snap([]),current,[{path:'lib',version:'editor'}]).conflicts).toBe(false);
});

it('imports owner-written merged text atomically with stable identity and normalized Unicode text',()=>{
  const original=base(), incoming=snap([{path:'main.ts',text:'runtime'}]), current=snap([{path:'main.ts',text:'editor'}]);
  const plan=runtimeMerge(original,incoming,current,[{path:'main.ts',version:'merged',text:'editor + runtime 🌍\r\n'}]);
  expect(plan.conflicts).toBe(false); expect(plan.files.get('main.ts')?.text).toBe('editor + runtime 🌍\n');
  const snapshot=runtimeSnapshot([...plan.files].map(([path,item])=>({path,...item})),current);
  expect(snapshot.entries[0].id).toBe('main');
  const store=new WorkspaceStore(),room=store.import(current),doc=new Y.Doc();Y.applyUpdate(doc,store.loadDocument(room)!);
  const editor=new EditorDocument('',doc);store.importRuntime(room,snapshot,()=>doc,()=>{});
  expect(editor.value).toBe('editor + runtime 🌍\n');expect(editor.undo()).toBeUndefined();expect(store.exportSnapshot(room).contents.main).toBe(editor.value);editor.destroy();
  expect(runtimeMerge(original,incoming,current,[{path:'main.ts',version:'merged',text:''}]).files.get('main.ts')).toEqual({kind:'file',text:''});
});
it('rejects malformed and oversized merged text and folder merges without bypassing structural conflicts',()=>{
  const original=base(),incoming=snap([{path:'main.ts',text:'runtime'}]);
  for(const text of [undefined,null,1,'nul\0text','x'.repeat(102401),'🌍'.repeat(25601)])expect(()=>runtimeMerge(original,incoming,original,[{path:'main.ts',version:'merged',text}] as never)).toThrow();
  expect(()=>runtimeMerge(original,incoming,original,[{path:'main.ts',version:'editor',text:'extra'}] as never)).toThrow();
  const folder=snap([{path:'lib',kind:'folder'},{path:'lib/a',text:'a'}]);
  expect(()=>runtimeMerge(folder,snap([]),folder,[{path:'lib',version:'merged',text:''}])).toThrow('folder');
  const empty=snap([]),runtime=snap([{path:'A',text:'runtime'}]),editor=snap([{path:'a',text:'editor'}]);
  expect(runtimeMerge(empty,runtime,editor,[{path:'A',version:'merged',text:'both'}]).conflicts).toBe(true);
  expect(runtimeMerge(original,snap([]),original,[{path:'main.ts',version:'merged',text:'retained'}]).files.get('main.ts')?.text).toBe('retained');
});
