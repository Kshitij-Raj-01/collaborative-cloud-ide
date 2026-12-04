import { useEffect, useRef, useState } from 'react';
import { apiBase } from '../account/client';
import { runActive, runnableFile, fileRuntime, runInput, RUN_INPUT_BYTES, type RunView } from './run';

type State = { run: RunView | null; owner: boolean; recovering: boolean; recoveryError: string };
export function RunPanel({ room, fileId, path, enabled }: { room: string; fileId: string | null; path: string; enabled: boolean }) {
  const [state, setState] = useState<State>({ run: null, owner: false, recovering: false, recoveryError: '' });
  const [open, setOpen] = useState(false); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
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
        if (!controller.signal.aborted && stamp === generation.current) { setState(result); setBlocked(false); }
      } catch (reason) { if (!controller.signal.aborted && stamp === generation.current) setError(reason instanceof Error ? reason.message : 'Could not reach the runtime.'); }
      finally { reading = false; }
    };
    void refresh(); const timer = setInterval(() => void refresh(), 500);
    return () => { controller.abort(); clearInterval(timer); };
  }, [endpoint]);
  const submit = async (stop = false) => {
    if (mutating.current) return;
    mutating.current = true; ++generation.current; setBusy(true); setError(''); setOpen(true);
    try {
      if (!stop) request.current ??= { fileId, requestId: crypto.randomUUID(), stdin: runInput(stdin) };
      const response = await fetch(stop ? `${endpoint}/stop` : endpoint, { credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(stop ? { runId: state.run?.id } : request.current), signal: AbortSignal.timeout(15000) });
      const result = await response.json(); if (!response.ok) { if (!stop && [400, 401, 403, 404, 413].includes(response.status)) request.current = null; throw new Error(result.error ?? 'Run request failed.'); }
      setState(current => ({ ...current, run: result.run })); if (!stop) request.current = null;
    } catch (reason) { setError(reason instanceof TypeError ? 'Could not reach the runtime. Retrying reuses the same run request.' : reason instanceof Error ? reason.message : 'Run request failed.'); }
    finally { mutating.current = false; setBusy(false); }
  };
  const clear = async () => {
    if (!confirm('Clear saved run output and snapshots? Shared editor files remain saved.')) return;
    mutating.current = true; ++generation.current; setBusy(true); setError('');
    try {
      const response = await fetch(`${endpoint}/clear`, { credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15000) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not clear run history.');
      setState(current => ({ ...current, run: null })); request.current = null;
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not clear run history.'); }
    finally { mutating.current = false; setBusy(false); }
  };
  const active = !!state.run && runActive(state.run.status);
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
    {(error || state.recoveryError) && <p role="alert" className="file-error run-error">{error || state.recoveryError}</p>}
    {open && <div className="run-output" aria-label="Run output">
      {state.run ? <><div className="run-details">{state.run.path} · {fileRuntime(state.run.path)?.label} · Snapshot {state.run.snapshotHash.slice(0, 12)}</div>
        {state.run.stdout && <pre aria-label="Standard output">{state.run.stdout}</pre>}
        {state.run.stderr && <pre className="run-stderr" aria-label="Standard error">{state.run.stderr}</pre>}
        {state.run.error && <p role="alert" className="file-error">{state.run.error}</p>}
        {!state.run.stdout && !state.run.stderr && !state.run.error && <p>{active ? 'Waiting for output...' : 'No output.'}</p>}
        {state.owner && !active && <button className="text-button" disabled={busy} onClick={() => void clear()}>Clear run history</button>}
      </> : <p>Select a JavaScript, TypeScript or Python file and run it. Python includes its standard library and local source imports. TypeScript uses Node's built-in type stripping. Enter standard input before running. Third-party packages, TSX and interactive input after starting are unavailable.</p>}
    </div>}
  </section>;
}
