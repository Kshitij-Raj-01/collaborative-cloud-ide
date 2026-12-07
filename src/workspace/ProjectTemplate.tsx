import { useRef, useState } from 'react';
import { validateName } from './files';
import { projectTemplate, type ProjectTemplate } from './project-templates';
import type { ProjectEntry } from './import';

export function ProjectTemplatePicker({ enabled, onCreate }: { enabled: boolean; onCreate: (entries: ProjectEntry[], folder: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<ProjectTemplate>('react');
  const [folder, setFolder] = useState('my-app');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  return <div className="project-import">
    <button className="text-button" disabled={!enabled} onClick={() => { setError(''); setNotice(''); dialog.current?.showModal(); }}>New project</button>
    {notice && <p role="status">{notice}</p>}
    <dialog ref={dialog} className="project-import-dialog" aria-label="New project" onClose={() => setError('')}>
      <div className="library-heading"><h2>New project</h2><button className="text-button" onClick={() => dialog.current?.close()}>Cancel</button></div>
      <form className="file-form" onSubmit={event => {
        event.preventDefault(); if (!enabled) return;
        try {
          const name = validateName(folder);
          onCreate(projectTemplate(kind), name);
          setNotice(`Created ${name}. Save draft, then share the workspace to collaborate.`);
          dialog.current?.close();
        } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not create project.'); }
      }}>
        <label>Project type<select value={kind} onChange={event => setKind(event.target.value as ProjectTemplate)}><option value="react">React + TypeScript</option><option value="node">Node.js</option></select></label>
        <label>Project folder<input value={folder} maxLength={100} required onChange={event => setFolder(event.target.value)} /></label>
        <p>Creates starter files in the local workspace. React package installation and live app preview are planned next.</p>
        {error && <p role="alert" className="file-error">{error}</p>}
        <button className="save-button" type="submit" disabled={!enabled}>Create project</button>
      </form>
    </dialog>
  </div>;
}
