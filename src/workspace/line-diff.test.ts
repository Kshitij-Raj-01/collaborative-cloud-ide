import { expect, it } from 'vitest';
import { diffExcerpt, lineDiff, DIFF_ROW_LIMIT } from './line-diff';

it('numbers context, additions and deletions deterministically',()=>{
  expect(lineDiff('one\ntwo\nthree','one\nTWO\nthree')).toEqual({approximate:false,lines:[
    {kind:'context',before:1,after:1,text:'one'},
    {kind:'removed',before:2,after:null,text:'two'},
    {kind:'added',before:null,after:2,text:'TWO'},
    {kind:'context',before:3,after:3,text:'three'},
  ]});
});
it('distinguishes an absent file, empty file and trailing newline without trimming source',()=>{
  expect(lineDiff(null,'').lines).toEqual([{kind:'added',before:null,after:1,text:''}]);
  expect(lineDiff('',null).lines).toEqual([{kind:'removed',before:1,after:null,text:''}]);
  expect(lineDiff(null,null).lines).toEqual([]);
  expect(lineDiff('a','a\n').lines.at(-1)).toEqual({kind:'added',before:null,after:2,text:''});
  expect(lineDiff('\ufeffa\r\n','a\n').lines.filter(row=>row.kind==='removed')[0].text).toBe('\ufeffa\r');
});
it('reconstructs both inputs across repeated, Unicode and adversarial line sequences',()=>{
  let seed=13;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed;};
  const vocabulary=['','same','🌍','<img onerror=alert(1)>','__proto__',' ','\r'];
  for(let trial=0;trial<150;trial++){
    const make=()=>Array.from({length:rand()%18+1},()=>vocabulary[rand()%vocabulary.length]).join('\n');
    const before=make(),after=make(),diff=lineDiff(before,after);
    expect(diff.approximate).toBe(false);
    expect(diff.lines.filter(row=>row.kind!=='added').map(row=>row.text).join('\n')).toBe(before);
    expect(diff.lines.filter(row=>row.kind!=='removed').map(row=>row.text).join('\n')).toBe(after);
    expect(diff.lines.filter(row=>row.before!==null).map(row=>row.before)).toEqual(before.split('\n').map((_,i)=>i+1));
    expect(diff.lines.filter(row=>row.after!==null).map(row=>row.after)).toEqual(after.split('\n').map((_,i)=>i+1));
  }
});
it('bounds LCS cells with an explicit replacement fallback and bounds displayed rows',()=>{
  const before=Array.from({length:600},(_,i)=>`old ${i}`).join('\n'),after=Array.from({length:600},(_,i)=>`new ${i}`).join('\n');
  const diff=lineDiff(before,after);expect(diff.approximate).toBe(true);
  expect(diff.lines.filter(row=>row.kind!=='added').map(row=>row.text).join('\n')).toBe(before);
  expect(diff.lines.filter(row=>row.kind!=='removed').map(row=>row.text).join('\n')).toBe(after);
  const excerpt=diffExcerpt(diff.lines);expect(excerpt.rows).toHaveLength(DIFF_ROW_LIMIT);expect(excerpt.truncated).toBe(true);
});
it('trims common edges before LCS and retains nearby context and precise line numbers',()=>{
  const lines=Array.from({length:1200},(_,i)=>`line ${i}`),changed=[...lines];changed[600]='new';
  const diff=lineDiff(lines.join('\n'),changed.join('\n'));expect(diff.approximate).toBe(false);
  const excerpt=diffExcerpt(diff.lines);expect(excerpt.truncated).toBe(false);
  expect(excerpt.rows.filter(row=>row.kind==='gap')).toEqual([{kind:'gap',count:594},{kind:'gap',count:593}]);
  expect(excerpt.rows.find(row=>row.kind==='added')).toEqual({kind:'added',before:null,after:601,text:'new'});
});
it('rejects oversized inputs before allocating line tables, including UTF-8 growth',()=>{
  expect(()=>lineDiff('x'.repeat(102401),'')).toThrow('100 KiB');
  expect(()=>lineDiff('','🌍'.repeat(25601))).toThrow('100 KiB');
  const diff=lineDiff('x'.repeat(102400),'x'.repeat(102400));expect(diff.lines).toHaveLength(1);expect(diff.approximate).toBe(false);
});

it('pages through every replacement row exactly once and clamps invalid page requests',()=>{
  const diff=lineDiff(Array.from({length:601},(_,i)=>`old ${i}`).join('\n'),Array.from({length:601},(_,i)=>`new ${i}`).join('\n'));
  const first=diffExcerpt(diff.lines);expect(first.pages).toBe(4);expect(first.total).toBe(1202);
  const rows=Array.from({length:first.pages},(_,page)=>diffExcerpt(diff.lines,page).rows).flat();expect(rows).toEqual(diff.lines);
  expect(diffExcerpt(diff.lines,999).page).toBe(3);expect(diffExcerpt(diff.lines,-1).page).toBe(0);
  for(const page of [NaN,Infinity,1.5])expect(diffExcerpt(diff.lines,page).page).toBe(0);
  expect(diffExcerpt([],99)).toMatchObject({page:0,pages:1,total:0,rows:[]});
});
it('expands every hidden context line with original numbering while retaining the render budget',()=>{
  const original=Array.from({length:1000},(_,i)=>`line ${i}`),changed=[...original];changed[500]='changed';
  const diff=lineDiff(original.join('\n'),changed.join('\n'));
  const collapsed=diffExcerpt(diff.lines);expect(collapsed.rows.some(row=>row.kind==='gap')).toBe(true);
  const expanded=diffExcerpt(diff.lines,0,true);expect(expanded.pages).toBe(3);expect(expanded.total).toBe(1001);
  const rows=Array.from({length:expanded.pages},(_,page)=>{const part=diffExcerpt(diff.lines,page,true);expect(part.rows.length).toBeLessThanOrEqual(DIFF_ROW_LIMIT);return part.rows;}).flat();
  expect(rows).toEqual(diff.lines);expect(rows.some(row=>row.kind==='gap')).toBe(false);
  expect(diffExcerpt(diff.lines,2,false).page).toBe(0);
});
