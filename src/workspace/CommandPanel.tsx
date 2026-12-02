import { useEffect, useRef, useState } from 'react';
import { apiBase } from '../account/client';
import { commandActive, type CommandView } from './command';
import type { EnvironmentView } from './environment';

type State = { command: CommandView | null; owner: boolean; recovering: boolean; recoveryError: string };
type Pending = { command: string; generation: string; requestId: string };
export function CommandPanel({ room, environment, owner }: { room: string; environment: EnvironmentView | null; owner: boolean }) {
  const [state, setState] = useState<State | null>(null); const [text, setText] = useState(''); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''); const [connectionError, setConnectionError] = useState(''); const [retry, setRetry] = useState(false);
  const pending = useRef<Pending | null>(null); const controller = useRef<AbortController | null>(null); const mutating = useRef(false); const generation = useRef(0);
  const endpoint = `${apiBase}/api/workspaces/${room}/commands`;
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
  const submit = async (action: 'run' | 'cancel' | 'clear') => {
    if (mutating.current) return;
    if (action === 'clear' && !confirm('Clear saved commands and output? This ends retry protection for those requests. Workspace files and the environment stay available.')) return;
    mutating.current = true; ++generation.current; setBusy(true); setError('');
    try {
      if (action === 'run') { pending.current ??= { command: text, generation: environment!.generation, requestId: crypto.randomUUID() }; setRetry(true); }
      const response = await fetch(action === 'run' ? endpoint : `${endpoint}/${action}`, { credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action === 'run' ? pending.current : action === 'cancel' ? { commandId: state?.command?.id } : {}), signal: AbortSignal.any([controller.current!.signal, AbortSignal.timeout(15000)]) });
      const result = await response.json();
      if (!response.ok) { if (action === 'run' && response.status < 500) { pending.current = null; setRetry(false); } throw new Error(result.error ?? 'Command request failed.'); }
      if (!controller.current?.signal.aborted) { setState(current => current ? { ...current, command: result.command } : current); if (action === 'run' || action === 'clear') { pending.current = null; setRetry(false); } }
    } catch (reason) { if (!controller.current?.signal.aborted) setError(reason instanceof Error ? reason.message : 'Command request failed.'); }
    finally { mutating.current = false; setBusy(false); }
  };
  const command = state?.command; const active = !!command && commandActive(command.status); const canRun = owner && state?.owner && environment?.status === 'ready' && !state.recovering && !state.recoveryError;
  return <section className="workspace-commands" aria-label="Workspace commands">
    <h3>Commands</h3>
    <p className="library-description">Non-interactive shell · 10-second foreground budget · 64 KiB output. Commands and output are shared with members and use the environment's saved source snapshot.</p>
    {(connectionError || error || state?.recoveryError) && <p role="alert" className="file-error">{connectionError || error || state?.recoveryError}</p>}
    {owner && state?.owner ? <form className="file-form" onSubmit={event => { event.preventDefault(); void submit('run'); }}>
      <label>Workspace command<textarea aria-label="Workspace command" value={text} onChange={event => setText(event.target.value)} maxLength={2048} rows={2} placeholder="node main.ts" disabled={busy || retry} /></label>
      <div className="runtime-controls"><button className="save-button" type="submit" disabled={!canRun || active || busy || retry || !text.trim()}>Run command</button>
        {retry && <button className="text-button" type="button" disabled={busy} onClick={() => void submit('run')}>Retry command</button>}
        {active && <button className="text-button" type="button" disabled={busy} onClick={() => void submit('cancel')}>Stop command &amp; environment</button>}
      </div>
    </form> : state && <p>Members can view output. Only the owner can run commands.</p>}
    <p role="status" data-testid="command-status">{command?.status.replaceAll('_', ' ') ?? (state?.recovering ? 'recovering' : 'No command yet')}{command?.exitCode !== null && command?.exitCode !== undefined ? ` · Exit ${command.exitCode}` : ''}</p>
    {command && <div className="run-output command-output"><div className="run-details"><code>{command.command}</code><p>Snapshot {command.sourceHash.slice(0, 12)} · {new Date(command.createdAt).toLocaleString()}</p></div>
      {command.stdout && <pre aria-label="Command standard output">{command.stdout}</pre>}{command.stderr && <pre className="run-stderr" aria-label="Command standard error">{command.stderr}</pre>}
      {command.error && <p role="alert" className="file-error">{command.error}</p>}
      {!command.stdout && !command.stderr && !command.error && <p>{active ? 'Waiting for output...' : 'No output.'}</p>}
    </div>}
    {owner && state?.owner && command && !active && <button className="text-button" disabled={busy || !!state.recoveryError} onClick={() => void submit('clear')}>Clear command history</button>}
    <p className="library-description">Source is read-only; use /tmp for temporary files. Cancel, timeout or output limit stops the entire environment. Commands start in /workspace each time; keyboard input and a terminal emulator are not connected yet.</p>
  </section>;
}
