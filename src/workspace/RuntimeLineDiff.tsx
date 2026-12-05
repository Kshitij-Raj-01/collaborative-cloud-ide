import { useMemo, useRef, useState } from 'react';
import { diffExcerpt, lineDiff, DIFF_ROW_LIMIT } from './line-diff';
import type { RuntimeFileVersion } from './runtime-sync';

export function RuntimeLineDiff({ label, before, after }: { label: string; before: RuntimeFileVersion; after: RuntimeFileVersion }) {
  const [page,setPage]=useState(0),[expanded,setExpanded]=useState(false);
  const list=useRef<HTMLOListElement>(null);
  const navigate=(value:number)=>{setPage(value);if(list.current)list.current.scrollTop=0;};
  const result=useMemo(()=>{
    if(before?.kind==='folder'||after?.kind==='folder')return null;
    const diff=lineDiff(before?.text??null,after?.text??null);
    return {...diff,changed:diff.lines.some(line=>line.kind!=='context')};
  },[before,after]);
  const excerpt=useMemo(()=>result?diffExcerpt(result.lines,page,expanded):null,[result,page,expanded]);
  return <section className="runtime-line-diff" aria-label={label}>
    <h4>{label}</h4>
    {!result ? <p>Folder change. Compare the path versions above.</p> : !result.changed ? <p>No text changes.</p> : <>
      <p className="library-description">− removed from original · + added in this version. Numbers: original / version. An empty final line represents a trailing newline.{before===null?' Original path absent.':''}{after===null?' Version path absent.':''}</p>
      {result.approximate&&<p role="status">Large changed block: showing a replacement comparison; matching lines inside it may appear removed and added.</p>}
      <button className="text-button" aria-pressed={expanded} onClick={()=>{setExpanded(value=>!value);navigate(0);}}>{expanded?'Collapse unchanged lines':'Show all unchanged lines'}</button>
      <ol ref={list} start={(excerpt?.page??0)*DIFF_ROW_LIMIT+1} className="diff-lines" aria-label={`${label} lines`}>{excerpt!.rows.map((row,index)=><li key={index} className={`diff-${row.kind}`}>{row.kind==='gap'?<span>… {row.count} unchanged lines …</span>:<>
        <span className="diff-location">{row.before??'—'} / {row.after??'—'}</span><span className="diff-sign" aria-label={row.kind}>{row.kind==='added'?'+':row.kind==='removed'?'−':' '}</span><code>{row.text||' '}</code>
      </>}</li>)}</ol>
      {excerpt&&excerpt.truncated&&<nav className="diff-navigation" aria-label={`${label} pages`}>
        <button className="text-button" disabled={excerpt.page===0} onClick={()=>navigate(excerpt.page-1)}>Previous difference page</button>
        <span role="status">Page {excerpt.page+1} of {excerpt.pages} · Rows {excerpt.page*DIFF_ROW_LIMIT+1}–{Math.min((excerpt.page+1)*DIFF_ROW_LIMIT,excerpt.total)} of {excerpt.total}</span>
        <button className="text-button" disabled={excerpt.page===excerpt.pages-1} onClick={()=>navigate(excerpt.page+1)}>Next difference page</button>
      </nav>}
    </>}
  </section>;
}
