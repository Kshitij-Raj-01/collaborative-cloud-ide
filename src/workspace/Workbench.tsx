import { useEffect, useRef, useState } from 'react';
import { FileCode2, FolderOpen, Plus, FolderPlus, FolderInput, Pencil, Trash2, X, LogOut } from 'lucide-react';
import { EditorView } from '../App';
import { EditorDocument, MAX_BYTES } from '../editor/document';
import { ROOM_PATTERN } from '../collaboration/session';
import { applyFileOperation, initialTree, entryPath, moveDestinations, validateName, type Entry, type FileTree, type FileOperation } from './files';
import type { FileBuffer } from './buffer';
import { validateSnapshot } from './snapshot';
import { WorkspaceLibrary } from './WorkspaceLibrary';
import type { WorkspaceSummary } from './catalog';
import { apiBase, type Account } from '../account/client';
import { AccessPanel } from '../account/AccessPanel';
import { ProfilePanel } from '../account/ProfilePanel';
import { RunPanel } from './RunPanel';
import { SourceControl } from './SourceControl';
import { AgentPanel } from './AgentPanel';
import { RuntimeControl } from './RuntimeControl';
import { searchWorkspace, type SearchReveal } from './search';
import type { DiagnosticLocation } from './diagnostics';
import { PreviewPanel } from './PreviewPanel';
import { ImportProject } from './ImportProject';
import { ProjectTemplatePicker } from './ProjectTemplate';
import type { FindOptions } from '../editor/commands';
import { planProjectImport, type ProjectEntry } from './import';
import { projectTemplate, type ProjectTemplate } from './project-templates';

const LOCAL_KEY = 'coderoom.workspace.local.v1';
const SAMPLE = '// Your workspace starts here.\n\nconst message = "Hello World";\nconsole.log(message);\n';
type InitialWorkspace = { tree: FileTree; contents: Record<string, string>; notice: string };

function localWorkspace(key = LOCAL_KEY, allowLegacy = false): InitialWorkspace {
  try {
    const raw = localStorage.getItem(key) ?? (allowLegacy ? localStorage.getItem(LOCAL_KEY) : null);
    if (raw) {
      const value = JSON.parse(raw);
      if (!value || !Number.isInteger(value.tree?.version) || !Array.isArray(value.tree?.entries) || value.tree.entries.length > 64 || !value.contents || typeof value.contents !== 'object') throw new Error('Invalid draft');
      const ids = new Set<string>();
      for (const entry of value.tree.entries) {
        if (!entry || typeof entry.id !== 'string' || ids.has(entry.id) || typeof entry.name !== 'string' || !['file', 'folder'].includes(entry.kind) || typeof entry.deleted !== 'boolean') throw new Error('Invalid draft');
        validateName(entry.name);
        if (typeof entry.parentId !== 'string' && entry.parentId !== null) throw new Error('Invalid parent');
        if (value.tree.entries.some((other: Entry) => other !== entry && !other.deleted && !entry.deleted && other.parentId === entry.parentId && other.name?.toLowerCase() === entry.name.toLowerCase())) throw new Error('Duplicate stored name');
        ids.add(entry.id);
        if (entry.kind === 'file' && typeof value.contents[entry.id] !== 'string') throw new Error('Invalid draft');
        if (new TextEncoder().encode(value.contents[entry.id] ?? '').length > MAX_BYTES) throw new Error('Oversized draft');
      }
      for (const entry of value.tree.entries) {
        if (entry.parentId !== null && !value.tree.entries.some((parent: Entry) => parent.id === entry.parentId && parent.kind === 'folder' && (entry.deleted || !parent.deleted))) throw new Error('Invalid folder');
        const visited = new Set<string>();
        let current: Entry | undefined = entry;
        while (current) {
          if (visited.has(current.id)) throw new Error('Invalid folder cycle');
          visited.add(current.id);
          current = value.tree.entries.find((parent: Entry) => parent.id === current!.parentId);
        }
      }
      return { ...value, notice: 'Restored your browser workspace. Undo history starts fresh.' };
    }
    const legacy = key === LOCAL_KEY || allowLegacy ? localStorage.getItem('coderoom.local.main.v1') : null;
    return { tree: initialTree(), contents: { main: legacy ? JSON.parse(legacy).text : SAMPLE }, notice: legacy ? 'Restored your browser draft.' : '' };
  } catch { return { tree: initialTree(), contents: { main: SAMPLE }, notice: 'Stored workspace unavailable. Starting a new local workspace.' }; }
}

