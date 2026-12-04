import { expect, it } from 'vitest';
import { decodeMergedDraft } from './merge-draft';
const bytes=(text:string)=>new TextEncoder().encode(text);
it('loads exact UTF-8 source, preserves BOM and normalizes newline sequences',()=>{
  expect(decodeMergedDraft(bytes('\ufeffhello 🌍\r\n<script>literal</script>\r'))).toBe('\ufeffhello 🌍\n<script>literal</script>\n');
  expect(decodeMergedDraft(new Uint8Array())).toBe('');
  expect(decodeMergedDraft(bytes('x'.repeat(102400)))).toHaveLength(102400);
});
it('rejects binary, malformed UTF-8 and oversized raw files before accepting a draft',()=>{
  for(const data of [new Uint8Array([0xff]),new Uint8Array([0xc0,0xaf]),new Uint8Array([0xe2,0x82]),new Uint8Array([0xed,0xa0,0x80])])expect(()=>decodeMergedDraft(data)).toThrow('UTF-8');
  expect(()=>decodeMergedDraft(bytes('a\0b'))).toThrow('NUL');
  expect(()=>decodeMergedDraft(bytes('🌍'.repeat(25601)))).toThrow('100 KiB');
  expect(()=>decodeMergedDraft(bytes('\r\n'.repeat(51201)))).toThrow('100 KiB');
});
