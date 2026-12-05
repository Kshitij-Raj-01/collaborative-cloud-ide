import { TERMINAL_MESSAGE_BYTES } from './command';
// Slice input by UTF-8 bytes without splitting an astral character.
export function terminalChunk(text:string,limit=TERMINAL_MESSAGE_BYTES){
  let size=0,end=0;
  for(const point of text){const bytes=new TextEncoder().encode(point).length;if(size+bytes>limit)break;size+=bytes;end+=point.length;}
  return {data:text.slice(0,end),rest:text.slice(end)};
}