function downloadText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Workbench({ account, onSignOut, onProfileChange }: { account?: Account | null; onSignOut?: () => Promise<void>; onProfileChange?: (account: Account) => void }) {
  const localKey = account ? `${LOCAL_KEY}.${account.id}` : LOCAL_KEY;
  const room = new URLSearchParams(location.search).get('room');
  const [backupFailure, setBackupFailure] = useState(false);
  const [signoutBackup] = useState(() => { try { return room && account ? localStorage.getItem(`coderoom.signout.${account.id}.${room}`) : null; } catch { return null; } });
  const invalid = !!room && !ROOM_PATTERN.test(room);
  const [initial] = useState<InitialWorkspace>(() => room ? { tree: initialTree(), contents: {}, notice: '' } : localWorkspace(localKey, account?.legacyOwner));
  const [tree, setTree] = useState(initial.tree);
  const treeRef = useRef(tree); treeRef.current = tree;
  const buffers = useRef(new Map<string, FileBuffer>());
  const recoveryDownloads = useRef(new Map<string, string>());
  const savedVersion = useRef(tree.version);
  const [searchReveal, setSearchReveal] = useState<SearchReveal | null>(null);
  const [locationReveal, setLocationReveal] = useState<DiagnosticLocation | null>(null);
  const [active, setActive] = useState<string | null>('main');
  const [tabs, setTabs] = useState<string[]>(['main']);
  const [folder, setFolder] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(new Set<string>());
  const [form, setForm] = useState<{ kind: 'file' | 'folder' | 'rename' | 'delete' | 'move'; target?: string } | null>(null);
  const [name, setName] = useState('');
  const [moveParent, setMoveParent] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [connectionError, setConnectionError] = useState('');
  const [pending, setPending] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportBusy = useRef(false);
  const navigationAllowed = useRef(false);
  const [treeReady, setTreeReady] = useState(!room);
  const [workspaceName, setWorkspaceName] = useState('Untitled workspace');
  const live = tree.entries.filter(entry => !entry.deleted);
  const file = live.find(entry => entry.id === active && entry.kind === 'file') ?? null;
  const currentKey = file?.id ?? '__empty__';
  if (!buffers.current.has(currentKey)) {
    let text = initial.contents[currentKey] ?? '';
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_BYTES) text = SAMPLE;
    buffers.current.set(currentKey, { model: new EditorDocument(text), saved: text, notice: initial.notice });
  }
  const buffer = buffers.current.get(currentKey)!;
  const endpoint = apiBase + `/api/workspaces/${room}/files`;

  const accept = (next: FileTree & { workspace?: WorkspaceSummary }) => {
    if (next.version < treeRef.current.version) return;
    if (next.version !== treeRef.current.version) { treeRef.current = next; setTree(next); }
    setTreeReady(true);
    if (next.workspace) setWorkspaceName(next.workspace.name);
    setConnectionError('');
  };

  useEffect(() => {
    if (!room || invalid) return;
    const controller = new AbortController();
    let busy = false, etag = '';
    const refresh = async () => {
      if (busy) return;
      busy = true;
      try {
        const response = await fetch(endpoint, { credentials: 'include', signal: controller.signal, cache: 'no-store', headers: etag ? { 'If-None-Match': etag } : {} });
        if (response.status === 304) { setConnectionError(''); return; }
        if (!response.ok) throw new Error('Could not load workspace files.');
        etag = response.headers.get('ETag') ?? '';
        const next = await response.json() as FileTree;
        if (next.version < treeRef.current.version) throw new Error('The server workspace reset. Download open buffers, then refresh.');
        accept(next);
      } catch (reason) {
        if (!controller.signal.aborted) setConnectionError(reason instanceof Error ? reason.message : 'Workspace connection failed. Restart npm run dev if the server is outdated.');
      } finally { busy = false; }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 1500);
    return () => { controller.abort(); clearInterval(timer); };
  }, [endpoint, invalid, room]);

  useEffect(() => {
    const ids = new Set(tree.entries.filter(entry => !entry.deleted && entry.kind === 'file').map(entry => entry.id));
    setTabs(current => current.filter(id => ids.has(id)));
    if (active && !ids.has(active)) setActive(null);
    if (folder && !tree.entries.some(entry => entry.id === folder && entry.kind === 'folder' && !entry.deleted)) setFolder(null);
  }, [tree, active, folder]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (navigationAllowed.current) return;
      if (treeRef.current.version !== savedVersion.current || [...buffers.current.values()].some(buffer => buffer.model.value !== buffer.saved || buffer.recoveryText)) {
        event.preventDefault(); event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => { window.removeEventListener('beforeunload', warn); };
  }, []);

  const open = (id: string) => { setTabs(current => current.includes(id) ? current : [...current, id]); setActive(id); };
  const search = async (query: string, signal: AbortSignal, options?: FindOptions) => {
    if (room) {
      const response = await fetch(`${apiBase}/api/workspaces/${room}/search`, { credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, options }), signal, cache: 'no-store' });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Workspace search failed.'); return result;
    }
    const entries = treeRef.current.entries.filter(entry => !entry.deleted).map(entry => ({ ...entry }));
    const contents = Object.fromEntries(entries.filter(entry => entry.kind === 'file').map(entry => [entry.id, buffers.current.get(entry.id)?.model.value ?? initial.contents[entry.id] ?? '']));
    return searchWorkspace({ entries, contents }, query, options);
  };
  const close = (id: string) => {
    const remaining = tabs.filter(tab => tab !== id);
    setTabs(remaining);
    if (active === id) setActive(remaining.at(-1) ?? null);
    // Buffer/model remains cached. Closing a tab never discards unsaved text or history.
  };
  const mutate = async (operation: FileOperation) => {
    setPending(true); setError('');
    try {
      let next: FileTree;
      if (room) {
        const response = await fetch(endpoint, { credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: treeRef.current.version, operation }) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'File operation failed.');
        next = data;
      } else next = applyFileOperation(treeRef.current, operation, crypto.randomUUID());
      const added = next.entries.find(entry => !treeRef.current.entries.some(old => old.id === entry.id));
      accept(next);
      if (added?.kind === 'file') open(added.id);
      if (added?.kind === 'folder') { setFolder(added.id); setExpanded(current => new Set([...current, added.id])); }
      if (operation.type === 'create' && operation.parentId) setExpanded(current => new Set([...current, operation.parentId!]));
      if (operation.type === 'move') setExpanded(current => {
        const expanded = new Set(current); const visited = new Set<string>(); let parent = operation.parentId;
        while (parent && !visited.has(parent)) { expanded.add(parent); visited.add(parent); parent = next.entries.find(entry => entry.id === parent)?.parentId ?? null; }
        return expanded;
      });
      if (operation.type === 'delete' && operation.id === folder) setFolder(null);
      setForm(null); setName('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'File operation failed.'); }
    finally { setPending(false); }
  };

  const save = () => {
    if (room) {
      if (!file) return;
      localStorage.setItem(`coderoom.snapshot.${room}.${file.id}`, JSON.stringify({ text: buffer.model.value, name: file.name, version: 1 }));
      buffer.saved = buffer.model.value;
    } else {
      const contents = Object.fromEntries(tree.entries.filter(entry => entry.kind === 'file').map(entry => [entry.id, buffers.current.get(entry.id)?.model.value ?? initial.contents[entry.id] ?? '']));
      localStorage.setItem(localKey, JSON.stringify({ tree, contents }));
      for (const item of buffers.current.values()) item.saved = item.model.value;
      savedVersion.current = tree.version;
    }
  };

  const exportWorkspace = async (): Promise<string> => {
    if (exportBusy.current) throw new Error('A workspace export is already in progress.');
    exportBusy.current = true; setExporting(true); setError('');
    try {
      let blob: Blob; let filename: string;
      if (room) {
        const response = await fetch(`${apiBase}/api/workspaces/${room}/export`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(15000) });
        if (!response.ok) {
          const result = await response.json(); throw new Error(result.error ?? 'Workspace export failed.');
        }
        if (!response.headers.get('content-type')?.startsWith('application/zip')) throw new Error('The export server is outdated. Restart npm run dev.');
        blob = await response.blob();
        filename = /^attachment; filename="([a-z0-9-]+\.zip)"$/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'coderoom-workspace.zip';
      } else {
        // Capture the source at click time before loading the ZIP module.
        const entries = treeRef.current.entries.filter(entry => !entry.deleted).map(entry => ({ ...entry }));
        const contents = Object.fromEntries(entries.filter(entry => entry.kind === 'file').map(entry => [entry.id, buffers.current.get(entry.id)?.model.value ?? initial.contents[entry.id] ?? '']));
        const { workspaceZip, archiveFilename } = await import('./archive');
        const bytes = workspaceZip({ entries, contents });
        blob = new Blob([new Uint8Array(bytes).buffer], { type: 'application/zip' }); filename = archiveFilename('local-workspace');
      }
      const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = url; link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      return room ? 'Downloaded the server-saved workspace. Download individual files separately to keep any offline or recovered buffers.' : 'Downloaded the current local workspace.' + ([...buffers.current.values()].some(item => item.recoveryText) ? ' Download recovered input buffers separately.' : '');
    } catch (reason) {
      const failure = reason instanceof TypeError ? new Error('Could not reach the export service. Your files are unchanged; check the server and retry.') : reason instanceof Error ? reason : new Error('Workspace export failed.');
      setError(failure.message); throw failure;
    } finally { exportBusy.current = false; setExporting(false); }
  };

  const share = async (empty = false) => {
    if (room || sharing) return;
    setSharing(true); setError('');
    try {
      const entries = treeRef.current.entries.filter(entry => !entry.deleted);
      const contents = Object.fromEntries(entries.filter(entry => entry.kind === 'file').map(entry => [entry.id, buffers.current.get(entry.id)?.model.value ?? initial.contents[entry.id] ?? '']));
      const snapshot = empty ? { entries: initialTree().entries, contents: { main: '' } } : { entries, contents };
      validateSnapshot(snapshot);
      if ([...buffers.current].some(([id, item]) => item.recoveryText && recoveryDownloads.current.get(id) !== item.recoveryText)) throw new Error('Download recovered input before sharing so it is preserved when the shared room opens.');
      // Preserve the complete local source before navigating to its shared copy.
      try { save(); }
      catch { throw new Error('Could not save a local backup. Free browser storage and retry sharing. Your open files are still available.'); }
      const response = await fetch(endpoint.replace(/\/workspaces\/.*$/, '/workspaces'), {
        credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot), signal: AbortSignal.timeout(15000),
      });
      let result;
      try { result = await response.json(); }
      catch { throw new Error('The collaboration server returned an incompatible response. Restart npm run dev to load the latest server. Your local files are unchanged.'); }
      if (!response.ok) throw new Error(result.error ?? 'Sharing failed. Your local workspace is unchanged.');
      if (typeof result.room !== 'string' || !ROOM_PATTERN.test(result.room)) throw new Error('Invalid server response.');
      navigationAllowed.current = true;
      location.assign(`/?room=${encodeURIComponent(result.room)}`);
    } catch (reason) {
      navigationAllowed.current = false;
      const failure = reason instanceof TypeError
        ? new Error(`Cannot reach the sharing API at ${new URL(endpoint).origin}. The server may be stopped, outdated, or rejecting this page’s origin (${location.origin}). Save local drafts and download any old memory-only rooms, then restart npm run dev and open http://127.0.0.1:5173/. Your local files are unchanged.`)
        : reason instanceof DOMException && reason.name === 'TimeoutError'
          ? new Error('Sharing timed out. Your local files are unchanged. Check the collaboration server before retrying; the previous request may have created a room.')
          : reason instanceof Error ? reason : new Error('Sharing failed. Your local workspace is unchanged.');
      setError(failure.message);
      throw failure;
    } finally { if (!navigationAllowed.current) setSharing(false); }
  };

  const renderEntries = (parentId: string | null, depth = 0): React.ReactNode => live.filter(entry => entry.parentId === parentId).sort((a, b) => a.kind.localeCompare(b.kind) * -1 || a.name.localeCompare(b.name)).map(entry => <div key={entry.id}>
    <div className={`tree-row ${entry.id === active || (entry.kind === 'folder' && entry.id === folder) ? 'selected' : ''}`} style={{ paddingLeft: 6 + Math.min(depth, 6) * 14 }}>
      <button className="tree-entry" aria-label={`${entry.kind === 'file' ? 'Open' : 'Folder'} ${entryPath(live, entry.id)}`} aria-expanded={entry.kind === 'folder' ? expanded.has(entry.id) : undefined} onClick={() => {
        if (entry.kind === 'file') open(entry.id);
        else { setFolder(entry.id); setExpanded(current => { const next = new Set(current); if (next.has(entry.id)) next.delete(entry.id); else next.add(entry.id); return next; }); }
      }}>{entry.kind === 'file' ? <FileCode2 size={15} /> : <FolderOpen size={15} />}<span>{entry.name}</span></button>
      <button className="icon-button tree-action" aria-label={`Rename ${entry.name}`} disabled={pending || !treeReady} onClick={() => { setForm({ kind: 'rename', target: entry.id }); setName(entry.name); }}><Pencil size={12} /></button>
      <button className="icon-button tree-action" aria-label={`Move ${entryPath(live, entry.id)}`} title="Move to folder" disabled={pending || !treeReady} onClick={() => { setForm({ kind: 'move', target: entry.id }); setMoveParent(entry.parentId); setError(''); }}><FolderInput size={12} /></button>
      <button className="icon-button tree-action" aria-label={`Delete ${entry.name}`} disabled={pending || !treeReady} onClick={() => setForm({ kind: 'delete', target: entry.id })}><Trash2 size={12} /></button>
    </div>
    {entry.kind === 'folder' && expanded.has(entry.id) && renderEntries(entry.id, depth + 1)}
  </div>);

  const recovered = [...buffers.current].filter(([id, item]) => id !== '__empty__' && (tree.entries.some(entry => entry.id === id && entry.deleted) || item.recoveryText));
  const importProject = (project: ProjectEntry[], folderName: string) => {
    if (room || pending || sharing || exporting) throw new Error('Import is available in an idle local workspace.');
    const contents = Object.fromEntries(treeRef.current.entries.filter(entry => !entry.deleted && entry.kind === 'file').map(entry => [entry.id, buffers.current.get(entry.id)?.model.value ?? initial.contents[entry.id] ?? '']));
    const next = planProjectImport(treeRef.current, contents, project, folderName);
    // Construct every new model before publishing either the tree or its buffers.
    const added = Object.entries(next.imported).map(([id, text]) => [id, { model: new EditorDocument(text), saved: text, notice: 'Imported from ZIP. Save draft to keep this workspace after refresh.' }] as const);
    for (const [id, item] of added) buffers.current.set(id, item);
    accept(next.tree);
    setExpanded(current => new Set([...current, ...next.folderIds]));
    setForm(null); setError('');
  };
  const createProject = async (kind: ProjectTemplate, folderName: string) => {
    if (!room) { importProject(projectTemplate(kind), folderName); return; }
    if (pending || sharing || exporting || !treeReady || connectionError) throw new Error('Wait for the shared workspace to reconnect before creating a project.');
    setPending(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/workspaces/${room}/projects`, { credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: treeRef.current.version, kind, folder: folderName }), signal: AbortSignal.timeout(15000) });
      const next = await response.json();
      if (!response.ok) throw new Error(next.error ?? 'Could not create project.');
      accept(next);
      setExpanded(current => new Set([...current, ...next.folderIds]));
      setFolder(next.folderId);
      setForm(null);
    } catch (reason) { const message = reason instanceof Error ? reason.message : 'Could not create project.'; setError(message); throw new Error(message); }
    finally { setPending(false); }
  };
  const explorer = <>
    <div className="files-heading"><strong>EXPLORER</strong><button className="icon-button" aria-label="New file" disabled={!treeReady || pending} onClick={() => { setForm({ kind: 'file' }); setName(''); }}><Plus size={17} /></button><button className="icon-button" aria-label="New folder" disabled={!treeReady || pending} onClick={() => { setForm({ kind: 'folder' }); setName(''); }}><FolderPlus size={17} /></button></div>
    <ProjectTemplatePicker enabled={treeReady && !pending && !sharing && !exporting && !connectionError} shared={!!room} onCreate={createProject} />
    {!room && <ImportProject enabled={treeReady && !pending && !sharing && !exporting} onImport={importProject} />}
    {form && <form className="file-form" aria-label={form.kind === 'delete' ? 'Delete entry' : form.kind === 'move' ? 'Move entry' : 'File details'} onSubmit={event => {
      event.preventDefault();
      void mutate(form.kind === 'move' ? { type: 'move', id: form.target!, parentId: moveParent } : form.kind === 'delete' ? { type: 'delete', id: form.target! } : form.kind === 'rename' ? { type: 'rename', id: form.target!, name } : { type: 'create', kind: form.kind, parentId: folder, name });
    }}>
      <label>{form.kind === 'move' ? `Move ${entryPath(live, form.target!)}` : form.kind === 'delete' ? `Delete ${live.find(entry => entry.id === form.target)?.name ?? 'entry'}? Open buffers remain downloadable.` : form.kind === 'rename' ? 'Rename entry' : `New ${form.kind}`}
        {form.kind !== 'delete' && form.kind !== 'move' && <input autoFocus aria-label="Entry name" value={name} maxLength={100} onChange={event => setName(event.target.value)} required />}
      </label>
      {form.kind === 'move' && <label>Destination folder<select autoFocus aria-label="Destination folder" value={moveParent ?? ''} onChange={event => setMoveParent(event.target.value || null)}><option value="">Workspace root</option>{moveDestinations(live, form.target!).map(entry => <option key={entry.id} value={entry.id}>{entryPath(live, entry.id)}</option>)}</select></label>}
      {(form.kind === 'file' || form.kind === 'folder') && <label>Parent folder<select aria-label="Parent folder" value={folder ?? ''} onChange={event => setFolder(event.target.value || null)}><option value="">Workspace root</option>{live.filter(entry => entry.kind === 'folder').map(entry => <option key={entry.id} value={entry.id}>{entryPath(live, entry.id)}</option>)}</select></label>}
      <div><button className="save-button" disabled={pending || (form.kind === 'move' && (!live.some(entry => entry.id === form.target) || live.find(entry => entry.id === form.target)?.parentId === moveParent))} type="submit">{pending ? 'Working...' : form.kind === 'delete' ? 'Confirm delete' : form.kind === 'rename' ? 'Rename' : form.kind === 'move' ? 'Move' : 'Create'}</button><button className="text-button" type="button" onClick={() => setForm(null)}>Cancel</button></div>
    </form>}
    {(error || connectionError) && <p role="alert" className="file-error">{error || connectionError}</p>}
    <div className="file-tree">{renderEntries(null)}{!live.length && <p>No files yet. Create a file to begin.</p>}</div>
    {!!recovered.length && <div className="recovery-list"><strong>Recovered buffers</strong>{recovered.map(([id, item]) => <button className="text-button" key={id} onClick={() => {
      downloadText(tree.entries.find(entry => entry.id === id)?.name ?? 'recovered.txt', item.recoveryText ?? item.model.value);
      if (item.recoveryText) recoveryDownloads.current.set(id, item.recoveryText);
    }}>Download {tree.entries.find(entry => entry.id === id)?.name ?? 'interrupted input'}</button>)}</div>}
    <p className="file-storage-note">{room ? 'Shared workspace stored on this server’s local disk. Save draft keeps a separate browser snapshot.' : 'Save draft stores this workspace in your browser.'}</p>
  </>;
  const tabBar = <div className="workspace-tabs" role="tablist" aria-label="Open files">{tabs.map(id => {
    const entry = live.find(item => item.id === id); if (!entry) return null;
    return <div className={`workspace-tab ${id === active ? 'active' : ''}`} key={id}><button role="tab" aria-label={entryPath(live, id)} aria-selected={id === active} onClick={() => open(id)}><FileCode2 size={14} />{entry.name}</button><button className="icon-button" aria-label={`Close ${entry.name}`} onClick={() => close(id)}><X size={13} /></button></div>;
  })}</div>;
  const library = <WorkspaceLibrary apiBase={apiBase} room={room} onRename={workspace => { if (workspace.room === room) setWorkspaceName(workspace.name); }} />;
  const projects = live.filter(entry => entry.kind === 'folder' && entry.parentId === null && live.some(child => child.parentId === entry.id && child.kind === 'file' && child.name === 'package.json')).map(entry => ({ id: entry.id, name: entry.name }));
  const accountControls = account && <>{room && !invalid && <><AccessPanel room={room} /><SourceControl room={room} projects={live.filter(entry => entry.kind === 'folder' && entry.parentId === null).map(entry => ({ id: entry.id, name: entry.name }))} /><AgentPanel room={room} fileId={file?.id ?? null} path={file ? entryPath(live, file.id) : ''} files={live.filter(entry => entry.kind === 'file').map(entry => ({ id: entry.id, path: entryPath(live, entry.id) }))} /><RuntimeControl room={room} enabled={treeReady && !connectionError} projects={projects} onDiagnostic={(projectId, path, line, column) => {
    const project = live.find(entry => entry.id === projectId && entry.kind === 'folder' && entry.parentId === null);
    const target = project && live.find(entry => entry.kind === 'file' && entryPath(live, entry.id) === `${project.name}/${path}`);
    if (!target) { setError('This diagnostic file is no longer in the project. Run Check project again.'); return; }
    setLocationReveal({ requestId: crypto.randomUUID(), fileId: target.id, line, column }); open(target.id);
  }} /></>}{account && onProfileChange && <ProfilePanel account={account} onChange={onProfileChange} />}<button className="text-button signout-action" onClick={() => {
    try {
      if (!room) save();
      else localStorage.setItem(`coderoom.signout.${account.id}.${room}`, JSON.stringify({ tree: treeRef.current, buffers: Object.fromEntries([...buffers.current].map(([id, item]) => [id, { text: item.model.value, recoveryText: item.recoveryText }])) }));
      void onSignOut?.().catch(reason => setError(reason instanceof Error ? reason.message : 'Sign-out failed.'));
    } catch { setBackupFailure(true); setError('Could not back up open buffers. Download important files before signing out, or explicitly sign out without saving.'); }
  }} title="Sign out"><LogOut size={20} /><span>Sign out</span></button>{backupFailure && <button className="text-button" onClick={() => { void onSignOut?.().catch(reason => setError(reason instanceof Error ? reason.message : 'Sign-out failed.')); }}>Sign out without saving</button>}{signoutBackup && <button className="text-button" onClick={() => downloadText(`signout-${room}.json`, signoutBackup)}>Download sign-out backup</button>}</>;
  const runtime = (enabled: boolean) => account && room && !invalid ? <><RunPanel room={room} fileId={file?.id ?? null} path={file ? entryPath(live, file.id) : ''} enabled={enabled} /><PreviewPanel room={room} fileId={file?.id ?? null} path={file ? entryPath(live, file.id) : ''} enabled={enabled} /></> : null;
  return <div style={{ display: 'contents' }} inert={sharing} aria-busy={sharing}><EditorView key={currentKey} initial={{ ...buffer, invalid }} search={search} searchReveal={searchReveal} onSearchOpen={match => { if (treeRef.current.entries.some(entry => entry.id === match.fileId && entry.kind === 'file' && !entry.deleted)) { setSearchReveal({ requestId: crypto.randomUUID(), match }); open(match.fileId); } else setError('The file list changed. Search again after the explorer updates.'); }} onSearchRevealHandled={id => setSearchReveal(current => current?.requestId === id ? null : current)} locationReveal={locationReveal} onLocationRevealHandled={id => setLocationReveal(current => current?.requestId === id ? null : current)} entries={live} filesReady={treeReady && !connectionError} onOpenFile={id => { if (treeRef.current.entries.some(entry => entry.id === id && entry.kind === 'file' && !entry.deleted)) open(id); }} room={room} file={file} path={file ? entryPath(live, file.id) : ''} explorer={explorer} tabs={tabBar} workspaceName={workspaceName} runtime={runtime} library={library} accountEmail={account?.email} accountName={account?.displayName} accountControls={accountControls} onSave={save} onExport={exportWorkspace} exporting={exporting} onShare={share} sharing={sharing} navigationAllowed={navigationAllowed} onViewState={state => Object.assign(buffer, state)} /></div>;
}
