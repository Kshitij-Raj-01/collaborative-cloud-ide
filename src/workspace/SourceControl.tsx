import { useEffect, useRef, useState } from 'react';
import { apiBase } from '../account/client';
import type { GitStatus, GitComparison } from './git';

function SourceControlView({ room }: { room: string }) {
  const [data, setData] = useState<GitStatus | null>(null); const [comparison, setComparison] = useState<GitComparison | null>(null);
  const [message, setMessage] = useState(''); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false); const [retry, setRetry] = useState(false); const [denied, setDenied] = useState(false);
  const pending = useRef<{ message: string; requestId: string } | null>(null); const mutating = useRef(false);
  const lifetime = useRef<AbortController | null>(null); const generation = useRef(0);
  const endpoint = `${apiBase}/api/workspaces/${room}/git`;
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
    </>}
  </>;
}
export function SourceControl({ room }: { room: string }) {
  const dialog = useRef<HTMLDialogElement>(null); const [open, setOpen] = useState(false);
  return <><button className="text-button" onClick={() => { setOpen(true); dialog.current?.showModal(); }}>Source control</button>
    <dialog ref={dialog} className="workspace-library source-control" aria-label="Workspace source control" onClose={() => setOpen(false)}>
      <div className="library-heading"><h2>Source control</h2><button className="text-button" onClick={() => dialog.current?.close()}>Close source control</button></div>
      {open && <SourceControlView room={room} />}
    </dialog>
  </>;
}
