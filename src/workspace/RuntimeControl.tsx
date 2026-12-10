import { useEffect, useRef, useState } from 'react';
import { SquareTerminal } from 'lucide-react';
import { sidePanelKeyDown, toggleSidePanel } from './side-panel';
import { apiBase } from '../account/client';
import { environmentActive, environmentProfile, type EnvironmentRuntime, type EnvironmentView } from './environment';
import { RuntimeFileReview } from './RuntimeFileReview';
import { CommandPanel } from './CommandPanel';
import { AppPanel } from './AppPanel';

type State = { environment: EnvironmentView | null; owner: boolean; recovering: boolean; recoveryError: string };
type Operation = { action: 'start' | 'stop' | 'resume'; requestId: string; generation?: string; runtime?: EnvironmentRuntime; writable?: boolean };
function RuntimeView({ room, enabled, projects, onDiagnostic }: { room: string; enabled: boolean; projects: { id: string; name: string }[]; onDiagnostic: (projectId: string, path: string, line: number, column: number) => void }) {
  const [state, setState] = useState<State | null>(null); const [error, setError] = useState(''); const [connectionError, setConnectionError] = useState('');
  const [writable, setWritable] = useState(false);
  const [runtime, setRuntime] = useState<EnvironmentRuntime>('node');
  const [busy, setBusy] = useState(false); const [pending, setPending] = useState<Operation | null>(null);
  const controller = useRef<AbortController | null>(null); const mutating = useRef(false); const generation = useRef(0);
  const endpoint = `${apiBase}/api/workspaces/${room}/environment`;
  useEffect(() => {
    const lifetime = new AbortController(); controller.current = lifetime; let reading = false;
    const refresh = async () => {
      if (reading || mutating.current) return; reading = true; const stamp = ++generation.current;
      try {
        const response = await fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(3000)]) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not read runtime state.');
        if (!lifetime.signal.aborted && stamp === generation.current) {
          setState(result); setConnectionError('');
          setPending(current => current && ((['start','resume'].includes(current.action) && result.environment?.status === 'ready') || (current.action === 'stop' && ['stopped', 'failed'].includes(result.environment?.status))) ? null : current);
        }
      } catch (reason) { if (!lifetime.signal.aborted && stamp === generation.current) { setState(null); setConnectionError(reason instanceof Error ? reason.message : 'Runtime connection failed.'); } }
      finally { reading = false; }
    };
    void refresh(); const timer = setInterval(() => void refresh(), 750);
    return () => { lifetime.abort(); clearInterval(timer); };
  }, [endpoint]);
  const submit = async (operation: Operation) => {
    if (mutating.current) return; mutating.current = true; ++generation.current; setBusy(true); setPending(operation); setError('');
    try {
      const response = await fetch(`${endpoint}/${operation.action}`, { credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: operation.requestId, ...(operation.action === 'start' ? { runtime: operation.runtime, writable: operation.writable } : {}), ...(operation.generation ? { generation: operation.generation } : {}) }), signal: AbortSignal.any([controller.current!.signal, AbortSignal.timeout(15000)]) });
      const result = await response.json(); if (!response.ok) { if (response.status < 500) setPending(null); throw new Error(result.error ?? 'Runtime request failed.'); }
      if (!controller.current?.signal.aborted) { setState(current => current ? { ...current, environment: result.environment } : current); setPending(null); }
    } catch (reason) { if (!controller.current?.signal.aborted) setError(reason instanceof Error ? reason.message : 'The runtime result is uncertain. Retry uses the same request.'); }
    finally { mutating.current = false; setBusy(false); }
  };
  const environment = state?.environment; const active = environment && environmentActive(environment.status);
  return <>
    <p className="library-description">Start to run commands against saved shared files. Stop to capture writable files for review. Resume keeps captured runtime text; a fresh start uses saved editor files after import/discard.</p>
    <p role="status" data-testid="environment-status">{state?.recovering ? 'recovering' : environment?.status ?? (state ? 'stopped' : 'connecting')}</p>
    {(connectionError || error || state?.recoveryError) && <p role="alert" className="file-error">{connectionError || error || state?.recoveryError}</p>}
    {state?.owner && <label className="command-history">Environment runtime
      <select aria-label="Environment runtime" value={active || environment?.pendingChanges ? environment!.runtime ?? 'node' : runtime} disabled={!enabled || !!active || busy || !!pending || !!environment?.pendingChanges || state.recovering || !!state.recoveryError} onChange={event => setRuntime(event.target.value as EnvironmentRuntime)}>
        <option value="node">Node.js 24</option><option value="python">Python 3.14</option><option value="react">React + Vite</option>
      </select>
    </label>}
    {state?.owner && <label className="runtime-write-toggle"><input type="checkbox" aria-label="Writable runtime files" checked={active || environment?.pendingChanges ? !!environment?.writable : writable} disabled={!enabled || !!active || busy || !!pending || !!environment?.pendingChanges || state.recovering || !!state.recoveryError} onChange={event => setWritable(event.target.checked)} /> Writable runtime files (16 MiB; finish commands, then stop to review/import text changes)</label>}
    {state?.owner && environment?.pendingChanges && !active && <RuntimeFileReview room={room} environment={environment} onResolved={value => setState(current => current ? { ...current, environment: value } : current)} />}
    {state?.owner ? <div className="runtime-controls">
      {environment?.pendingChanges && !environment.captureError && !active && <button className="save-button" disabled={!enabled||busy||!!pending||state.recovering||!!state.recoveryError} onClick={()=>void submit({action:'resume',requestId:crypto.randomUUID(),generation:environment.generation})}>Resume captured runtime</button>}
      <button className="save-button" disabled={!enabled || !!active || busy || !!pending || !!environment?.pendingChanges || state.recovering || !!state.recoveryError} onClick={() => void submit({ action: 'start', requestId: crypto.randomUUID(), runtime, writable })}>Start environment</button>
      <button className="text-button" disabled={!active || busy || state.recovering} onClick={() => void submit({ action: 'stop', requestId: crypto.randomUUID(), generation: environment!.generation })}>Stop environment</button>
      {pending && !busy && <button className="text-button" onClick={() => void submit(pending)}>Retry runtime request</button>}
    </div> : state && <p>Only the owner can start or stop the environment.</p>}
    {environment?.error && <p role="status">{environment.error}</p>}
    {state && <CommandPanel room={room} environment={environment ?? null} owner={state.owner} projects={projects} onDiagnostic={onDiagnostic} />}
    {state && <AppPanel room={room} environment={environment ?? null} projects={projects} enabled={enabled} />}
    <details className="runtime-metadata"><summary>Environment details and limits</summary>
      {environment && <dl className="runtime-details"><dt>Runtime</dt><dd>{environmentProfile(environment.runtime).label}</dd><dt>Saved files</dt><dd>{environment.fileCount}</dd>{environment.resumedFrom&&<><dt>Resumed from</dt><dd><code>{environment.resumedFrom}</code></dd></>}<dt>Base source snapshot</dt><dd><code>{environment.sourceHash.slice(0, 12)}</code></dd><dt>Session ends</dt><dd>{new Date(environment.expiresAt).toLocaleString()}</dd><dt>Started</dt><dd>{new Date(environment.createdAt).toLocaleString()}</dd></dl>}
      <p className="library-description">{environmentProfile(environment?.runtime ?? runtime).label} · no app network · {environment?.writable ? '16 MiB writable working copy; editor source stays separate' : 'read-only source'} · {environment?.runtime === 'react' ? '384' : '128'} MiB RAM · one CPU. Declared npm packages are prepared automatically for Node/React commands. Saved code and file-tree edits live reload for running apps; pending/offline edits wait for sync. Sessions stop after 15 minutes or when a starting or command session ends. Run file uses separate jobs. Interactive terminal sessions last up to 10 minutes with a 2-minute idle limit. React and Node apps have a protected preview in read-only mode.</p>
    </details>
  </>;
}
export function RuntimeControl({ room, enabled, projects, onDiagnostic }: { room: string; enabled: boolean; projects: { id: string; name: string }[]; onDiagnostic: (projectId: string, path: string, line: number, column: number) => void }) {
  const dialog = useRef<HTMLDialogElement>(null); const [open, setOpen] = useState(false);
  return <><button className="text-button" title="Runtime" onClick={() => { toggleSidePanel(dialog.current); setOpen(!!dialog.current?.open); }}><SquareTerminal size={20} /><span>Runtime</span></button>
    <dialog ref={dialog} className="workspace-library workbench-dock" aria-label="Workspace runtime" onKeyDown={sidePanelKeyDown} onClose={() => setOpen(false)}>
      <div className="library-heading"><h2>Workspace runtime</h2><button className="text-button" onClick={() => dialog.current?.close()}>Close runtime</button></div>
      {open && <RuntimeView room={room} enabled={enabled} projects={projects} onDiagnostic={(projectId, path, line, column) => { dialog.current?.close(); onDiagnostic(projectId, path, line, column); }} />}
    </dialog>
  </>;
}
