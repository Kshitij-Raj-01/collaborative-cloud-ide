import { useEffect, useRef, useState } from 'react';
import { apiBase } from '../account/client';
import { environmentActive, type EnvironmentView } from './environment';
import { commandActive } from './command';

type App = { status: 'stopped' | 'starting' | 'ready' | 'failed'; generation?: string; projectId?: string; runtime?: 'react' | 'node'; hmr?: boolean; revision?: string; url?: string; error?: string };
type Project = { id: string; name: string };
export function AppPanel({ room, environment, projects, enabled }: { room: string; environment: EnvironmentView | null; projects: Project[]; enabled: boolean }) {
  const [app, setApp] = useState<App>({ status: 'stopped' });
  const [owner, setOwner] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState('');
  const [error, setError] = useState('');
  const [logs, setLogs] = useState('');
  const [frame, setFrame] = useState<{ key: string; url: string } | null>(null);
  const launchController = useRef<AbortController | null>(null);
  const endpoint = `${apiBase}/api/workspaces/${room}/app`;
  useEffect(() => () => launchController.current?.abort(), []);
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
  const downloadProject = async () => {
    if (!projectId || downloading) return;
    setDownloading(true); setError(''); setDownloadNotice('');
    try {
      const response = await fetch(`${apiBase}/api/workspaces/${room}/export?projectId=${encodeURIComponent(projectId)}`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? 'Project export failed.'); }
      if (!response.headers.get('content-type')?.startsWith('application/zip')) throw new Error('The export server is outdated. Restart npm run dev.');
      const filename = /^attachment; filename="([a-z0-9-]+\.zip)"$/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'coderoom-project.zip';
      const url = URL.createObjectURL(await response.blob());
      try { const link = document.createElement('a'); link.href = url; link.download = filename; link.click(); }
      finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
      setDownloadNotice('Downloaded the selected project from saved shared files.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Project export failed.'); }
    finally { setDownloading(false); }
  };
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
  const launch = async () => {
    const project = projects.find(item => item.id === projectId);
    if (!project || busy || !enabled) return;
    const controller = new AbortController(); launchController.current = controller;
    setBusy(true); setError(''); setLogs('');
    try {
      const environmentEndpoint = `${apiBase}/api/workspaces/${room}/environment`;
      const projectResponse = await fetch(`${endpoint}/project?projectId=${encodeURIComponent(project.id)}`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]) });
      const projectResult = await projectResponse.json(); if (!projectResponse.ok) throw new Error(projectResult.error ?? 'Could not identify the project runtime.');
      const projectRuntime = projectResult.runtime as 'react' | 'node';
      const read = async (url: string) => {
        const response = await fetch(url, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not read workspace status.');
        return result;
      };
      let current = (await read(environmentEndpoint)).environment as EnvironmentView | null;
      const activeApp = (await read(endpoint)).app as App;
      if (current?.pendingChanges) throw new Error('Review or discard captured runtime changes before running another project.');
      if (current && environmentActive(current.status) && current.writable) throw new Error('Stop the writable environment and review its changes before running an app preview.');
      const switching = current && environmentActive(current.status) && (current.runtime !== projectRuntime || (activeApp.status !== 'stopped' && activeApp.generation === current.generation && activeApp.projectId !== project.id));
      if (switching && current) {
        if (current.status !== 'ready' || activeApp.status === 'starting') throw new Error('Wait for the current project or environment to finish starting before switching.');
        const command = (await read(`${apiBase}/api/workspaces/${room}/commands`)).command;
        if (command && commandActive(command.status)) throw new Error('Finish the active workspace command before switching projects.');
        const previousGeneration = current.generation;
        const stopped = await fetch(`${environmentEndpoint}/stop`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ generation: previousGeneration, requestId: crypto.randomUUID() }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
        const stopResult = await stopped.json(); if (!stopped.ok) throw new Error(stopResult.error ?? 'Could not stop the previous project environment.');
        current = stopResult.environment as EnvironmentView;
        for (let attempt = 0; attempt < 120 && current.status !== 'stopped'; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 250));
          current = (await read(environmentEndpoint)).environment as EnvironmentView;
          if (current?.generation !== previousGeneration) throw new Error('Environment changed while switching projects.');
          if (current.status === 'failed') throw new Error(current.error || 'Could not stop the previous project.');
        }
        if (current.status !== 'stopped') throw new Error('Previous project environment did not stop.');
      }
      if (!current || !environmentActive(current.status)) {
        const response = await fetch(`${environmentEndpoint}/start`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: crypto.randomUUID(), runtime: projectRuntime, writable: false }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not start the project environment.');
        current = result.environment as EnvironmentView;
      }
      const generation = current.generation;
      for (let attempt = 0; attempt < 360 && current.status === 'starting'; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 500));
        const result = await read(environmentEndpoint);
        current = result.environment as EnvironmentView;
        if (current?.generation !== generation) throw new Error('Environment changed while the project was starting.');
      }
      if (current.status !== 'ready') throw new Error(current.error || 'Project environment did not become ready.');
      const response = await fetch(`${endpoint}/start`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ generation, projectId: project.id }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not run the project.');
      if (result.app.status === 'failed') throw new Error(result.app.error || 'Project app failed to start. Show app logs for details.');
      if (!controller.signal.aborted) setApp(result.app);
    } catch (reason) { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Project launch failed.'); }
    finally { if (launchController.current === controller) launchController.current = null; if (!controller.signal.aborted) setBusy(false); }
  };
  const readLogs = async () => {
    try { const response = await fetch(`${endpoint}/logs`, { credentials: 'include', cache: 'no-store' }); const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not read app logs.'); setLogs(result.logs); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not read app logs.'); }
  };
  const restart = async () => {
    if (!environment || !projectId || busy) return;
    setBusy(true); setError(''); setLogs('');
    const environmentEndpoint = `${apiBase}/api/workspaces/${room}/environment`;
    try {
      const post = async (url: string, body: object) => {
        const response = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not restart the environment.');
        return result;
      };
      const awaitStatus = async (generation: string, desired: 'stopped' | 'ready') => {
        for (let attempt = 0; attempt < 120; attempt++) {
          const response = await fetch(environmentEndpoint, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(3000) });
          const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not read environment status.');
          const current = result.environment as EnvironmentView | null;
          if (current?.generation !== generation || current.status === 'failed') throw new Error(current?.error || 'Environment changed during restart.');
          if (current.status === desired) return;
          await new Promise(resolve => setTimeout(resolve, 250));
        }
        throw new Error(`Environment did not become ${desired}.`);
      };
      await post(`${environmentEndpoint}/stop`, { generation: environment.generation, requestId: crypto.randomUUID() });
      await awaitStatus(environment.generation, 'stopped');
      const started = await post(`${environmentEndpoint}/start`, { requestId: crypto.randomUUID(), runtime: environment.runtime, writable: false });
      const nextGeneration = (started.environment as EnvironmentView).generation;
      await awaitStatus(nextGeneration, 'ready');
      const result = await post(`${endpoint}/start`, { generation: nextGeneration, projectId });
      setApp(result.app);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'App restart failed.'); }
    finally { setBusy(false); }
  };
  const runtime = environment?.runtime;
  const supported = runtime === 'react' || runtime === 'node';
  const ready = supported && environment?.status === 'ready' && app.status === 'ready' && app.generation === environment?.generation && app.runtime === runtime && !!app.url && new URL(app.url).origin !== location.origin;
  const previewUrl = ready ? (() => { const url = new URL(app.url!); if (app.runtime !== 'react' || !app.hmr) url.searchParams.set('coderoom_rev', app.revision ?? ''); return url.toString(); })() : '';
  const frameKey = ready ? `${room}:${app.generation}:${app.projectId}:${app.runtime}:${app.hmr ? '' : app.revision ?? ''}` : '';
  useEffect(() => {
    if (!ready) { setFrame(null); return; }
    setFrame(current => current?.key === frameKey ? current : { key: frameKey, url: previewUrl });
  }, [ready, frameKey, previewUrl]);
  const openPreview = async (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (!app.url?.includes('?ticket=')) return;
    event.preventDefault();
    const tab = window.open('about:blank', '_blank');
    if (!tab) { setError('Allow a new tab to open the preview.'); return; }
    tab.opener = null;
    try {
      const response = await fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(5000) });
      const result = await response.json();
      if (!response.ok || result.app?.status !== 'ready' || !result.app.url) throw new Error('Preview is no longer ready.');
      tab.location.replace(result.app.url);
    } catch { tab.close(); setError('Could not open the preview. Retry from CodeRoom.'); }
  };
  const selectedRunning = ready && app.projectId === projectId;
  return <section aria-label="App preview" className="app-panel">
    <h3>App preview</h3>
    <p className="library-description">Choose a project folder to download its saved source ZIP. Owners can select Run project to prepare a read-only environment and open the protected preview, then switch projects after current commands finish. Declared npm packages are prepared automatically. React component and CSS edits use hot updates when Vite HMR is enabled; Node edits reload the preview. Use Restart with saved edits after package or Vite config changes.</p>
    {environment?.writable && <p>App preview needs a read-only environment. Stop this one and turn Writable runtime files off.</p>}
    {!!projects.length && <div className="runtime-controls"><label>Project folder<select aria-label="App project folder" value={projectId} onChange={event => setProjectId(event.target.value)} disabled={busy || downloading}><option value="">Choose a folder</option>{projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
      {owner && <button className="save-button" disabled={!enabled || busy || !projectId || selectedRunning} onClick={() => void launch()}>{busy ? 'Preparing project...' : 'Run project'}</button>}
      {owner && <button className="save-button" disabled={busy || !projectId || !supported || environment?.status !== 'ready' || !!environment?.writable || (app.status === 'ready' && app.generation === environment?.generation)} onClick={() => void start()}>{busy ? 'Starting app...' : runtime === 'node' ? 'Run Node app' : 'Run React app'}</button>}
      <button className="text-button" disabled={!enabled || downloading || !projectId} onClick={() => void downloadProject()}>{downloading ? 'Downloading project...' : 'Download project ZIP'}</button></div>}
    {downloadNotice && <p role="status">{downloadNotice}</p>}
    {owner && ready && <p>Running: {projects.find(project => project.id === app.projectId)?.name ?? 'project'}</p>}
    {owner && selectedRunning && <button className="text-button" disabled={busy} onClick={() => void restart()}>{busy ? 'Applying saved edits...' : 'Restart with saved edits'}</button>}
    {error && <p role="alert" className="file-error">{error}</p>}
    {app.error && <p role="alert" className="file-error">{app.error}</p>}
    <p role="status">App: {ready ? 'ready' : app.status}</p>
    {ready && frame?.key === frameKey && <><a href={frame.url} target="_blank" rel="noopener noreferrer" onClick={event => void openPreview(event)}>Open protected preview</a><iframe className="app-preview-frame" title={runtime === 'node' ? 'Node app preview' : 'React app preview'} src={frame.url} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" /></>}
    {app.status !== 'stopped' && <button className="text-button" onClick={() => void readLogs()}>Show app logs</button>}
    {logs && <pre className="run-output">{logs}</pre>}
  </section>;
}
