import { useMemo } from 'react';
import { diffExcerpt, lineDiff, DIFF_ROW_LIMIT } from './line-diff';
import type { RuntimeFileVersion } from './runtime-sync';

export function RuntimeLineDiff({ label, before, after }: { label: string; before: RuntimeFileVersion; after: RuntimeFileVersion }) {
  const result=useMemo(()=>{
    if(before?.kind==='folder'||after?.kind==='folder')return null;
    const diff=lineDiff(before?.text??null,after?.text??null);
    return {...diff,...diffExcerpt(diff.lines),changed:diff.lines.some(line=>line.kind!=='context')};
  },[before,after]);
  return <section className="runtime-line-diff" aria-label={label}>
    <h4>{label}</h4>
    {!result ? <p>Folder change. Compare the path versions above.</p> : !result.changed ? <p>No text changes.</p> : <>
      <p className="library-description">− removed from original · + added in this version. Numbers: original / version. An empty final line represents a trailing newline.{before===null?' Original path absent.':''}{after===null?' Version path absent.':''}</p>
      {result.approximate&&<p role="status">Large changed block: showing a replacement comparison; matching lines inside it may appear removed and added.</p>}
      <ol className="diff-lines" aria-label={`${label} lines`}>{result.rows.map((row,index)=><li key={index} className={`diff-${row.kind}`}>{row.kind==='gap'?<span>… {row.count} unchanged lines …</span>:<>
        <span className="diff-location">{row.before??'—'} / {row.after??'—'}</span><span className="diff-sign" aria-label={row.kind}>{row.kind==='added'?'+':row.kind==='removed'?'−':' '}</span><code>{row.text||' '}</code>
      </>}</li>)}</ol>
      {result.truncated&&<p role="status">Showing the first {DIFF_ROW_LIMIT} comparison rows. Use the full versions above to review the remaining text.</p>}
    </>}
  </section>;
}
