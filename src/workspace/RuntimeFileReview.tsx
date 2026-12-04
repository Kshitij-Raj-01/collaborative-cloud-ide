import { useEffect, useState } from 'react';
import { apiBase } from '../account/client';
import type { RuntimeReview } from './runtime-sync';
import type { EnvironmentView } from './environment';
export function RuntimeFileReview({ room, environment, onResolved }: { room: string; environment: EnvironmentView; onResolved: (value: EnvironmentView) => void }) {
  const [open, setOpen] = useState(false), [revision, setRevision] = useState(0);
  const [review, setReview] = useState<RuntimeReview | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const endpoint = `${apiBase}/api/workspaces/${room}/environment`;
  useEffect(() => {
    setReview(null); setError(''); if (!open) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`${endpoint}/changes?generation=${environment.generation}`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not review runtime files.');
        if (result.generation !== environment.generation) throw new Error('Runtime changed. Reopen the review.');
        if (!controller.signal.aborted) setReview(result);
      } catch (reason) { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Review failed.'); }
    })(); return () => controller.abort();
  }, [open, revision, endpoint, environment.generation]);
  const act = async (action: 'import' | 'discard' | 'download') => {
    if (busy) return;
    if (action === 'discard' && !confirm('Discard the captured runtime version? Editor files remain unchanged. Download the runtime ZIP first if you need it.')) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`${endpoint}/${action}${action === 'download' ? `?generation=${environment.generation}` : ''}`, { credentials: 'include', method: action === 'download' ? 'GET' : 'POST', headers: action === 'download' ? {} : { 'Content-Type': 'application/json' }, body: action === 'download' ? undefined : JSON.stringify({ generation: environment.generation, revision: review?.revision }), signal: AbortSignal.timeout(15000) });
      if (action === 'download' && response.ok) {
        const blob = await response.blob(), url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = 'runtime-workspace.zip'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Runtime file operation failed.');
        onResolved(result.environment); setOpen(false); setReview(null);
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Runtime file operation failed.'); }
    finally { setBusy(false); }
  };
  return <section aria-label="Runtime file changes">
    <h3>Captured runtime files</h3>
    <p className="library-description">Editor files have not been changed. Reconnect and wait for editor synchronization before reviewing. Review uses server-saved files; import is all-or-nothing.</p>
    <button className="text-button" disabled={busy} onClick={() => { setOpen(true); setRevision(value => value + 1); }}>{open ? 'Refresh file review' : 'Review runtime changes'}</button>
    {(error || environment.captureError || review?.error) && <p role="alert" className="file-error">{error || environment.captureError || review?.error}</p>}
    {open && !review && !error && <p role="status">Loading runtime file review...</p>}
    {open && review && <>
      <ul className="runtime-change-list">{review.changes.map(item => <li key={item.path}>{item.action} · <code>{item.path}</code> · {item.conflict ? `Conflict: ${item.reason}` : 'Ready to import'}</li>)}</ul>
      {!review.changes.length && !review.error && <p>No runtime file changes.</p>}
      {review.conflicts && <p role="status">Both versions are retained. Download the runtime ZIP to compare or merge manually, then refresh this review. Import is blocked while conflicts remain.</p>}
      <button className="save-button" disabled={busy || review.conflicts || !!review.error} onClick={() => void act('import')}>Import reviewed changes</button>
    </>}
    {!environment.captureError && <button className="text-button" disabled={busy} onClick={() => void act('download')}>Download runtime ZIP</button>}
    <button className="text-button" disabled={busy} onClick={() => void act('discard')}>Discard runtime changes</button>
  </section>;
}
