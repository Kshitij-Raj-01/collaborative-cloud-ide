import { useLayoutEffect, useRef, useState } from 'react';
import { MAX_BYTES } from '../editor/document';
import { decodeMergedDraft } from './merge-draft';

export function MergeDraftLoader({path,value,disabled,onLoaded}:{path:string;value:string;disabled:boolean;onLoaded:(text:string)=>void}) {
  const reader=useRef<FileReader|null>(null),sequence=useRef(0);
  const [reading,setReading]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const cancel=()=>{sequence.current++;reader.current?.abort();reader.current=null;};
  // Invalidate reads before a changed draft or busy state can accept a late result.
  useLayoutEffect(()=>{cancel();setReading(false);return cancel;},[value,disabled]);
  const load=(file:File)=>{
    cancel();setError('');setNotice('');
    if(file.size>MAX_BYTES){setError('Draft file exceeds 100 KiB.');return;}
    const token=sequence.current,active=new FileReader();reader.current=active;setReading(true);
    active.onerror=()=>{if(sequence.current!==token)return;reader.current=null;setReading(false);setError('Could not read draft file.');};
    active.onload=()=>{
      if(sequence.current!==token)return;
      reader.current=null;setReading(false);
      try {
        const text=decodeMergedDraft(new Uint8Array(active.result as ArrayBuffer));
        if(value&&text!==value&&!confirm(`Replace the current merged draft for ${path}? Editor and runtime files will not change.`))return;
        onLoaded(text);setNotice('Draft loaded locally. Review it before importing shared changes.');
      } catch(reason){setError(reason instanceof Error?reason.message:'Could not load draft.');}
    };
    active.readAsArrayBuffer(file);
  };
  return <div className="merge-draft-loader">
    <label>Load merged draft for {path}<input type="file" aria-label={`Load merged draft for ${path}`} disabled={disabled||reading} onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)load(file);}}/></label>
    {reading&&<><span role="status">Reading draft file...</span><button className="text-button" onClick={()=>{cancel();setReading(false);}}>Cancel draft read</button></>}
    {error&&<p role="alert" className="file-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
  </div>;
}
