import { useEffect, useId, useRef, useState } from 'react';
import { FileCode2 } from 'lucide-react';
import type { Entry } from './files';
import { useCommandRequest } from '../editor/use-command-request';
import { quickOpenFiles } from './quick-open';

export function QuickOpen({ entries, enabled, onOpen, request }: { entries: Entry[]; enabled: boolean; request?: string; onOpen: (id: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null); const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false); const listId = useId();
  const [query, setQuery] = useState(''); const [visible, setVisible] = useState(false); const [selectedId, setSelectedId] = useState<string | null>(null);
  const results = enabled ? quickOpenFiles(entries, query) : [];
  const index = Math.max(0, results.findIndex(item => item.id === selectedId));
  const selected = results[index];
  const show = () => {
    if (!enabled) return;
    setQuery(''); setSelectedId(null); setVisible(true); dialog.current?.showModal(); input.current?.focus();
  };
  useCommandRequest(request, enabled, show);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'p' || event.isComposing || event.keyCode === 229 || composing.current || !enabled) return;
      // Leave other dialogs in control of their own focus and keyboard flow.
      const activeDialog = document.querySelector('dialog[open]:modal');
      if (activeDialog && activeDialog !== dialog.current) return;
      event.preventDefault();
      if (dialog.current?.open) input.current?.focus(); else show();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [enabled]);
  useEffect(() => { if (!enabled) dialog.current?.close(); }, [enabled]);
  useEffect(() => { if (visible && selected) document.getElementById(`${listId}-${selected.id}`)?.scrollIntoView({ block: 'nearest' }); }, [visible, selected?.id, listId]);
  const choose = (id: string) => {
    if (!enabled || composing.current || !entries.some(entry => entry.id === id && entry.kind === 'file' && !entry.deleted)) return;
    dialog.current?.close(); onOpen(id);
    // The active EditorView may remount for another stable file ID.
    requestAnimationFrame(() => document.getElementById('code-editor')?.focus());
  };
  return <>
    <button className="icon-button" aria-label="Quick open file" title="Quick open file (Ctrl+P)" disabled={!enabled} onClick={show}><FileCode2 size={17} /></button>
    <dialog ref={dialog} className="workspace-library quick-open" aria-label="Quick open file" onClose={() => { setVisible(false); composing.current = false; }} onCancel={event => { if (composing.current) event.preventDefault(); }}>
      <div className="library-heading"><h2>Go to file</h2><button className="text-button" onClick={() => dialog.current?.close()}>Close quick open</button></div>
      <label className="quick-open-query">File name or path
        <input ref={input} role="combobox" aria-label="File name or path" aria-autocomplete="list" aria-expanded={visible} aria-controls={listId} aria-activedescendant={visible && selected ? `${listId}-${selected.id}` : undefined} value={query} maxLength={256} placeholder="Search files in this workspace…" onChange={event => { setQuery(event.target.value); setSelectedId(null); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => {
          if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (results.length) setSelectedId(results[(index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length].id); }
          if (event.key === 'Enter') { event.preventDefault(); if (selected) choose(selected.id); }
        }} />
      </label>
      <p className="library-description" role="status">{results.length ? `${results.length} ${results.length === 1 ? 'file' : 'files'}` : 'No matching files.'} · ↑ ↓ to choose · Enter to open · Escape to close</p>
      <ul id={listId} role="listbox" aria-label="Workspace files" className="quick-open-results">
        {results.map(item => <li role="presentation" key={item.id}><button type="button" role="option" id={`${listId}-${item.id}`} aria-selected={item.id === selected?.id} tabIndex={-1} onMouseDown={event => event.preventDefault()} onClick={() => choose(item.id)}><FileCode2 size={16} /><span><strong>{item.name}</strong><span className="quick-open-path">{item.path}</span></span></button></li>)}
      </ul>
    </dialog>
  </>;
}
