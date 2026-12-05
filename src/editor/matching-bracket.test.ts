import { expect,it } from 'vitest';
import { matchingBracket } from './matching-bracket';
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
