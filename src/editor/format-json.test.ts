import { expect,it } from 'vitest';
import * as Y from 'yjs';
import { EditorDocument } from './document';
import { formatJson } from './format-json';
const caret=(start:number)=>({start,end:start});
function formatted(text:string){const model=new EditorDocument(text),command=formatJson(text,caret(text.length));model.replaceMany(command.changes,caret(text.length),command.selection);const result=model.value;model.destroy();return result;}
it('formats containers and scalars while preserving exact keys, number and string token text',()=>{
  const source=' {"10":9007199254740993,"2":1e400,"x":-0,"x":"\\u0061","array":[true,null,{},[]]} ';
  expect(formatted(source)).toBe('{\n  "10": 9007199254740993,\n  "2": 1e400,\n  "x": -0,\n  "x": "\\u0061",\n  "array": [\n    true,\n    null,\n    {},\n    []\n  ]\n}');
  for(const source of ['{}','[]','true','null','-1.20E+03','" 🌍 {} \\" quoted"'])expect(formatted(' '+source+' ')).toBe(source);
  expect(formatted('{"x":"a b","v":[]}\n')).toBe('{\n  "x": "a b",\n  "v": []\n}\n');
});
it('only changes token gaps and maps backward selections across indentation',()=>{
  const text=' {"key":"🌍"} ',start=text.indexOf('🌍'),end=start+2,command=formatJson(text,{start,end,direction:'backward'});
  for(const change of command.changes){expect(text.slice(change.start,change.end)).toMatch(/^\s*$/);expect(change.text).toMatch(/^\s*$/);}
  const model=new EditorDocument(text);model.replaceMany(command.changes,{start,end,direction:'backward'},command.selection);
  expect(model.value.slice(command.selection.start,command.selection.end)).toBe('🌍');expect(command.selection.direction).toBe('backward');
  expect(model.undo()).toEqual({start,end,direction:'backward'});expect(model.value).toBe(text);model.destroy();
});
it('rejects invalid JSON, excessive depth/size and invalid selections before returning changes',()=>{
  for(const text of ['', '{"a":}', '{"a":1,}', '// comment\n{}','[NaN]','{"x":01}'])expect(()=>formatJson(text,caret(0))).toThrow('Invalid JSON');
  expect(()=>formatJson('['.repeat(129)+'0'+']'.repeat(129),caret(0))).toThrow('128');
  expect(()=>formatJson('['+'0,'.repeat(30000)+'0]',caret(0))).toThrow('100 KiB');
  expect(()=>formatJson('['+'\"🌍\",'.repeat(11999)+'\"🌍\"]',caret(0))).toThrow('100 KiB');
  for(const selection of [{start:-1,end:0},{start:2,end:1},{start:0,end:99},{start:0.5,end:1}])expect(()=>formatJson('{}',selection)).toThrow('selection');
  expect(()=>formatJson('"🌍"',caret(2))).toThrow('selection');
});
it('is idempotent and a no-op does not add undo history',()=>{
  const source=formatted('{"x":[1,2]}'),model=new EditorDocument(source),command=formatJson(source,caret(0));
  expect(command.changes).toEqual([]);model.replaceMany(command.changes,caret(0),command.selection);expect(model.canUndo).toBe(false);model.destroy();
});
it('preserves concurrent edits inside retained tokens and independent offline undo',()=>{
  const a=new EditorDocument('{"name":"alpha","n":1}'),doc=new Y.Doc();Y.applyUpdate(doc,Y.encodeStateAsUpdate(a.doc));const b=new EditorDocument('',doc);
  const anchored=Y.createRelativePositionFromTypeIndex(a.doc.getText('code'),a.value.indexOf('alpha'));
  const command=formatJson(a.value,caret(0));a.replaceMany(command.changes,caret(0),command.selection);
  const start=b.value.indexOf('alpha')+1;b.replace({start,end:start+1,text:'REMOTE'},caret(start),caret(start+6),true);
  Y.applyUpdate(a.doc,Y.encodeStateAsUpdate(b.doc),'remote');Y.applyUpdate(b.doc,Y.encodeStateAsUpdate(a.doc),'remote');
  expect(a.value).toBe('{\n  "name": "aREMOTEpha",\n  "n": 1\n}');expect(b.value).toBe(a.value);
  expect(Y.createAbsolutePositionFromRelativePosition(anchored,a.doc)?.index).toBe(a.value.indexOf('aREMOTEpha'));
  a.undo();Y.applyUpdate(b.doc,Y.encodeStateAsUpdate(a.doc),'remote');expect(b.value).toBe('{"name":"aREMOTEpha","n":1}');
  b.undo();Y.applyUpdate(a.doc,Y.encodeStateAsUpdate(b.doc),'remote');expect(a.value).toBe('{"name":"alpha","n":1}');a.destroy();b.destroy();
});
