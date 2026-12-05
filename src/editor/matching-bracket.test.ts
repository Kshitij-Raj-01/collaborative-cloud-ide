import { expect,it } from 'vitest';
import { matchingBracket, bracketContents, expandBracketSelection } from './matching-bracket';
it('pairs mixed nesting in both directions with at-caret precedence and after-bracket support',()=>{
  const text='([{x}])';expect(matchingBracket(text,0,'script')).toBe(6);expect(matchingBracket(text,6,'script')).toBe(0);
  expect(matchingBracket(text,1,'script')).toBe(5);expect(matchingBracket(text,7,'script')).toBe(0);
  expect(matchingBracket('(x)',1,'script')).toBe(2);
});
it('skips script strings, comments and template bodies including quoted slash expressions',()=>{
  const text='({x:"[",y:\'([\',z:`${ignored(]} // /)`/* } */}) // [\n';
  expect(matchingBracket(text,0,'script')).toBe(text.lastIndexOf(')'));
  expect(()=>matchingBracket(text,text.indexOf('['),'script')).toThrow('caret');
});
it('skips JSON property strings and Python comments, prefixed and triple-quoted strings',()=>{
  expect(matchingBracket('{"[": ["}"]}',0,'json')).toBe(11);
  const text='items = [r"}", """[\n)\n""", f"{ignored}", (1, 2)] # ]';
  expect(matchingBracket(text,text.indexOf('['),'python')).toBe(text.lastIndexOf(']')-4);
});
it('refuses mismatches, unclosed pairs, absent code brackets and ambiguous script slash expressions',()=>{
  for(const text of ['([)]','{',')'])expect(()=>matchingBracket(text,0,'script')).toThrow(/brackets/i);
  expect(()=>matchingBracket('plain',0,'script')).toThrow('caret');
  for(const text of ['const x = /[()]/; (x)','(a / b)'])expect(()=>matchingBracket(text,0,'script')).toThrow('slash');
  expect(matchingBracket('(a / b)',0,'python')).toBe(6);
});
it('uses a complete lexical scan beyond the highlighting token budget and bounds input',()=>{
  const text='('.repeat(1)+'let x=1;'.repeat(1500)+'"["'+')';expect(matchingBracket(text,0,'script')).toBe(text.length-1);
  expect(()=>matchingBracket('x'.repeat(102401),0,'script')).toThrow('100 KiB');
  expect(()=>matchingBracket('🌍'.repeat(25601),0,'python')).toThrow('100 KiB');
  for(const caret of [-1,1.5,99])expect(()=>matchingBracket('{}',caret,'json')).toThrow('position');
});

it('selects only paired interiors with direction toward the matching side',()=>{
  const text='({[🌍]})';expect(bracketContents(text,0,'script')).toEqual({start:1,end:7,direction:'forward'});
  expect(bracketContents(text,7,'script')).toEqual({start:1,end:7,direction:'backward'});
  expect(bracketContents(text,8,'script')).toEqual({start:1,end:7,direction:'backward'});
  expect(bracketContents(text,2,'script')).toEqual({start:3,end:5,direction:'forward'});
  expect(bracketContents('[]',0,'json')).toEqual({start:1,end:1,direction:'forward'});
  expect(bracketContents('[]',1,'json')).toEqual({start:1,end:1,direction:'backward'});
});
it('selection reuses lexical exclusions and refuses invalid or ambiguous source',()=>{
  const text='["[", {"x":"}"}]';expect(bracketContents(text,0,'json')).toEqual({start:1,end:text.length-1,direction:'forward'});
  expect(()=>bracketContents(text,2,'json')).toThrow('caret');
  for(const text of ['([)]','[','(x / y)'])expect(()=>bracketContents(text,0,'script')).toThrow();
});

it('expands a caret and repeated selections through the smallest enclosing pairs',()=>{
  const text='x = ({[🌍]})';
  const inner=expandBracketSelection(text,{start:7,end:7},'script');
  expect(inner).toEqual({start:6,end:10,direction:'forward'});
  expect(expandBracketSelection(text,inner,'script')).toEqual({start:5,end:11,direction:'forward'});
  expect(expandBracketSelection(text,{start:6,end:10,direction:'backward'},'script')).toEqual({start:5,end:11,direction:'backward'});
  expect(expandBracketSelection(text,{start:7,end:9},'script')).toEqual(inner);
  expect(expandBracketSelection(text,{start:5,end:11},'script')).toEqual({start:4,end:12,direction:'forward'});
  expect(()=>expandBracketSelection(text,{start:4,end:12},'script')).toThrow('No enclosing');
});
it('expands across nested lexical exclusions but preserves invalid ranges and source',()=>{
  const text='{"key": ["}", 2]}';
  expect(expandBracketSelection(text,{start:text.indexOf('2'),end:text.indexOf('2')},'json')).toEqual({start:8,end:text.length-1,direction:'forward'});
  for(const selection of [{start:-1,end:0},{start:3,end:2},{start:0,end:text.length+1}])expect(()=>expandBracketSelection(text,selection,'json')).toThrow('range');
  expect(()=>expandBracketSelection('([)]',{start:1,end:1},'script')).toThrow('Mismatched');
  expect(()=>expandBracketSelection('(a / b)',{start:2,end:2},'script')).toThrow('slash');
  expect(()=>expandBracketSelection('plain',{start:2,end:2},'script')).toThrow('No enclosing');
});
