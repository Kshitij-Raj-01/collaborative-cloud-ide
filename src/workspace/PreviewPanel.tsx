import { useEffect, useState } from 'react';
import { apiBase } from '../account/client';
import { previewableFile, type PreviewSource } from './preview';
import { previewDocument } from './preview-document';

export function PreviewPanel({ room, fileId, path, enabled }: { room: string; fileId: string | null; path: string; enabled: boolean }) {
  const [open, setOpen] = useState(false); const [revision, setRevision] = useState(0);
  const [html, setHtml] = useState(''); const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const endpoint = `${apiBase}/api/workspaces/${room}/preview`;
  useEffect(() => {
    if (!open || !fileId) return;
    const controller = new AbortController(); let checking = false;
    setHtml(''); setWarnings([]); setError(''); setBusy(true);
    const fail = (reason: unknown) => {
      if (controller.signal.aborted) return;
      setHtml(''); setError(reason instanceof Error ? reason.message : 'Preview unavailable.'); setBusy(false); controller.abort();
    };
    void (async () => {
      try {
        const response = await fetch(`${endpoint}?fileId=${encodeURIComponent(fileId)}`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) });
        const source = await response.json(); if (!response.ok) throw new Error(source.error ?? 'Could not load preview.');
        if (controller.signal.aborted) return;
        const result = previewDocument(source as PreviewSource); setHtml(result.html); setWarnings(result.warnings); setBusy(false);
      } catch (reason) { fail(reason); }
    })();
    const timer = setInterval(() => {
      if (checking || controller.signal.aborted) return;
      checking = true;
      void (async () => {
        try {
          const response = await fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2000)]) });
          if (!response.ok) throw new Error('Preview access ended. Check your connection and workspace membership.');
        } catch (reason) { fail(reason); }
        finally { checking = false; }
      })();
    }, 1000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [open, revision, endpoint, fileId]);
  return <section className="run-panel preview-panel" aria-label="Static HTML preview">
    <div className="run-toolbar"><strong>PREVIEW</strong>
      <button className="text-button" disabled={!enabled || !fileId || !previewableFile(path) || busy} onClick={() => { setOpen(true); setRevision(value => value + 1); }}>{open ? 'Refresh preview' : 'Preview HTML'}</button>
      {open && <button className="text-button" onClick={() => { setOpen(false); setHtml(''); setBusy(false); }}>Close preview</button>}
      <span role="status">{busy ? 'Loading preview...' : open && html ? path : 'HTML / CSS'}</span>
    </div>
    {open && <><p className="run-note">Saved shared snapshot. Scripts, forms, images, external resources and CSS imports are disabled. Refresh to see edits.</p>
      {error && <p role="alert" className="file-error">{error}</p>}
      {warnings.length > 0 && <p className="run-note">{warnings.join(' ')}</p>}
      {html && <iframe title="Workspace HTML preview" className="preview-frame" sandbox="" referrerPolicy="no-referrer" srcDoc={html} />}
    </>}
  </section>;
}
