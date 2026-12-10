import { useEffect, useId, useRef, useState } from 'react';
import { Command } from 'lucide-react';
import { paletteActions, type EditorAction } from './palette';

export function CommandPalette({ actions, enabled }: { actions: EditorAction[]; enabled: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null); const input = useRef<HTMLInputElement>(null); const composing = useRef(false); const frame = useRef(0); const latest = useRef({ actions, enabled }); latest.current = { actions, enabled };
  const listId = useId(); const [query, setQuery] = useState(''); const [visible, setVisible] = useState(false); const [selectedId, setSelectedId] = useState<string | null>(null);
  const results = enabled ? paletteActions(actions, query) : []; const available = results.filter(action => action.enabled); const selected = available.find(action => action.id === selectedId) ?? available[0];
  const show = () => { if (!enabled) return; setQuery(''); setSelectedId(null); setVisible(true); dialog.current?.showModal(); input.current?.focus(); };
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.key.toLowerCase() !== 'p' || event.isComposing || event.keyCode === 229 || composing.current || !enabled) return;
      const active = document.querySelector('dialog[open]:modal'); if (active && active !== dialog.current) return;
      event.preventDefault(); if (dialog.current?.open) input.current?.focus(); else show();
    };
    window.addEventListener('keydown', shortcut); return () => window.removeEventListener('keydown', shortcut);
  }, [enabled]);
  useEffect(() => { if (!enabled) { dialog.current?.close(); cancelAnimationFrame(frame.current); } }, [enabled]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useEffect(() => { if (visible && selected) document.getElementById(`${listId}-${selected.id}`)?.scrollIntoView({ block: 'nearest' }); }, [visible, selected?.id, listId]);
  const choose = (id: string) => {
    const action = latest.current.actions.find(item => item.id === id);
    if (composing.current || !latest.current.enabled || !action?.enabled) return;
    dialog.current?.close(); cancelAnimationFrame(frame.current);
    // Let native dialog focus restoration finish before invoking the handler.
    frame.current = requestAnimationFrame(() => {
      frame.current = 0; if (document.querySelector('dialog[open]:modal')) return;
      if (latest.current.enabled) action.run();
    });
  };
  return <><button className="text-button" aria-label="Command palette" title="Command palette (Ctrl+Shift+P)" disabled={!enabled} onClick={show}><Command size={20} /><span>Commands</span></button>
    <dialog ref={dialog} className="workspace-library command-palette" aria-label="Command palette" onClose={() => { setVisible(false); composing.current = false; }} onCancel={event => { if (composing.current) event.preventDefault(); }}>
      <div className="library-heading"><h2>Commands</h2><button className="text-button" onClick={() => dialog.current?.close()}>Close command palette</button></div>
      <label className="quick-open-query">Find a command<input ref={input} role="combobox" aria-label="Find a command" aria-autocomplete="list" aria-controls={listId} aria-expanded={visible} aria-activedescendant={selected && visible ? `${listId}-${selected.id}` : undefined} value={query} maxLength={100} placeholder="Save, undo, go to line…" onChange={event => { setQuery(event.target.value); setSelectedId(null); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => {
        if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (available.length) { const index = Math.max(0, available.findIndex(action => action.id === selected?.id)); setSelectedId(available[(index + (event.key === 'ArrowDown' ? 1 : -1) + available.length) % available.length].id); } }
        if (event.key === 'Enter') { event.preventDefault(); if (selected) choose(selected.id); }
      }} /></label>
      <p className="library-description" role="status">{results.length ? `${results.length} ${results.length === 1 ? 'command' : 'commands'} · ${available.length} available` : 'No matching commands.'} · ↑ ↓ to choose · Enter to run · Escape to close</p>
      <ul id={listId} role="listbox" aria-label="Editor commands" className="quick-open-results palette-results">{results.map(action => <li key={action.id} role="presentation"><button role="option" aria-label={action.label} aria-description={!action.enabled ? action.disabledReason : undefined} id={`${listId}-${action.id}`} aria-selected={selected?.id === action.id} aria-disabled={!action.enabled} disabled={!action.enabled} tabIndex={-1} onMouseDown={event => event.preventDefault()} onClick={() => choose(action.id)}><span><strong>{action.label}</strong>{!action.enabled && <span className="quick-open-path">{action.disabledReason ?? 'Unavailable in this view'}</span>}</span>{action.shortcut && <kbd>{action.shortcut}</kbd>}</button></li>)}</ul>
    </dialog>
  </>;
}
