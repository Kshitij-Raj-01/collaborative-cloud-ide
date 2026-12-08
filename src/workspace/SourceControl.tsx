import { useEffect, useRef, useState } from 'react';
import { apiBase } from '../account/client';
import type { GitStatus, GitComparison } from './git';
type Project = { id: string; name: string };
type Repository = { fullName: string; defaultBranch: string };

function SourceControlView({ room, projects }: { room: string; projects: Project[] }) {
  const [data, setData] = useState<GitStatus | null>(null); const [comparison, setComparison] = useState<GitComparison | null>(null);
  const [message, setMessage] = useState(''); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false); const [retry, setRetry] = useState(false); const [denied, setDenied] = useState(false);
  const pending = useRef<{ message: string; requestId: string } | null>(null); const mutating = useRef(false);
  const lifetime = useRef<AbortController | null>(null); const generation = useRef(0);
  const [githubLogin, setGithubLogin] = useState(''); const [token, setToken] = useState('');
  const [repositories, setRepositories] = useState<Repository[]>([]); const [repository, setRepository] = useState(''); const [projectId, setProjectId] = useState('');
  const [githubBusy, setGithubBusy] = useState(false); const [githubError, setGithubError] = useState(''); const [publication, setPublication] = useState<{ url: string; branch: string; sha: string } | null>(null);
  const endpoint = `${apiBase}/api/workspaces/${room}/git`;
  const githubRequest = async (path: string, body?: unknown) => {
    const response = await fetch(`${apiBase}${path}`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([lifetime.current!.signal, AbortSignal.timeout(120000)]), ...(body === undefined ? {} : { method: 'POST', ...(body === null ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'GitHub request failed.');
    return result;
  };
  const loadRepositories = async () => {
    const result = await githubRequest('/api/github/repositories');
    setRepositories(result.repositories); setRepository((current: string) => result.repositories.some((item: Repository) => item.fullName === current) ? current : result.repositories[0]?.fullName ?? '');
  };
  const githubAction = async (action: () => Promise<void>) => {
    if (githubBusy) return; setGithubBusy(true); setGithubError(''); setPublication(null);
    try { await action(); } catch (reason) { if (!lifetime.current?.signal.aborted) setGithubError(reason instanceof Error ? reason.message : 'GitHub request failed.'); }
    finally { setGithubBusy(false); }
  };
  const request = async (suffix = '', body?: unknown) => {
    const response = await fetch(endpoint + suffix, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([lifetime.current!.signal, AbortSignal.timeout(30000)]), ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const result = await response.json();
    if (!response.ok) {
      if ([401, 403, 404].includes(response.status)) { setDenied(true); setData(null); setComparison(null); }
      if (body && response.status >= 400 && response.status < 500) { pending.current = null; setRetry(false); }
      throw new Error(result.error ?? 'Source control request failed.');
    }
    return result;
  };
  const refresh = async () => {
    if (mutating.current || lifetime.current?.signal.aborted) return;
    mutating.current = true; setBusy(true); setError(''); setComparison(null); const stamp = ++generation.current;
    try { const result = await request(); if (!lifetime.current?.signal.aborted && stamp === generation.current) setData(result); }
    catch (reason) { if (!lifetime.current?.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not load source control.'); }
    finally { mutating.current = false; setBusy(false); }
  };
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller; let checking = false;
    void refresh();
    void githubRequest('/api/github/connection').then(async result => { if (result.connection && !controller.signal.aborted) { setGithubLogin(result.connection.login); await loadRepositories(); } }).catch(() => {});
    const timer = setInterval(() => {
      if (checking || controller.signal.aborted) return; checking = true;
      void fetch(`${endpoint}/access`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2000)]) }).then(response => {
        if (!response.ok) throw new Error('Source control access ended.');
      }).catch(() => {
        if (!controller.signal.aborted) { setDenied(true); setData(null); setComparison(null); setNotice(''); setError('Source control access or connection ended. Close and reopen to retry.'); controller.abort(); }
      }).finally(() => { checking = false; });
    }, 1000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [endpoint]);
  const compare = async (path: string) => {
    if (mutating.current) return; mutating.current = true; setBusy(true); setError(''); setComparison(null); ++generation.current;
    try { const result = await request(`/comparison?path=${encodeURIComponent(path)}`); if (!lifetime.current?.signal.aborted) setComparison(result); }
    catch (reason) { if (!lifetime.current?.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not compare file.'); }
    finally { mutating.current = false; setBusy(false); }
  };
  const commit = async () => {
    if (mutating.current) return; mutating.current = true; setBusy(true); setError(''); setNotice(''); ++generation.current;
    pending.current ??= { message, requestId: crypto.randomUUID() }; setRetry(true);
    try {
      const result = await request('/commit', pending.current);
      if (!lifetime.current?.signal.aborted) { pending.current = null; setRetry(false); setMessage(''); setComparison(null); setNotice(`Committed ${result.commit.sha.slice(0, 8)}: ${result.commit.message}`); setData(await request()); }
    } catch (reason) { if (!lifetime.current?.signal.aborted) setError(reason instanceof Error ? reason.message : 'Commit result is uncertain. Retry reuses the same request.'); }
    finally { mutating.current = false; setBusy(false); }
  };
  const connectGithub = () => void githubAction(async () => { const result = await githubRequest('/api/github/connection', { token }); setToken(''); setGithubLogin(result.connection.login); await loadRepositories(); });
  const disconnectGithub = () => void githubAction(async () => { await githubRequest('/api/github/disconnect', null); setGithubLogin(''); setRepositories([]); setRepository(''); setToken(''); });
  const publishGithub = () => void githubAction(async () => { const result = await githubRequest(`/api/workspaces/${room}/github/publish`, { repository, projectId }); setPublication(result.publication); });
  return <>
    <p className="library-description">Compare saved shared files with the last Git commit. Refresh to include edits. Commits capture all saved text files at click time; .gitignore is not applied. History stays on this server; empty folders are not tracked.</p>
    {error && <p role="alert" className="file-error">{error}</p>}{notice && <p role="status">{notice}</p>}
    <button className="text-button" disabled={busy || denied} onClick={() => void refresh()}>Refresh changes</button>
    {busy && <p role="status">Reading source control...</p>}
    {data && !denied && <>
      <p className="library-description">{data.head ? `HEAD ${data.head.slice(0, 8)}` : 'No commits yet'} · {data.commitCount} / 64 commits</p>
      <h3>Changed files</h3>
      {data.changes.length ? <ul className="git-changes">{data.changes.map(change => <li key={change.path}><span>{change.status}</span><button className="text-button" disabled={busy} onClick={() => void compare(change.path)}>{change.path}</button></li>)}</ul> : <p>No saved source changes.</p>}
      {comparison && <section aria-label="File comparison"><h3>{comparison.path} · {comparison.status}</h3><div className="git-comparison"><div><strong>Last commit</strong><pre aria-label="Last committed source">{comparison.before || '(empty)'}</pre></div><div><strong>Current saved source</strong><pre aria-label="Current saved source">{comparison.after || '(empty)'}</pre></div></div></section>}
      {data.owner ? <form className="file-form" onSubmit={event => { event.preventDefault(); void commit(); }}><label>Commit message<input aria-label="Commit message" maxLength={200} value={message} onChange={event => setMessage(event.target.value)} disabled={busy || retry} /></label><button className="save-button" type="submit" disabled={busy || (!retry && (!message.trim() || !data.changes.length)) || data.commitCount >= 64}>{retry ? 'Retry commit' : 'Commit saved changes'}</button>{retry && <p className="library-description">An uncertain result keeps the same message and request ID on retry.</p>}</form> : <p>Only the owner can create commits.</p>}
      <h3>Recent commits</h3><ol className="git-history">{data.history.map(item => <li key={item.sha}><code>{item.sha.slice(0, 8)}</code> <span>{item.message}</span><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></li>)}</ol>
      <h3>GitHub publishing</h3>
      <p className="library-description">Connect a fine-grained personal access token with Contents: Read and write for selected repositories. The token stays in server memory for this sign-in session and is cleared on logout, disconnect, or server restart. Publishing creates or updates a dedicated CodeRoom branch. Review changes on GitHub before merging.</p>
      {githubError && <p role="alert" className="file-error">{githubError}</p>}
      {githubLogin ? <>
        <p>Connected as <strong>{githubLogin}</strong> <button className="text-button" disabled={githubBusy} onClick={disconnectGithub}>Disconnect GitHub</button></p>
        {data.owner ? <div className="file-form">
          <label>Project folder<select aria-label="Project folder to publish" value={projectId} onChange={event => setProjectId(event.target.value)}><option value="">Choose project</option>{projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
          <label>GitHub repository<select aria-label="GitHub repository" value={repository} onChange={event => setRepository(event.target.value)}><option value="">Choose repository</option>{repositories.map(item => <option key={item.fullName} value={item.fullName}>{item.fullName}</option>)}</select></label>
          <button className="text-button" disabled={githubBusy} onClick={() => void githubAction(loadRepositories)}>Refresh repositories</button>
          <p className="library-description">Only committed, saved workspace files are published. The selected project is placed in its own folder. Do not include secrets; .env and private-key files are blocked.</p>
          <button className="save-button" disabled={githubBusy || busy || !projectId || !repository || !data.head || !!data.changes.length} onClick={publishGithub}>{githubBusy ? 'Publishing...' : 'Push committed project to GitHub'}</button>
        </div> : <p>Only the workspace owner can publish to GitHub.</p>}
      </> : <form className="file-form" onSubmit={event => { event.preventDefault(); connectGithub(); }}><label>GitHub personal access token<input aria-label="GitHub personal access token" type="password" autoComplete="off" value={token} onChange={event => setToken(event.target.value)} /></label><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Create a fine-grained token on GitHub</a><button className="save-button" type="submit" disabled={githubBusy || !token}>Connect GitHub</button></form>}
      {publication && <p role="status">Pushed commit {publication.sha.slice(0, 8)} to <a href={publication.url} target="_blank" rel="noreferrer">{publication.branch} on GitHub</a>.</p>}
    </>}
  </>;
}
export function SourceControl({ room, projects }: { room: string; projects: Project[] }) {
  const dialog = useRef<HTMLDialogElement>(null); const [open, setOpen] = useState(false);
  return <><button className="text-button" onClick={() => { setOpen(true); dialog.current?.showModal(); }}>Source control</button>
    <dialog ref={dialog} className="workspace-library source-control" aria-label="Workspace source control" onClose={() => setOpen(false)}>
      <div className="library-heading"><h2>Source control</h2><button className="text-button" onClick={() => dialog.current?.close()}>Close source control</button></div>
      {open && <SourceControlView room={room} projects={projects} />}
    </dialog>
  </>;
}
