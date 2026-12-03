import { useEffect, useRef, useState } from 'react';
import { IMPORT_MAX_BYTES, readProjectZip, type ProjectEntry } from './import';

export function ImportProject({ enabled, onImport }: { enabled: boolean; onImport: (project: ProjectEntry[], folder: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);
  const composing = useRef(false);
  const [project, setProject] = useState<ProjectEntry[] | null>(null);
  const [folder, setFolder] = useState('imported-project');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const reset = () => { ++sequence.current; composing.current = false; setProject(null); setBusy(false); setError(''); };
  useEffect(() => { if (!enabled) { dialog.current?.close(); reset(); } }, [enabled]);
  useEffect(() => () => { ++sequence.current; }, []);
  const load = async (file?: File) => {
    reset(); if (!file) return;
    const request = sequence.current; setBusy(true);
    try {
      if (file.size > IMPORT_MAX_BYTES) throw new Error('Choose a ZIP no larger than 2 MiB.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (request !== sequence.current || !dialog.current?.open) return;
      setProject(readProjectZip(bytes));
    } catch (reason) {
      if (request === sequence.current) setError(reason instanceof Error ? reason.message : 'Could not read this ZIP.');
    } finally { if (request === sequence.current) setBusy(false); }
  };
  return <div className="project-import">
    <button className="text-button" disabled={!enabled} onClick={() => {
      reset(); setNotice(''); setFolder('imported-project');
      if (fileInput.current) fileInput.current.value = '';
      dialog.current?.showModal(); fileInput.current?.focus();
    }}>Import ZIP</button>
    {notice && <p role="status">{notice}</p>}
    <dialog className="project-import-dialog" ref={dialog} aria-labelledby="project-import-title" onClose={reset} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => {
      if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
      if (event.key !== 'Tab') return;
      const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)');
      const first = controls[0], last = controls[controls.length - 1];
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    }}>
      <div className="library-heading"><h2 id="project-import-title">Import project ZIP</h2><button className="text-button" onClick={() => dialog.current?.close()}>Cancel</button></div>
      <p>Import UTF-8 text into a new top-level folder. Existing files stay in place. ZIP paths are preserved inside that folder.</p>
      <p>Limits: 2 MiB ZIP and expanded text, 100 KiB per file, 64 total workspace entries including folders and deleted entries. Remove dependencies and binary assets before importing.</p>
      <form className="file-form" onSubmit={event => {
        event.preventDefault(); if (!enabled || !project || busy || composing.current) return;
        try {
          onImport(project, folder);
          setNotice(`Imported into ${folder}. Save draft to keep it after refresh, or share this workspace to collaborate.`);
          dialog.current?.close();
        } catch (reason) { setError(reason instanceof Error ? reason.message : 'Import failed. Your files are unchanged.'); }
      }}>
        <label>ZIP file<input ref={fileInput} type="file" accept=".zip,application/zip" onChange={event => { void load(event.target.files?.[0]); }} /></label>
        <label>New folder name<input value={folder} maxLength={100} required onChange={event => setFolder(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }} /></label>
        {busy && <p role="status">Validating ZIP…</p>}
        {project && <><p role="status">Ready: {project.filter(entry => entry.kind === 'file').length} {project.filter(entry => entry.kind === 'file').length === 1 ? 'file' : 'files'}. No changes have been made.</p><ul className="project-import-paths" aria-label="Archive entries">{project.map(entry => <li key={entry.path}>{entry.path}{entry.kind === 'folder' ? '/' : ''}</li>)}</ul></>}
        {error && <p role="alert" className="file-error">{error}</p>}
        <button className="save-button" type="submit" disabled={!enabled || busy || !project}>Import into folder</button>
      </form>
    </dialog>
  </div>;
}
