import { MAX_BYTES } from './document';
export type JsonValidation = { valid:true } | { valid:false; message:string; offset:number; line:number; column:number };
class JsonIssue extends Error { constructor(message:string,readonly offset:number){super(message);} }

// Syntax-only recursive descent: do not construct values or convert number text.
export function validateJson(text:string):JsonValidation{
  let at=0;
  const fail=(message:string):never=>{throw new JsonIssue(message,at);};
  const whitespace=()=>{while(at<text.length&&/[ \t\r\n]/.test(text[at]))at++;};
  const string=()=>{
    at++;
    while(at<text.length){const char=text[at++];
      if(char==='"')return;
      if(char.charCodeAt(0)<32){at--;fail('Unescaped control character in string.');}
      if(char==='\\'){
        if(at>=text.length)fail('Incomplete string escape.');
        const escape=text[at++];
        if(escape==='u'){for(let i=0;i<4;i++){if(!/[0-9a-fA-F]/.test(text[at]??''))fail('Expected four hexadecimal digits after \\u.');at++;}}
        else if(!'"\\/bfnrt'.includes(escape)){at--;fail('Invalid string escape.');}
      }
    }fail('Unterminated string.');
  };
  const value=(depth:number):void=>{
    whitespace();const char=text[at];
    if(char==='{'||char==='['){
      if(depth>=128)fail('JSON validation supports nesting up to 128 levels.');
      const object=char==='{',close=object?'}':']';at++;whitespace();if(text[at]===close){at++;return;}
      while(true){
        if(object){if(text[at]!=='"')fail('Expected a quoted object key.');string();whitespace();if(text[at]!==':')fail('Expected a colon after the object key.');at++;}
        value(depth+1);whitespace();if(text[at]===close){at++;return;}
        if(text[at]!==',')fail(`Expected a comma or ${close}.`);at++;whitespace();
      }
    }
    if(char==='"'){string();return;}
    for(const literal of ['true','false','null'])if(text.startsWith(literal,at)){at+=literal.length;return;}
    const number=/-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;number.lastIndex=at;const match=number.exec(text);
    if(match){at=number.lastIndex;return;}
    fail('Expected a JSON value.');
  };
  try{
    if(text.length>MAX_BYTES||new TextEncoder().encode(text).length>MAX_BYTES)fail('JSON validation supports files up to 100 KiB.');
    value(0);whitespace();if(at!==text.length)fail('Unexpected text after the JSON value.');return {valid:true};
  }catch(reason){
    if(!(reason instanceof JsonIssue))throw reason;
    // The first issue only; columns and offsets use the editor's UTF-16 units.
    const prefix=text.slice(0,reason.offset),last=prefix.lastIndexOf('\n');
    return {valid:false,message:reason.message,offset:reason.offset,line:prefix.split('\n').length,column:reason.offset-last};
  }
}
