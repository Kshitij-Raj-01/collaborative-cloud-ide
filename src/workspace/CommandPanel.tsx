import { lazy,Suspense,useEffect, useRef, useState } from 'react';
import { runInput, RUN_INPUT_BYTES } from './run';
import { apiBase } from '../account/client';
import { commandActive, type CommandView, type CommandSummary } from './command';
import type { EnvironmentView } from './environment';
import { nodeDiagnostics, reactDiagnostics } from './diagnostics';

const InteractiveTerminal=lazy(()=>import('./InteractiveTerminal'));
type State = { inputReady?:boolean; command: CommandView | null; history: CommandSummary[]; owner: boolean; recovering: boolean; recoveryError: string };
type Pending = { interactive:boolean; stdin: string; command: string; debugFileId?: string; projectId?: string; scriptName?: string; generation: string; requestId: string };
export function CommandPanel({ room, environment, owner, projects, onDiagnostic }: { room: string; environment: EnvironmentView | null; owner: boolean; projects: { id: string; name: string }[]; onDiagnostic: (projectId: string, path: string, line: number, column: number) => void }) {
  const [state, setState] = useState<State | null>(null); const [text, setText] = useState(''); const [busy, setBusy] = useState(false);
  const [interactive,setInteractive]=useState(false);
  const [projectId,setProjectId]=useState(''); const [checking,setChecking]=useState(false);
  const [scripts, setScripts] = useState<{ names: string[]; runtime: 'node' | 'react' } | null>(null);
  const [scriptName, setScriptName] = useState('');
  const [stdin,setStdin] = useState('');
  const [error, setError] = useState(''); const [connectionError, setConnectionError] = useState(''); const [retry, setRetry] = useState(false);
  const pending = useRef<Pending | null>(null); const controller = useRef<AbortController | null>(null); const mutating = useRef(false); const generation = useRef(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState<CommandView | null>(null); const [reviewError, setReviewError] = useState('');
  const endpoint = `${apiBase}/api/workspaces/${room}/commands`;
  useEffect(() => { if (!projects.some(project => project.id === projectId)) setProjectId(projects[0]?.id ?? ''); }, [projects, projectId]);
  useEffect(() => {
    setScripts(null); setScriptName(''); if (!projectId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`${apiBase}/api/workspaces/${room}/app/project?projectId=${encodeURIComponent(projectId)}`, { credentials: 'include', cache: 'no-store', signal: controller.signal });
        if (!response.ok) return;
        const result = await response.json();
        if (!controller.signal.aborted && Array.isArray(result.scripts) && (result.runtime === 'node' || result.runtime === 'react')) {
          const names = result.scripts.filter((name: unknown) => typeof name === 'string');
          setScripts({ names, runtime: result.runtime }); setScriptName(names[0] ?? '');
        }
      } catch { /* A missing project manifest leaves manual commands available. */ }
    })();
    return () => controller.abort();
  }, [room, projectId]);
  useEffect(() => {
    const lifetime = new AbortController(); controller.current = lifetime; let reading = false;
    const refresh = async () => {
      if (reading || mutating.current) return; reading = true; const stamp = ++generation.current;
      try {
        const response = await fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not load command output.');
        if (!lifetime.signal.aborted && stamp === generation.current) { setState(result); setConnectionError(''); }
      } catch (reason) { if (!lifetime.signal.aborted && stamp === generation.current) { setState(null); setConnectionError(reason instanceof Error ? reason.message : 'Command service unavailable.'); } }
      finally { reading = false; }
    };
    void refresh(); const timer = setInterval(() => void refresh(), 500); return () => { lifetime.abort(); clearInterval(timer); };
  }, [endpoint]);
  const selectedKnown = !!state?.history.some(item => item.id === selectedId);
  const selectedIsLatest = !!selectedId && state?.command?.id === selectedId;
  useEffect(() => {
    setReviewed(null); setReviewError('');
    if (!selectedId || !selectedKnown || selectedIsLatest) return;
    const lifetime = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`${endpoint}/${selectedId}`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not load this command.');
        if (!lifetime.signal.aborted) setReviewed(result.command);
      } catch (reason) { if (!lifetime.signal.aborted) setReviewError(reason instanceof Error ? reason.message : 'Could not load this command.'); }
    })();
    return () => lifetime.abort();
  }, [endpoint, selectedId, selectedKnown, selectedIsLatest]);
  const submit = async (action: 'run' | 'cancel' | 'clear', preset?: string, debugFileId?: string, selectedScript?: string) => {
    if (mutating.current) return;
    if (action === 'clear' && !confirm('Clear saved commands and output? This ends retry protection for those requests. Workspace files and the environment stay available.')) return;
    mutating.current = true; ++generation.current; setBusy(true); setError('');
    try {
      if (action === 'run') { pending.current ??= { interactive: debugFileId ? true : preset || selectedScript ? false : interactive, stdin: preset || debugFileId || selectedScript ? '' : interactive?'':runInput(stdin), command: debugFileId || selectedScript ? '' : preset ?? text, ...(debugFileId ? { debugFileId } : {}), ...(selectedScript ? { projectId, scriptName: selectedScript } : {}), generation: environment!.generation, requestId: crypto.randomUUID() }; setRetry(true); }
      const response = await fetch(action === 'run' ? endpoint : `${endpoint}/${action}`, { credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action === 'run' ? pending.current : action === 'cancel' ? { commandId: state?.command?.id } : {}), signal: AbortSignal.any([controller.current!.signal, AbortSignal.timeout(15000)]) });
      const result = await response.json();
      if (!response.ok) { if (action === 'run' && response.status < 500) { pending.current = null; setRetry(false); } throw new Error(result.error ?? 'Command request failed.'); }
      if (!controller.current?.signal.aborted) { setState(current => current ? { ...current, inputReady:false, command: result.command, ...(action === 'clear' ? { history: [] } : {}) } : current); if (action === 'run' || action === 'clear') { pending.current = null; setRetry(false); setSelectedId(null); setReviewed(null); } }
    } catch (reason) { if (!controller.current?.signal.aborted) setError(reason instanceof Error ? reason.message : 'Command request failed.'); }
    finally { mutating.current = false; setBusy(false); }
  };
  const latest = state?.command; const active = !!latest && commandActive(latest.status);
  const reviewing = !!selectedId && selectedKnown && !selectedIsLatest;
  const command = reviewing ? (reviewed?.id === selectedId ? reviewed : null) : latest; const canRun = owner && state?.owner && environment?.status === 'ready' && !state.recovering && !state.recoveryError;
  const output = command ? `${command.stdout}\n${command.stderr}` : '';
  const reactErrors = command?.status === 'failed' ? reactDiagnostics(command.command, output, projects) : [];
  const nodeErrors = command?.status === 'failed' ? nodeDiagnostics(command.command, output, projects) : [];
  const diagnostics = reactErrors.length ? reactErrors : nodeErrors;
  const checkProject = async () => {
    if (!canRun || active || busy || retry || checking || !projectId) return;
    setChecking(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/workspaces/${room}/app/project?projectId=${encodeURIComponent(projectId)}`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(5000) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not identify the project check.');
      if (typeof result.checkCommand !== 'string' || !result.checkCommand || result.checkCommand.length > 2048) throw new Error('Project check is unavailable. Restart the local server.');
      if (environment?.runtime !== result.runtime) throw new Error('Run this project first to start its matching runtime.');
      setInteractive(false);
      await submit('run', result.checkCommand);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Project check failed.'); }
    finally { setChecking(false); }
  };
  const debugProject = async () => {
    if (!canRun || active || busy || retry || checking || !projectId || environment?.runtime !== 'node') return;
    setChecking(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/workspaces/${room}/app/project?projectId=${encodeURIComponent(projectId)}`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(5000) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not identify the Node entry file.');
      if (result.runtime !== 'node' || !result.debugFileId) throw new Error('Choose a Node project and its matching Node environment.');
      setInteractive(true); await submit('run', undefined, result.debugFileId);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Debugger could not start.'); }
    finally { setChecking(false); }
  };
  return <section className="workspace-commands" aria-label="Workspace commands">
    <h3>Commands</h3>
    <p className="library-description">Finite commands: 10 seconds. Interactive terminals: 10 minutes maximum and 2 minutes idle; Node debugger sessions: 5 minutes. Terminals keep up to 512 KiB output; other commands keep 64 KiB. Commands and output are shared with members and use the environment's current working files. Writable commands identify their initial base snapshot.</p>
    {(connectionError || error || state?.recoveryError) && <p role="alert" className="file-error">{connectionError || error || state?.recoveryError}</p>}
    {owner && state?.owner ? <form className="file-form" onSubmit={event => { event.preventDefault(); void submit('run'); }}>
      <label>Workspace command<textarea aria-label="Workspace command" value={text} onChange={event => setText(event.target.value)} maxLength={2048} rows={2} placeholder={interactive ? '/bin/sh -i' : environment?.runtime === 'python' ? 'python -E -s -B -u main.py' : 'node main.ts'} disabled={busy || retry} /></label>
      <label><input type="checkbox" aria-label="Interactive terminal mode" checked={interactive} disabled={busy||retry||active} onChange={event=>setInteractive(event.target.checked)}/> Interactive terminal mode (10 minutes maximum; live keystrokes)</label>
      <label>Command standard input<textarea aria-label="Command standard input" value={stdin} onChange={event=>setStdin(event.target.value)} rows={3} placeholder="Optional input sent before execution, then EOF" disabled={busy || retry || interactive} /></label>
      <p className="library-description">{new TextEncoder().encode(stdin.replace(/\r\n?/g,'\n')).length} / {RUN_INPUT_BYTES} UTF-8 bytes. Captured with this request; a program can print input into shared output.</p>
      <div className="runtime-controls"><button className="save-button" type="submit" disabled={!canRun || active || busy || retry || !text.trim()}>Run command</button>
        {retry && <button className="text-button" type="button" disabled={busy} onClick={() => void submit('run')}>Retry command</button>}
        {active && <button className="text-button" type="button" disabled={busy} onClick={() => void submit('cancel')}>Stop command &amp; environment</button>}
      </div>
      {!!projects.length && <div className="runtime-controls"><label>Project to check<select aria-label="Project to check" value={projectId} onChange={event=>setProjectId(event.target.value)} disabled={checking || busy || retry}>{projects.map(project=><option key={project.id} value={project.id}>{project.name}</option>)}</select></label><button className="save-button" type="button" disabled={!canRun || active || busy || retry || checking || !projectId} onClick={()=>void checkProject()}>{checking ? 'Checking project...' : 'Check project'}</button>{environment?.runtime === 'node' && <button className="save-button" type="button" disabled={!canRun || active || busy || retry || checking || !projectId} onClick={()=>void debugProject()}>Debug Node project</button>}</div>}
      {!!scripts?.names.length && <div className="runtime-controls"><label>Package script<select aria-label="Package script" value={scriptName} onChange={event => setScriptName(event.target.value)} disabled={busy || retry}>{scripts.names.map(name => <option key={name} value={name}>{name}</option>)}</select></label><button className="save-button" type="button" disabled={!canRun || active || busy || retry || checking || !scriptName || environment?.runtime !== scripts.runtime} onClick={() => void submit('run', undefined, undefined, scriptName)}>Run package script</button><span className="library-description">Saved package.json · 2-minute limit · no project network</span></div>}
      {!!projects.length && <p className="library-description">Quick check runs TypeScript without output for React or checks the Node entry file's syntax. Results appear in shared command output. The finite command limit is 10 seconds.</p>}
    </form> : state && <p>Members can view output. Only the owner can run commands.</p>}
    <p role="status">Latest command: <span data-testid="command-status">{latest?.status.replaceAll('_', ' ') ?? (state?.recovering ? 'recovering' : 'No command yet')}{latest?.exitCode !== null && latest?.exitCode !== undefined ? ` · Exit ${latest.exitCode}` : ''}</span></p>
    {!!state?.history.length && <label className="command-history">Command history
      <select aria-label="Command history" value={selectedKnown ? selectedId! : ''} onChange={event => setSelectedId(event.target.value || null)}>
        <option value="">Latest command (live)</option>
        {state.history.map((item, index) => <option key={item.id} value={item.id}>{index === 0 ? 'Latest' : `Earlier ${index}`} · {item.status.replaceAll('_', ' ')} · {item.command.replaceAll('\n', ' ').slice(0, 80)}</option>)}
      </select>
    </label>}
    {reviewing && <p role="status" data-testid="command-review-status">{reviewError || (command ? `Earlier command · ${command.status.replaceAll('_', ' ')}${command.exitCode !== null ? ` · Exit ${command.exitCode}` : ''}` : 'Loading earlier command...')}</p>}
    {command && <div className="run-output command-output"><div className="run-details"><code>{command.command}</code><p>{command.writable ? 'Base snapshot' : 'Snapshot'} {command.sourceHash.slice(0, 12)} · {new Date(command.createdAt).toLocaleString()}</p></div>
      {command.interactive&&<Suspense fallback={<p>Loading terminal...</p>}><InteractiveTerminal key={command.id} room={room} command={command} canInput={!!state?.inputReady&&command.status==='running'&&command.id===latest?.id&&!busy&&!retry}/></Suspense>}
      {command.stdout && <pre aria-label="Command standard output">{command.stdout}</pre>}{command.stderr && <pre className="run-stderr" aria-label="Command standard error">{command.stderr}</pre>}
      {!!diagnostics.length && <div className="command-diagnostics"><strong>{reactErrors.length ? 'React type errors' : 'Node syntax errors'}</strong><p className="library-description">Select an error to open its current file and line. The source may have changed since this check.</p>{diagnostics.map((item, index) => <button className="text-button" type="button" key={`${item.path}:${item.line}:${item.column}:${index}`} onClick={() => onDiagnostic(item.projectId, item.path, item.line, item.column)}>Open diagnostic {item.path}:{item.line}:{item.column} {item.code} — {item.message}</button>)}</div>}
      {command.error && <p role="alert" className="file-error">{command.error}</p>}
      {!command.stdout && !command.stderr && !command.error && <p>{commandActive(command.status) ? 'Waiting for output...' : 'No output.'}</p>}
    </div>}
    {owner && state?.owner && command && <button className="text-button" type="button" disabled={busy || retry} onClick={() => setText(command.command)}>Copy command to input</button>}
    {owner && state?.owner && latest && !active && <button className="text-button" disabled={busy || !!state.recoveryError} onClick={() => void submit('clear')}>Clear command history</button>}
    <p className="library-description">{environment?.writable ? 'Runtime files are writable within 16 MiB. After commands finish, stop the environment to capture text changes for import. Cancellation/timeouts stop immediately without retaining uncaptured changes.' : 'Source is read-only; use /tmp for temporary files.'} Cancel, timeout or output limit stops the entire environment. Commands start in /workspace each time; Finite input ends at EOF. Interactive mode supports live terminal input; Stop command & environment removes the whole generation.</p>
  </section>;
}
