import { useEffect,useRef,useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { apiBase } from '../account/client';
import { TERMINAL_INPUT_BYTES,type CommandView } from './command';
import { terminalChunk } from './terminal-input';
import { DEBUG_TIMEOUT_MS } from './command';
export default function InteractiveTerminal({room,command,canInput}:{room:string;command:CommandView;canInput:boolean}){
  const host=useRef<HTMLDivElement>(null),term=useRef<Terminal|null>(null),fit=useRef<FitAddon|null>(null),previous=useRef('');
  const state=useRef({canInput,error:'',total:command.inputBytes??0,queue:'',pending:null as {messageId:string;data:string}|null,busy:false});
  const [error,setError]=useState(''),[retry,setRetry]=useState(false),[bytes,setBytes]=useState(command.inputBytes??0);
  const [breakLine,setBreakLine]=useState(''),[expression,setExpression]=useState('');
  const lifetime=useRef<AbortController|null>(null),retrySend=useRef<()=>void>(()=>{}),enqueue=useRef<(text:string)=>void>(()=>{});
  const endpoint=`${apiBase}/api/workspaces/${room}/commands`;
  state.current.canInput=canInput;state.current.error=error;state.current.total=Math.max(state.current.total,command.inputBytes??0);
  useEffect(()=>{
    const controller=new AbortController();lifetime.current=controller;const current=state.current;
    const pump=async(force=false)=>{
      if(current.busy||(!force&&(!current.canInput||current.error)))return;
      if(!current.pending){if(!current.queue)return;const chunk=terminalChunk(current.queue);current.pending={messageId:crypto.randomUUID(),data:chunk.data};current.queue=chunk.rest;}
      current.busy=true;setRetry(false);
      try{
        const response=await fetch(`${endpoint}/input`,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({commandId:command.id,...current.pending}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(5000)])});
        const result=await response.json();if(!response.ok){if(response.status<500){current.pending=null;current.queue='';}throw new Error(result.error??'Terminal input failed.');}
        if(!controller.signal.aborted){current.pending=null;current.total=Math.max(current.total,result.totalBytes);setBytes(current.total);setError('');}
      }catch(reason){if(!controller.signal.aborted){setError(reason instanceof Error?reason.message:'Input delivery is uncertain. Retry this batch.');setRetry(!!current.pending);}}
      finally{current.busy=false;}
    };
    retrySend.current=()=>{setError('');void pump(true);};
    enqueue.current=text=>{if(!current.canInput||current.error)return;const queued=new TextEncoder().encode(current.queue+(current.pending?.data??'')+text).length;if(current.total+queued>TERMINAL_INPUT_BYTES){setError('Terminal input limit reached (64 KiB). Start a new terminal.');return;}current.queue+=text;};
    const timer=setInterval(()=>void pump(),100);
    return()=>{controller.abort();clearInterval(timer);enqueue.current=()=>{};retrySend.current=()=>{};};
  },[endpoint,command.id]);
  useEffect(()=>{
    const terminal=new Terminal({cols:command.columns??80,rows:command.rows??24,fontSize:13,fontFamily:'ui-monospace, monospace',scrollback:500,disableStdin:true,linkHandler:{activate:()=>{}},theme:{background:'#101418',foreground:'#e7edf4',cursor:'#80b7ff'}}),addon=new FitAddon();
    term.current=terminal;fit.current=addon;previous.current='';terminal.loadAddon(addon);terminal.open(host.current!);terminal.textarea?.setAttribute('aria-label','Terminal input');
    terminal.parser.registerOscHandler(52,()=>true);terminal.parser.registerOscHandler(8,()=>true);
    const data=terminal.onData(text=>enqueue.current(text));let resizeTimer:ReturnType<typeof setTimeout>|undefined;
    const resize=()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{
      if(!state.current.canInput)return;
      addon.fit();const columns=Math.max(10,Math.min(240,terminal.cols)),rows=Math.max(5,Math.min(80,terminal.rows));if(columns!==terminal.cols||rows!==terminal.rows)terminal.resize(columns,rows);
      void fetch(`${endpoint}/resize`,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({commandId:command.id,columns,rows}),signal:AbortSignal.any([lifetime.current!.signal,AbortSignal.timeout(5000)])}).catch(()=>{});
    },200);};
    const observer=new ResizeObserver(resize);observer.observe(host.current!);const subscription=terminal.onResize(()=>{if(state.current.canInput)resize();});
    const timer=setInterval(()=>{if(state.current.canInput)resize();},1500);resize();
    return()=>{clearTimeout(resizeTimer);clearInterval(timer);observer.disconnect();subscription.dispose();data.dispose();terminal.dispose();term.current=null;fit.current=null;};
  },[endpoint,command.id]);
  useEffect(()=>{const terminal=term.current;if(!terminal)return;terminal.options.disableStdin=!canInput||!!error;terminal.textarea?.setAttribute('aria-readonly',String(!canInput||!!error));if(!canInput)terminal.resize(command.columns??80,command.rows??24);else fit.current?.fit();},[canInput,error,command.columns,command.rows]);
  useEffect(()=>{const terminal=term.current;if(!terminal)return;const output=command.stdout;if(!output.startsWith(previous.current)){terminal.reset();previous.current='';}const extra=output.slice(previous.current.length);previous.current=output;if(extra)terminal.write(extra);},[command.stdout]);
  return <section aria-label="Interactive terminal" className="interactive-terminal">
    <p className="library-description">Live PTY · {command.debug ? `${DEBUG_TIMEOUT_MS / 60000} minutes` : '10 minutes maximum, 2 minutes idle'} · {command.debug ? '64' : '512'} KiB output · 64 KiB input / 4096 batches. Input can be echoed into shared output. Only the starting session can type.</p>
    {command.debug && <div aria-label="Node debugger controls"><p className="library-description">Paused on entry. Set a breakpoint, then Continue. The terminal shows source lines and inspected values.</p>
      <div className="runtime-controls">{[['Continue','cont'],['Next','next'],['Step in','step'],['Step out','out'],['Call stack','backtrace'],['Source','list(5)']] .map(([label,value])=><button key={label} className="text-button" disabled={!canInput||!!error} onClick={()=>enqueue.current(`${value}\r`)}>{label}</button>)}</div>
      <div className="runtime-controls"><label>Breakpoint line<input aria-label="Breakpoint line" inputMode="numeric" value={breakLine} onChange={event=>setBreakLine(event.target.value)} /></label><button className="text-button" disabled={!canInput||!!error||!/^[1-9]\d{0,5}$/.test(breakLine)} onClick={()=>enqueue.current(`sb(${Number(breakLine)})\r`)}>Set breakpoint</button></div>
      <div className="runtime-controls"><label>Expression<input aria-label="Debugger expression" maxLength={200} value={expression} onChange={event=>setExpression(event.target.value)} /></label><button className="text-button" disabled={!canInput||!!error||!expression.trim()} onClick={()=>enqueue.current(`exec(${JSON.stringify(expression)})\r`)}>Inspect value</button><button className="text-button" disabled={!canInput||!!error||!expression.trim()} onClick={()=>enqueue.current(`watch(${JSON.stringify(expression)})\r`)}>Watch value</button></div>
    </div>}
    <div ref={host} className="terminal-display" />
    <p role="status" data-testid="terminal-input-status">{canInput?'Input connected':'Read-only output / waiting for input connection'} · {Math.max(bytes,command.inputBytes??0)} / {TERMINAL_INPUT_BYTES} input bytes</p>
    {error&&<p role="alert" className="file-error">{error}</p>}{retry&&<button className="text-button" onClick={()=>retrySend.current()}>Retry terminal input</button>}
    {canInput&&<div className="runtime-controls"><button className="text-button" disabled={!!error} onClick={()=>{term.current?.focus();enqueue.current('\x03');}}>Interrupt (Ctrl+C)</button><button className="text-button" disabled={!!error} onClick={()=>{term.current?.focus();enqueue.current('\x04');}}>Send EOF (Ctrl+D)</button></div>}
  </section>;
}
