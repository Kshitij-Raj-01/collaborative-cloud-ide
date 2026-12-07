import { useEffect, useState } from 'react';
import { apiBase } from '../account/client';
import type { EnvironmentView } from './environment';

type App = { status: 'stopped' | 'starting' | 'ready' | 'failed'; generation?: string; projectId?: string; url?: string; error?: string };
export function AppPanel({ room, environment, projects }: { room: string; environment: EnvironmentView | null; projects: { id: string; name: string }[] }) {
  const [app, setApp] = useState<App>({ status: 'stopped' });
  const [owner, setOwner] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [logs, setLogs] = useState('');
  const endpoint = `${apiBase}/api/workspaces/${room}/app`;
  useEffect(() => {
    const controller = new AbortController(); let reading = false;
    const refresh = async () => {
      if (reading) return; reading = true;
      try {
        const response = await fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not read app status.');
        if (!controller.signal.aborted) { setApp(result.app); setOwner(result.owner); }
      } catch (reason) { if (!controller.signal.aborted) { setApp({ status: 'stopped' }); setError(reason instanceof Error ? reason.message : 'App connection failed.'); } }
      finally { reading = false; }
    };
    void refresh(); const timer = setInterval(() => void refresh(), 1000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [endpoint]);
  useEffect(() => { if (!projects.some(item => item.id === projectId)) setProjectId(projects[0]?.id ?? ''); }, [projects, projectId]);
  const start = async () => {
    if (!environment || !projectId || busy) return;
    setBusy(true); setError(''); setLogs('');
    try {
      const response = await fetch(`${endpoint}/start`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ generation: environment.generation, projectId }), signal: AbortSignal.timeout(30000) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not start app.');
      setApp(result.app);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'App startup failed.'); }
    finally { setBusy(false); }
  };
  const readLogs = async () => {
    try { const response = await fetch(`${endpoint}/logs`, { credentials: 'include', cache: 'no-store' }); const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not read app logs.'); setLogs(result.logs); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not read app logs.'); }
  };
  const ready = environment?.runtime === 'react' && environment.status === 'ready' && app.status === 'ready' && app.generation === environment.generation && !!app.url && new URL(app.url).origin !== location.origin;
  return <section aria-label="React app preview" className="app-panel">
    <h3>React app</h3>
    <p className="library-description">Choose a React starter folder, start a React + Vite environment, then run the app. Dependencies are already in the opt-in React image. Restart the environment after shared source edits.</p>
    {environment?.writable && <p>App preview needs a read-only React environment. Stop this one and start React + Vite with Writable runtime files off.</p>}
    {owner && <div className="runtime-controls"><label>Project folder<select aria-label="React project folder" value={projectId} onChange={event => setProjectId(event.target.value)} disabled={busy || app.status === 'ready'}><option value="">Choose a folder</option>{projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
      <button className="save-button" disabled={busy || !projectId || environment?.runtime !== 'react' || environment.status !== 'ready' || !!environment.writable || (app.status === 'ready' && app.generation === environment.generation)} onClick={() => void start()}>{busy ? 'Starting app...' : 'Run React app'}</button></div>}
    {error && <p role="alert" className="file-error">{error}</p>}
    {app.error && <p role="alert" className="file-error">{app.error}</p>}
    <p role="status">App: {ready ? 'ready' : app.status}</p>
    {ready && <><a href={app.url} target="_blank" rel="noopener noreferrer">Open protected preview</a><iframe className="app-preview-frame" title="React app preview" src={app.url} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" /></>}
    {app.status !== 'stopped' && <button className="text-button" onClick={() => void readLogs()}>Show app logs</button>}
    {logs && <pre className="run-output">{logs}</pre>}
  </section>;
}
