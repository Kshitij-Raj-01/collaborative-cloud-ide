import { useRef, useState } from 'react';
import { validateName } from './files';
import type { ProjectTemplate } from './project-templates';

export function ProjectTemplatePicker({ enabled, shared, onCreate }: { enabled: boolean; shared?: boolean; onCreate: (kind: ProjectTemplate, folder: string) => void | Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<ProjectTemplate>('react');
  const [folder, setFolder] = useState('my-app');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  return <div className="project-import">
    <button className="text-button" disabled={!enabled} onClick={() => { setError(''); setNotice(''); dialog.current?.showModal(); }}>New project</button>
    {notice && <p role="status">{notice}</p>}
    <dialog ref={dialog} className="project-import-dialog" aria-label="New project" onClose={() => setError('')}>
      <div className="library-heading"><h2>New project</h2><button className="text-button" onClick={() => dialog.current?.close()}>Cancel</button></div>
      <form className="file-form" onSubmit={event => {
        event.preventDefault(); if (!enabled || busy) return;
        setBusy(true); setError('');
        void (async () => {
        try {
          const name = validateName(folder);
          await onCreate(kind, name);
          setNotice(shared ? `Created ${name} in the shared workspace.` : `Created ${name}. Save draft, then share the workspace to collaborate.`);
          dialog.current?.close();
        } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not create project.'); }
        finally { setBusy(false); }
        })();
      }}>
        <label>Project type<select value={kind} onChange={event => setKind(event.target.value as ProjectTemplate)}><option value="react">React + TypeScript</option><option value="node">Node.js</option></select></label>
        <label>Project folder<input value={folder} maxLength={100} required onChange={event => setFolder(event.target.value)} /></label>
        <p>{shared ? 'Creates starter files for everyone in this workspace.' : 'Creates starter files locally. Share the workspace to collaborate.'} Open Runtime and choose Run project to start the app preview.</p>
        {error && <p role="alert" className="file-error">{error}</p>}
        <button className="save-button" type="submit" disabled={!enabled || busy}>{busy ? 'Creating project...' : 'Create project'}</button>
      </form>
    </dialog>
  </div>;
}
