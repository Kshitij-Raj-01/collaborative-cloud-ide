import { useEffect, useState } from 'react';
import { apiBase } from '../account/client';
import { mergedRuntimeText } from './runtime-sync';
import { RuntimeLineDiff } from './RuntimeLineDiff';
import { MergeDraftLoader } from './MergeDraftLoader';
import type { RuntimeReview, RuntimeChoice, RuntimeComparison } from './runtime-sync';
import type { EnvironmentView } from './environment';
export function RuntimeFileReview({ room, environment, onResolved }: { room: string; environment: EnvironmentView; onResolved: (value: EnvironmentView) => void }) {
  const [open, setOpen] = useState(false), [revision, setRevision] = useState(0);
  const [review, setReview] = useState<RuntimeReview | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<Record<string, RuntimeChoice['version']>>(()=>Object.create(null));
  const [downloadNotice,setDownloadNotice]=useState('');
  const [drafts,setDrafts]=useState<Record<string,string>>(()=>Object.create(null));
  const [compareRevision,setCompareRevision] = useState(0);
  const [showDiff,setShowDiff] = useState(false);
  const [path, setPath] = useState<string | null>(null), [comparison, setComparison] = useState<RuntimeComparison | null>(null), [compareError,setCompareError] = useState('');
  const endpoint = `${apiBase}/api/workspaces/${room}/environment`;
  useEffect(() => {
    setReview(null); setError(''); setDownloadNotice(''); setChoices(Object.create(null)); setDrafts(Object.create(null)); setPath(null); setComparison(null); setShowDiff(false); if (!open) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`${endpoint}/changes?generation=${environment.generation}`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not review runtime files.');
        if (result.generation !== environment.generation) throw new Error('Runtime changed. Reopen the review.');
        if (!controller.signal.aborted) setReview(result);
      } catch (reason) { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Review failed.'); }
    })(); return () => controller.abort();
  }, [open, revision, endpoint, environment.generation]);
  useEffect(() => {
    setComparison(null); setCompareError(''); if (!path || !review) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const query = new URLSearchParams({ generation: environment.generation, revision: review.revision, entry: String(review.changes.findIndex(item=>item.path===path)) });
        const response = await fetch(`${endpoint}/file?${query}`,{ credentials:'include',cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not compare versions.');
        if(result.path !== path || result.revision !== review.revision) throw new Error('Comparison no longer matches this review.');
        if(!controller.signal.aborted) setComparison(result);
      } catch(reason) { if(!controller.signal.aborted) setCompareError(reason instanceof Error ? reason.message : 'Comparison failed.'); }
    })(); return () => controller.abort();
  },[path,review,endpoint,environment.generation,compareRevision]);
  const act = async (action: 'import' | 'discard' | 'download') => {
    if (busy) return;
    if (action === 'discard' && !confirm('Discard the captured runtime version? Editor files remain unchanged. Download the runtime ZIP first if you need it.')) return;
    let payloadChoices:RuntimeChoice[]=[];
    if(action==='import'){try{payloadChoices=Object.entries(choices).map(([path,version])=>version==='merged'?{path,version,text:mergedRuntimeText(drafts[path]??'')}:{path,version});}catch(reason){setError(reason instanceof Error?reason.message:'Invalid merged text.');return;}}
    const replacements = review?.changes.filter(item=>(choices[item.path]==='merged') || (choices[item.path]==='auto') || (item.conflict && choices[item.path] === 'runtime')).length ?? 0;
    if(action === 'import' && replacements && !confirm(`Apply chosen runtime or merged versions for ${replacements} path(s)? This can replace or delete editor content. Import finishes this capture review; download the runtime ZIP first if needed.`)) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`${endpoint}/${action}${action === 'download' ? `?generation=${environment.generation}` : ''}`, { credentials: 'include', method: action === 'download' ? 'GET' : 'POST', headers: action === 'download' ? {} : { 'Content-Type': 'application/json' }, body: action === 'download' ? undefined : JSON.stringify({ generation: environment.generation, revision: review?.revision, ...(action === 'import' ? { choices: payloadChoices } : {}) }), signal: AbortSignal.timeout(15000) });
      if (action === 'download' && response.ok) {
        const blob = await response.blob(), url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = 'runtime-workspace.zip'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Runtime file operation failed.');
        onResolved(result.environment); setOpen(false); setReview(null);
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Runtime file operation failed.'); }
    finally { setBusy(false); }
  };
  const downloadDraft = (path:string) => {
    setError(''); setDownloadNotice('');
    let url:string|undefined;
    try {
      const text=mergedRuntimeText(drafts[path]??'');
      const blob=new Blob([text],{type:'text/plain;charset=utf-8'});
      url=URL.createObjectURL(blob);
      const link=document.createElement('a');link.href=url;link.download=`${path.split('/').at(-1)}.merged.txt`;link.click();
      setDownloadNotice(`Draft download started for ${path}. Editor and runtime files have not changed.`);
    } catch(reason) { setError(reason instanceof Error?reason.message:'Could not download merged draft.'); }
    finally { if(url){const downloadUrl=url;setTimeout(()=>URL.revokeObjectURL(downloadUrl),1000);} }
  };
  const unresolved = review?.changes.some(item=>item.conflict && !choices[item.path]);
  return <section aria-label="Runtime file changes">
    <h3>Captured runtime files</h3>
    <p className="library-description">Editor files have not been changed. Reconnect and wait for editor synchronization before reviewing. Review uses server-saved files; choose versions per path, then import the combined result atomically. Keeping an editor version skips that runtime change. Resume captured runtime continues working without importing; it keeps the original baseline for later conflict checks.</p>
    <button className="text-button" disabled={busy} onClick={() => { setOpen(true); setRevision(value => value + 1); }}>{open ? 'Refresh file review' : 'Review runtime changes'}</button>
    {(error || environment.captureError || review?.error) && <p role="alert" className="file-error">{error || environment.captureError || review?.error}</p>}
    {open && !review && !error && <p role="status">Loading runtime file review...</p>}
    {open && review && <>
      <p role="status">{review.changes.length} changed path(s) · {review.changes.filter(item => item.conflict).length} conflict(s). Compare a conflict to see whether automatic merge is available.</p>
      <ul className="runtime-change-list">{review.changes.map(item => <li key={item.path}>{item.action} · <code>{item.path}</code> · {item.conflict ? `Conflict: ${item.reason}` : 'Ready to import'}
        <label>Version for {item.path}<select aria-label={`Version for ${item.path}`} disabled={busy} value={choices[item.path] ?? ''} onChange={event=>setChoices(current=>{const next=Object.assign(Object.create(null),current) as Record<string,RuntimeChoice['version']>; if(event.target.value) next[item.path]=event.target.value as RuntimeChoice['version']; else delete next[item.path]; return next;})}>
          <option value="">{item.conflict ? 'Choose a version' : 'Use runtime (safe change)'}</option><option value="editor">Keep editor</option><option value="runtime">Use runtime</option>{item.mergeable&&<option value="merged">Use merged text</option>}{(choices[item.path] === 'auto' || (comparison?.path === item.path && comparison.autoMerge?.available)) && <option value="auto">Automatic semantic merge</option>}
        </select></label>
        {choices[item.path]==='merged'&&<label>Merged text for {item.path}<textarea aria-label={`Merged text for ${item.path}`} rows={5} value={drafts[item.path]??''} disabled={busy} spellCheck={false} onChange={event=>setDrafts(current=>Object.assign(Object.create(null),current,{[item.path]:event.target.value}))}/><span>{new TextEncoder().encode((drafts[item.path]??'').replace(/\r\n?/g,'\n')).length} / 102400 UTF-8 bytes · Whole-file replacement; empty text creates an empty file.</span></label>}

        {choices[item.path]==='merged'&&<MergeDraftLoader key={`${room}:${environment.generation}:${revision}:${item.path}`} path={item.path} value={drafts[item.path]??''} disabled={busy} onLoaded={text=>{setError('');setDownloadNotice('');setDrafts(current=>Object.assign(Object.create(null),current,{[item.path]:text}));}}/>}
        {choices[item.path]==='merged'&&<button className="text-button" disabled={busy} onClick={()=>downloadDraft(item.path)}>Download merged draft for {item.path}</button>}
        <button className="text-button" disabled={busy} onClick={()=>{setComparison(null);setPath(item.path);setCompareRevision(value=>value+1);}}>Compare {item.path}</button>
      </li>)}</ul>
      {!review.changes.length && !review.error && <p>No runtime file changes.</p>}
      {review.conflicts && <p role="status">Both versions are retained. Compare versions and choose Keep editor, Use runtime or Use merged text for file conflicts. Folder choices must stay consistent. Refreshing review resets all choices.</p>}
      {path && <section aria-label="Runtime version comparison" className="runtime-comparison">
        <strong>{path}</strong><button className="text-button" onClick={()=>setPath(null)}>Close comparison</button>
        {compareError && <p role="alert">{compareError}</p>}{!comparison && !compareError && <p role="status">Loading file versions...</p>}
        {comparison?.semantic?.supported && <div aria-label="Symbol conflict review"><h4>Symbol conflict review</h4><p>{comparison.semantic.note}</p><p>Editor changed: {comparison.semantic.editorChanged.join(', ') || 'none'}</p><p>Runtime changed: {comparison.semantic.runtimeChanged.join(', ') || 'none'}</p><p>Overlapping declarations: {comparison.semantic.overlapping.join(', ') || 'none'}</p>{(comparison.semantic.editorSyntaxErrors > 0 || comparison.semantic.runtimeSyntaxErrors > 0) && <p>Syntax errors: editor {comparison.semantic.editorSyntaxErrors}, runtime {comparison.semantic.runtimeSyntaxErrors}. Review the source before importing.</p>}</div>}
        {comparison?.autoMerge && <div aria-label="Automatic merge review"><h4>Automatic merge</h4>{comparison.autoMerge.available ? <><p>Separate declarations changed. Review this proposed text before importing; behavior is not guaranteed by syntax checks.</p><p>Editor: {comparison.autoMerge.editorDeclarations.join(', ') || 'none'} · Runtime: {comparison.autoMerge.runtimeDeclarations.join(', ') || 'none'}</p><button className="text-button" disabled={busy} onClick={() => setChoices(current => Object.assign(Object.create(null), current, { [path]: 'auto' }))}>Use automatic merge for {path}</button><pre aria-label="Proposed automatic merge">{comparison.autoMerge.text}</pre><RuntimeLineDiff label="Editor to proposed merge" before={comparison.editor} after={{ kind: 'file', text: comparison.autoMerge.text }} /></> : <p>{comparison.autoMerge.reason}</p>}</div>}
        {comparison && (['baseline','editor','runtime'] as const).map(version=><div key={version}><h4>{version === 'baseline' ? 'Original snapshot' : version === 'editor' ? 'Current editor' : 'Captured runtime'}</h4>{version!=='baseline'&&choices[path]==='merged'&&comparison[version]?.kind==='file'&&<button className="text-button" disabled={busy} onClick={()=>setDrafts(current=>Object.assign(Object.create(null),current,{[path]:comparison[version]!.text}))}>Copy {version} to merged draft</button>}<pre aria-label={`${version} version`}>{comparison[version] === null ? '(Path absent)' : comparison[version]!.kind === 'folder' ? '(Folder)' : comparison[version]!.text}</pre></div>)}
        {comparison&&<><button className="text-button" aria-expanded={showDiff} onClick={()=>setShowDiff(value=>!value)}>{showDiff?'Hide line differences':'Show line differences'}</button>
          {showDiff&&<><RuntimeLineDiff key={`editor:${path}:${comparison.revision}`} label="Original to editor differences" before={comparison.baseline} after={comparison.editor}/><RuntimeLineDiff key={`runtime:${path}:${comparison.revision}`} label="Original to runtime differences" before={comparison.baseline} after={comparison.runtime}/><RuntimeLineDiff key={`between:${path}:${comparison.revision}`} label="Editor to runtime differences" before={comparison.editor} after={comparison.runtime}/></>}
        </>}
      </section>}
      {downloadNotice&&<p role="status">{downloadNotice}</p>}
      <p className="library-description">Merged drafts stay in this review only. Refresh, closing Runtime or changing the active editor view discards those drafts. Use Download merged draft to keep a plain-text copy before leaving. Load merged draft restores text into this review only. Import finishes this review, including skipped runtime versions. Download the runtime ZIP first to retain them.</p>
      <button className="save-button" disabled={busy || !!unresolved || !!review.error} onClick={() => void act('import')}>Import reviewed changes</button>
    </>}
    {!environment.captureError && <button className="text-button" disabled={busy} onClick={() => void act('download')}>Download runtime ZIP</button>}
    <button className="text-button" disabled={busy} onClick={() => void act('discard')}>Discard runtime changes</button>
  </section>;
}
