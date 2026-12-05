import { useEffect, useRef, useState } from 'react';
import { apiBase } from '../account/client';
import { runActive, runnableFile, fileRuntime, runInput, RUN_INPUT_BYTES, type RunView, type RunSummary } from './run';

type State = { run: RunView | null; history: RunSummary[]; owner: boolean; recovering: boolean; recoveryError: string };
export function RunPanel({ room, fileId, path, enabled }: { room: string; fileId: string | null; path: string; enabled: boolean }) {
  const [state, setState] = useState<State>({ run: null, history: [], owner: false, recovering: false, recoveryError: '' });
  const [open, setOpen] = useState(false); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState<RunView | null>(null); const [reviewError, setReviewError] = useState('');
  const [stdin, setStdin] = useState('');
  const request = useRef<{ fileId: string | null; requestId: string; stdin: string } | null>(null); const generation = useRef(0); const mutating = useRef(false);
  const endpoint = `${apiBase}/api/workspaces/${room}/run`;
  useEffect(() => {
    const controller = new AbortController(); let reading = false;
    const refresh = async () => {
      if (reading || mutating.current) return;
      reading = true; const stamp = ++generation.current;
      try {
        const response = await fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
        const result = await response.json();
        if (!response.ok) { if ([401, 403, 404].includes(response.status)) setBlocked(true); throw new Error(result.error ?? 'Could not read run status.'); }
        if (!controller.signal.aborted && stamp === generation.current) { setState(result); setBlocked(false); setConnectionError(''); }
      } catch (reason) { if (!controller.signal.aborted && stamp === generation.current) { setBlocked(true); setState({ run: null, history: [], owner: false, recovering: false, recoveryError: '' }); setReviewed(null); setConnectionError(reason instanceof Error ? reason.message : 'Could not reach the runtime.'); } }
      finally { reading = false; }
    };
    void refresh(); const timer = setInterval(() => void refresh(), 500);
    return () => { controller.abort(); clearInterval(timer); };
  }, [endpoint]);
  const selectedKnown = state.history.some(item => item.id === selectedId);
  const selectedIsLatest = !!selectedId && state.run?.id === selectedId;
  useEffect(() => {
    setReviewed(null); setReviewError('');
    if (!open || blocked || !selectedId || !selectedKnown || selectedIsLatest) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`${endpoint}/${selectedId}`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not load this run.');
        if (result.run?.id !== selectedId || result.run?.room !== room) throw new Error('Run response does not match the selection.');
        if (!controller.signal.aborted) setReviewed(result.run);
      } catch (reason) { if (!controller.signal.aborted) setReviewError(reason instanceof Error ? reason.message : 'Could not load this run.'); }
    })();
    return () => controller.abort();
  }, [endpoint, room, open, blocked, selectedId, selectedKnown, selectedIsLatest]);
  const submit = async (stop = false) => {
    if (mutating.current) return;
    mutating.current = true; ++generation.current; setBusy(true); setError(''); setOpen(true);
    try {
      if (!stop) request.current ??= { fileId, requestId: crypto.randomUUID(), stdin: runInput(stdin) };
      const response = await fetch(stop ? `${endpoint}/stop` : endpoint, { credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(stop ? { runId: state.run?.id } : request.current), signal: AbortSignal.timeout(15000) });
      const result = await response.json(); if (!response.ok) { if (!stop && [400, 401, 403, 404, 413].includes(response.status)) request.current = null; throw new Error(result.error ?? 'Run request failed.'); }
      setState(current => ({ ...current, run: result.run })); if (!stop) { request.current = null; setSelectedId(null); setReviewed(null); }
    } catch (reason) { setError(reason instanceof TypeError ? 'Could not reach the runtime. Retrying reuses the same run request.' : reason instanceof Error ? reason.message : 'Run request failed.'); }
    finally { mutating.current = false; setBusy(false); }
  };
  const clear = async () => {
    if (!confirm('Clear all saved run output, input and snapshots? This ends retry protection for these runs. Shared editor files remain saved.')) return;
    mutating.current = true; ++generation.current; setBusy(true); setError('');
    try {
      const response = await fetch(`${endpoint}/clear`, { credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15000) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not clear run history.');
      setState(current => ({ ...current, run: null, history: [] })); request.current = null; setSelectedId(null); setReviewed(null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not clear run history.'); }
    finally { mutating.current = false; setBusy(false); }
  };
  const active = !!state.run && runActive(state.run.status);
  const reviewing = !!selectedId && selectedKnown && !selectedIsLatest;
  const run = reviewing ? (reviewed?.id === selectedId ? reviewed : null) : state.run;
  const runnable = !!fileId && runnableFile(path);
  return <section className="run-panel" aria-label="Code execution">
    <div className="run-toolbar"><strong>RUN</strong>
      <button className="save-button" disabled={!state.owner || !runnable || !enabled || active || busy || blocked || state.recovering || !!state.recoveryError} title={runnable ? `Run a saved workspace snapshot with ${fileRuntime(path)!.label}` : 'Select a JavaScript, TypeScript or Python file'} onClick={() => void submit()}>{request.current ? 'Retry run' : 'Run file'}</button>
      {state.owner && active && <button className="text-button" disabled={busy} onClick={() => void submit(true)}>Stop run</button>}
      <span role="status" data-testid="run-status">{state.run?.status.replaceAll('_', ' ') ?? (state.recovering ? 'Recovering' : 'Ready')}</span>
      {state.run?.exitCode !== null && state.run?.exitCode !== undefined && <span>Exit {state.run.exitCode}</span>}
      <button className="text-button run-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'Hide output' : 'Show output'}</button>
    </div>
    <p className="run-note">{state.owner ? `Selected runtime: ${fileRuntime(path)?.label ?? 'choose a runnable file'} · saved shared snapshot · 5 seconds · no network · read-only source` : 'Workspace output is shared. Only the owner can start or stop a run.'}</p>
    {state.owner && <label className="run-input">Standard input
      <textarea aria-label="Standard input" rows={3} value={stdin} disabled={!enabled || busy || active || blocked || !!request.current} onChange={event => setStdin(event.target.value)} placeholder="Input sent before the run, then EOF" />
      <span>{new TextEncoder().encode(stdin.replace(/\r\n?/g, '\n')).length} / {RUN_INPUT_BYTES} UTF-8 bytes · Captured with the run; output is shared.</span>
    </label>}
    {(connectionError || error || state.recoveryError) && <p role="alert" className="file-error run-error">{connectionError || error || state.recoveryError}</p>}
    {open && <div className="run-output" aria-label="Run output">
      {!!state.history.length && <label className="command-history">Run history
        <select aria-label="Run history" value={selectedKnown ? selectedId! : ''} onChange={event => { setSelectedId(event.target.value || null); setReviewed(null); setReviewError(''); }}>
          <option value="">Latest run (live)</option>
          {state.history.map((item, index) => <option key={item.id} value={item.id}>{index === 0 ? 'Latest' : `Earlier ${index}`} · {item.path} · {item.status.replaceAll('_', ' ')} · {new Date(item.createdAt).toLocaleString()}</option>)}
        </select>
      </label>}
      {reviewing && <p role="status" data-testid="run-review-status">{reviewError || (run ? `Earlier run · ${run.status.replaceAll('_', ' ')}${run.exitCode !== null ? ` · Exit ${run.exitCode}` : ''}` : 'Loading earlier run...')}</p>}
      {run ? <><div className="run-details">{run.path} · {fileRuntime(run.path)?.label} · Snapshot {run.snapshotHash.slice(0, 12)} · {new Date(run.createdAt).toLocaleString()}</div>
        {run.stdout && <pre aria-label="Standard output">{run.stdout}</pre>}
        {run.stderr && <pre className="run-stderr" aria-label="Standard error">{run.stderr}</pre>}
        {run.error && <p role="alert" className="file-error">{run.error}</p>}
        {!run.stdout && !run.stderr && !run.error && <p>{runActive(run.status) ? 'Waiting for output...' : 'No output.'}</p>}
      </> : !reviewing && <p>Select a JavaScript, TypeScript or Python file and run it. Python includes its standard library and local source imports. TypeScript uses Node's built-in type stripping. Enter standard input before running. Third-party packages, TSX and interactive input after starting are unavailable.</p>}
      {state.owner && state.run && !active && <button className="text-button" disabled={busy || !!request.current || !!state.recoveryError} onClick={() => void clear()}>Clear run history</button>}
    </div>}
  </section>;
}
