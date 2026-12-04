import { MAX_BYTES } from '../editor/document';

export type DiffLine = { kind: 'context' | 'added' | 'removed'; before: number | null; after: number | null; text: string };
export type DiffRow = DiffLine | { kind: 'gap'; count: number };
export const DIFF_CELL_LIMIT = 250000;
export const DIFF_ROW_LIMIT = 400;

// null means an absent path; an empty file still has one empty logical line.
// Trim common edges before LCS so a small change in a large file stays cheap.
export function lineDiff(before: string | null, after: string | null): { lines: DiffLine[]; approximate: boolean } {
  for (const text of [before, after]) if (text !== null && (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES)) throw new Error('Diff files must be at most 100 KiB.');
  const left = before === null ? [] : before.split('\n'), right = after === null ? [] : after.split('\n');
  let prefix = 0, suffix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix++;
  while (suffix < left.length-prefix && suffix < right.length-prefix && left[left.length-1-suffix] === right[right.length-1-suffix]) suffix++;
  const lines: DiffLine[] = []; let i = 0, j = 0;
  const equal = () => { lines.push({kind:'context',before:i+1,after:j+1,text:left[i]}); i++; j++; };
  const remove = () => { lines.push({kind:'removed',before:i+1,after:null,text:left[i++]}); };
  const add = () => { lines.push({kind:'added',before:null,after:j+1,text:right[j++]}); };
  while (i < prefix) equal();
  const m = left.length-prefix-suffix, n = right.length-prefix-suffix;
  const approximate = m > 0 && n > 0 && (m+1)*(n+1) > DIFF_CELL_LIMIT;
  if (approximate || m === 0 || n === 0) {
    // A bounded replacement remains accurate about text, but may omit matching
    // lines inside the changed block. Never call that a minimal diff.
    while (i < left.length-suffix) remove();
    while (j < right.length-suffix) add();
  } else {
    const width = n+1, table = new Uint32Array((m+1)*width);
    for (let a=m-1;a>=0;a--) for (let b=n-1;b>=0;b--) table[a*width+b] = left[prefix+a] === right[prefix+b]
      ? 1+table[(a+1)*width+b+1] : Math.max(table[(a+1)*width+b],table[a*width+b+1]);
    while (i < left.length-suffix || j < right.length-suffix) {
      const a=i-prefix,b=j-prefix;
      if (a<m && b<n && left[i]===right[j]) equal();
      else if (a<m && (b===n || table[(a+1)*width+b]>=table[a*width+b+1])) remove();
      else add();
    }
  }
  while (i < left.length) equal();
  return {lines,approximate};
}

// Keep three context lines around changes. Limit DOM rows independently from
// the algorithm budget; full versions remain available in the comparison.
export function diffExcerpt(lines: DiffLine[]): { rows: DiffRow[]; truncated: boolean } {
  const rows: DiffRow[] = []; let i=0;
  const append = (row:DiffRow) => { if(rows.length<DIFF_ROW_LIMIT) rows.push(row); };
  let count=0;
  while(i<lines.length){
    if(lines[i].kind!=='context'){append(lines[i++]);count++;continue;}
    let end=i;while(end<lines.length&&lines[end].kind==='context')end++;
    const length=end-i;
    if(length<=6){while(i<end){append(lines[i++]);count++;}}
    else{
      for(let k=0;k<3;k++){append(lines[i+k]);count++;}
      append({kind:'gap',count:length-6});count++;
      for(let k=end-3;k<end;k++){append(lines[k]);count++;}i=end;
    }
  }
  return {rows,truncated:count>DIFF_ROW_LIMIT};
}
