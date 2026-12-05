import { expect,it } from 'vitest';
import { validateJson } from './json-validation';
it('accepts JSON scalars, nesting and exact number/string syntax without materializing values',()=>{
  for(const source of ['null',' true \r\n','-0','1e400','9007199254740993','[{},[],false,1.20E-3]','{"x":1,"x":2,"__proto__":null}','"\\uD800"','"🌍"','"\\\\\\\""'])expect(validateJson(source),source).toEqual({valid:true});
});
it('reports deterministic first-error offsets and UTF-16 line/column locations',()=>{
  const source='{\n "a": [1,\n ]\n}';expect(validateJson(source)).toMatchObject({valid:false,offset:source.indexOf(']'),line:3,column:2,message:'Expected a JSON value.'});
  const unicode='{"🌍": }';expect(validateJson(unicode)).toMatchObject({valid:false,offset:unicode.indexOf('}'),line:1,column:unicode.indexOf('}')+1});
  expect(validateJson('{\n "a": 1')).toMatchObject({valid:false,offset:9,line:2,column:8});
});
it('rejects control characters, invalid escapes, incomplete and non-JSON syntax',()=>{
  const invalid=['','[1,]','{"x":1,}','{x:1}','{"x" 1}','[1 2]','true false','01','1.','1e','+1','NaN','// comment\n{}','"line\ntext"','"\\x20"','"\\u12zz"','"\\u12','"unterminated','\ufeff{}','[undefined]','[Infinity]'];
  for(const source of invalid){expect(validateJson(source).valid,source).toBe(false);expect(()=>JSON.parse(source),source).toThrow();}
});
it('bounds UTF-8 input and recursive depth before stack or source growth',()=>{
  expect(validateJson('['.repeat(128)+'0'+']'.repeat(128))).toEqual({valid:true});
  expect(validateJson('['.repeat(129)+'0'+']'.repeat(129))).toMatchObject({valid:false,message:expect.stringContaining('128')});
  expect(validateJson('"'+'🌍'.repeat(25600)+'"')).toMatchObject({valid:false,message:expect.stringContaining('100 KiB'),offset:0});
});
it('agrees with JSON.parse for reproducible generated documents and whitespace variants',()=>{
  for(let i=0;i<120;i++){
    const source=JSON.stringify({['key'+i]:[i,-i/10,i%2===0,null,'🌍 \" \\ '+i],nested:{value:[]}},null,i%3);
    expect(validateJson(source)).toEqual({valid:true});expect(validateJson(' \t'+source+'\r\n')).toEqual({valid:true});
    expect(validateJson(source+'!').valid).toBe(false);
  }
});
