import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import { sidePanelKeyDown, toggleSidePanel } from './side-panel';
import { validateWorkspaceName, type WorkspaceSummary } from './catalog';

type Props = { apiBase: string; room: string | null; onRename: (workspace: WorkspaceSummary) => void };

export function WorkspaceLibrary({ apiBase, room, onRename }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<WorkspaceSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<WorkspaceSummary | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (busy.current) return;
    busy.current = true; setLoading(true);
    try {
      const response = await fetch(`${apiBase}/api/workspaces`, { credentials: 'include', cache: 'no-store', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000) });
      const result = await response.json();
      if (!response.ok || !Array.isArray(result.workspaces)) throw new Error(result.error ?? 'Saved workspaces are unavailable. Restart npm run dev if the server is outdated.');
      setItems(result.workspaces);
      setError('');
    } catch (reason) {
      if (!signal?.aborted) setError(reason instanceof TypeError ? 'Cannot reach saved workspaces. Start or restart npm run dev, then refresh this list.' : reason instanceof Error ? reason.message : 'Could not load saved workspaces.');
    } finally { busy.current = false; setLoading(false); }
  }, [apiBase]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [open, refresh]);

  const rename = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing || saving) return;
    setSaving(true); setError('');
    try {
      const nextName = validateWorkspaceName(name);
      const response = await fetch(`${apiBase}/api/workspaces/${editing.room}/name`, {
        credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: nextName, version: editing.nameVersion }), signal: AbortSignal.timeout(15000),
      });
      const result = await response.json();
      if (!response.ok) {
        // Refresh versions without replacing the name the user is reviewing.
        await refresh();
        throw new Error(result.error ?? 'Workspace rename failed.');
      }
      setItems(current => [result, ...current.filter(item => item.room !== result.room)]);
      onRename(result);
      setEditing(null);
    } catch (reason) {
      setError(reason instanceof TypeError ? 'Could not reach the server. Refresh the list before retrying the rename.' : reason instanceof Error ? reason.message : 'Workspace rename failed.');
    } finally { setSaving(false); }
  };

  return <>
    <button className="text-button" title="Saved workspaces" onClick={() => { toggleSidePanel(dialog.current); setOpen(!!dialog.current?.open); }}><FolderOpen size={20} /><span>Saved workspaces</span></button>
    <dialog className="workspace-library workbench-dock" ref={dialog} aria-labelledby={titleId} onKeyDown={sidePanelKeyDown} onClose={() => { setOpen(false); setEditing(null); }}>
      <div className="library-heading"><h2 id={titleId}>Saved workspaces</h2><button className="icon-button" aria-label="Close saved workspaces" onClick={() => dialog.current?.close()}><X size={18} /></button></div>
      <p className="library-description">Shared workspaces on this local server. Your browser draft stays in the local editor.</p>
      <div className="library-toolbar"><button className="text-button" disabled={loading || saving} onClick={() => void refresh()}>{loading ? 'Loading...' : 'Refresh list'}</button><span>{items.length} workspace{items.length === 1 ? '' : 's'}</span></div>
      {error && <p role="alert" className="file-error">{error}</p>}
      {editing && <form className="file-form" aria-label="Rename workspace" onSubmit={event => void rename(event)}>
        <label>Workspace name<input autoFocus aria-label="Workspace name" maxLength={80} value={name} disabled={saving} onChange={event => setName(event.target.value)} required /></label>
        <div><button className="save-button" disabled={saving} type="submit">{saving ? 'Saving...' : 'Save name'}</button><button className="text-button" type="button" disabled={saving} onClick={() => { setEditing(null); setError(''); }}>Cancel rename</button></div>
      </form>}
      <ul className="library-list">
        {items.map(item => <li key={item.room} className={item.room === room ? 'current' : ''}>
          <div><a href={`/?room=${encodeURIComponent(item.room)}`} aria-current={item.room === room ? 'page' : undefined}>{item.name}</a>{item.room === room && <span className="current-workspace">Current</span>}
            <p>{item.fileCount} file{item.fileCount === 1 ? '' : 's'} · {new Date(item.updatedAt).getTime() === 0 ? 'Saved earlier' : `Updated ${new Date(item.updatedAt).toLocaleString()}`}</p>
            <code>{item.room}</code>
          </div>{item.role !== 'collaborator' && <button className="text-button" aria-label={`Rename workspace ${item.room}`} disabled={saving} onClick={() => { setEditing(item); setName(item.name); setError(''); }}>Rename</button>}
        </li>)}
      </ul>
      {!loading && !error && !items.length && <p className="library-empty">No shared workspaces yet. Share your local workspace or create a shared room to get started.</p>}
    </dialog>
  </>;
}
