import {expect,it} from 'vitest';
import * as Y from 'yjs';
import {EditorDocument,MAX_BYTES,type Selection} from './document';
import {wrapSelection,type WrapPair} from './wrap-selection';

function apply(model:EditorDocument,before:Selection,pair:WrapPair){const command=wrapSelection(model.value,before,pair);model.replaceMany(command.changes,before,command.selection);return command.selection;}

it('wraps a selected range without replacing its body and preserves backward direction',()=>{
  const model=new EditorDocument('say 🌍 now');const before:Selection={start:4,end:6,direction:'backward'};
  expect(wrapSelection(model.value,before,'[]').changes).toEqual([{start:4,end:4,text:'['},{start:6,end:6,text:']'}]);
  const after=apply(model,before,'[]');expect(model.value).toBe('say [🌍] now');expect(after).toEqual({start:5,end:7,direction:'backward'});
  expect(model.undo()).toEqual(before);expect(model.value).toBe('say 🌍 now');expect(model.redo()).toEqual(after);model.destroy();
});
it.each(['()','[]','{}'] as WrapPair[])('inserts an empty %s pair at a caret with the caret inside',pair=>{
  const model=new EditorDocument('ab');const after=apply(model,{start:1,end:1},pair);expect(model.value).toBe(`a${pair}b`);expect(after).toMatchObject({start:2,end:2});model.undo();expect(model.value).toBe('ab');model.destroy();
});
it('rejects invalid offsets, surrogate splits and growth without mutating source or history',()=>{
  for(const selection of [{start:-1,end:0},{start:2,end:1},{start:0,end:9},{start:1,end:1}])expect(()=>wrapSelection('🌍x',selection,'()')).toThrow('Invalid');
  const model=new EditorDocument('x'.repeat(MAX_BYTES));expect(()=>apply(model,{start:0,end:model.value.length},'{}')).toThrow('100 KiB');expect(model.value).toHaveLength(MAX_BYTES);expect(model.canUndo).toBe(false);model.destroy();
});
it('keeps an offline collaborator edit to the wrapped body across selective undo',()=>{
  const a=new EditorDocument('alpha');const doc=new Y.Doc();Y.applyUpdate(doc,Y.encodeStateAsUpdate(a.doc));const b=new EditorDocument('',doc);
  const anchored=a.anchor({start:2,end:2});apply(a,{start:0,end:5},'()');b.replace({start:1,end:1,text:'REMOTE'},{start:1,end:1},{start:7,end:7},true);
  const sync=()=>{Y.applyUpdate(a.doc,Y.encodeStateAsUpdate(b.doc),'remote');Y.applyUpdate(b.doc,Y.encodeStateAsUpdate(a.doc),'remote');};
  sync();expect(a.value).toBe('(aREMOTElpha)');expect(a.resolve(anchored)).toMatchObject({start:9,end:9});
  a.undo();sync();expect(a.value).toBe('aREMOTElpha');b.undo();sync();expect(a.value).toBe('alpha');a.destroy();b.destroy();
});
