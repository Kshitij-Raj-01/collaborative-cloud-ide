import {expect,it} from 'vitest';
import * as Y from 'yjs';
import {EditorDocument} from './document';
import {AutoPairTracker,canAutoPair} from './auto-pair';

it('pairs only at code gaps and skips recognized strings, comments and adjacent identifiers',()=>{
  expect(canAutoPair('',0,'script')).toBe(true);
  expect(canAutoPair('call value',5,'script')).toBe(false);
  expect(canAutoPair('call ;',5,'script')).toBe(true);
  expect(canAutoPair('"text"',3,'json')).toBe(false);
  expect(canAutoPair('// comment',10,'script')).toBe(false);
  expect(canAutoPair('x # comment',11,'python')).toBe(false);
  expect(canAutoPair('"key": 1',3,'json')).toBe(false);
  expect(canAutoPair('x',-1,'script')).toBe(false);
});
it('tracks nested generated closers through inner insertions and consumes only their own characters',()=>{
  const model=new EditorDocument('');const tracker=new AutoPairTracker(model);
  model.replace({start:0,end:0,text:'()'},{start:0,end:0},{start:1,end:1},true);tracker.record(1,'()');
  model.replace({start:1,end:1,text:'[]'},{start:1,end:1},{start:2,end:2},true);tracker.record(2,'[]');
  expect(model.value).toBe('([])');expect(tracker.consume(2,']')).toBe(true);expect(tracker.consume(3,')')).toBe(true);
  expect(tracker.consume(3,')')).toBe(false);model.destroy();
});
it('tracks a peer insertion and refuses a deleted closer even beside the same character',()=>{
  const model=new EditorDocument(')');const tracker=new AutoPairTracker(model);
  model.replace({start:0,end:0,text:'()'},{start:0,end:0},{start:1,end:1},true);tracker.record(1,'()');
  const peerDoc=new Y.Doc();Y.applyUpdate(peerDoc,Y.encodeStateAsUpdate(model.doc));const peer=new EditorDocument('',peerDoc);
  peer.replace({start:1,end:1,text:'peer'},{start:1,end:1},{start:5,end:5},true);Y.applyUpdate(model.doc,Y.encodeStateAsUpdate(peer.doc),'remote');
  expect(model.value).toBe('(peer))');expect(tracker.consume(5,')')).toBe(true);
  const deleted=new AutoPairTracker(model);deleted.record(5,'()');model.replace({start:5,end:6,text:''},{start:5,end:5},{start:5,end:5},true);
  expect(model.value).toBe('(peer)');expect(deleted.consume(5,')')).toBe(false);peer.destroy();model.destroy();
});
