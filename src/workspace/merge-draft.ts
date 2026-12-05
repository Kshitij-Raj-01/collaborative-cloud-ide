import { MAX_BYTES } from '../editor/document';
import { mergedRuntimeText } from './runtime-sync';

export function decodeMergedDraft(bytes: Uint8Array): string {
  if(bytes.byteLength>MAX_BYTES)throw new Error('Draft file exceeds 100 KiB.');
  let text:string;
  try { text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes); }
  catch { throw new Error('Draft file must contain valid UTF-8 text.'); }
  return mergedRuntimeText(text);
}
