import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { openSidePanel } from './side-panel';
import { useCommandRequest } from '../editor/use-command-request';
import type { SearchMatch, SearchResults } from './search';
import type { FindOptions } from '../editor/commands';
export function WorkspaceSearch({ enabled, shared, search, onOpen, request }: { enabled: boolean; request?: string; shared: boolean; search: (query: string, signal: AbortSignal, options?: FindOptions) => Promise<SearchResults>; onOpen: (match: SearchMatch) => void }) {
  const dialog = useRef<HTMLDialogElement>(null); const input = useRef<HTMLInputElement>(null); const composing = useRef(false); const controller = useRef<AbortController | null>(null); const sequence = useRef(0);
  const [query, setQuery] = useState(''); const [results, setResults] = useState<SearchResults | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [options, setOptions] = useState<FindOptions>({ caseSensitive: true, wholeWord: false });
  const reset = () => { ++sequence.current; controller.current?.abort(); setResults(null); setBusy(false); setError(''); };
  const show = () => { if (!enabled) return; reset(); setQuery(''); openSidePanel(dialog.current); input.current?.focus(); };
  useCommandRequest(request, enabled, show);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.key.toLowerCase() !== 'f' || event.isComposing || event.keyCode === 229 || composing.current || !enabled) return;
      const active = document.querySelector('dialog[open]:modal'); if (active && active !== dialog.current) return;
      event.preventDefault(); if (dialog.current?.open) input.current?.focus(); else show();
    };
    window.addEventListener('keydown', shortcut); return () => window.removeEventListener('keydown', shortcut);
  }, [enabled]);
  useEffect(() => { if (!enabled) { dialog.current?.close(); reset(); } }, [enabled]);
  useEffect(() => () => { ++sequence.current; controller.current?.abort(); }, []);
  return <><button className="text-button" disabled={!enabled} title="Search workspace (Ctrl+Shift+F)" onClick={show}><Search size={20} /><span>Search workspace</span></button>
    <dialog ref={dialog} className="workspace-library workspace-search workbench-dock" aria-label="Search workspace" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); if (!composing.current) dialog.current?.close(); } }} onClose={() => { reset(); composing.current = false; }} onCancel={event => { if (composing.current) event.preventDefault(); }}>
      <div className="library-heading"><h2>Search workspace</h2><button className="text-button" onClick={() => dialog.current?.close()}>Close workspace search</button></div>
      <p className="library-description">Literal text with case and whole-word options. {shared ? 'Searches server-saved files; pending/offline edits are excluded.' : 'Searches current local buffers, including closed files.'} Open a result to select its match.</p>
      <form className="file-form" onSubmit={async event => {
        event.preventDefault(); if (!enabled || composing.current || !query || busy) return;
        controller.current?.abort(); const request = new AbortController(); controller.current = request; const stamp = ++sequence.current; setBusy(true); setResults(null); setError('');
        try {
          const result = await search(query, AbortSignal.any([request.signal, AbortSignal.timeout(10000)]), options);
          if (stamp === sequence.current && !request.signal.aborted) {
            if (result.query !== query || result.options?.caseSensitive !== options.caseSensitive || result.options?.wholeWord !== options.wholeWord) throw new Error('Search returned incompatible matching options. Restart the server and search again.');
            setResults(result);
          }
        }
        catch (reason) { if (stamp === sequence.current && !request.signal.aborted) setError(reason instanceof Error ? reason.message : 'Workspace search failed.'); }
        finally { if (stamp === sequence.current) setBusy(false); }
      }}>
        <label>Search text<input ref={input} aria-label="Search workspace text" value={query} maxLength={256} onChange={event => { reset(); setQuery(event.target.value); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || composing.current || event.keyCode === 229)) event.preventDefault(); }} /></label>
        <div className="workspace-search-options"><button className="text-button find-option" type="button" aria-label="Case sensitive" aria-pressed={options.caseSensitive} onClick={() => { reset(); setOptions(current => ({ ...current, caseSensitive: !current.caseSensitive })); }}>Aa</button><button className="text-button find-option" type="button" aria-label="Whole word" aria-pressed={options.wholeWord} onClick={() => { reset(); setOptions(current => ({ ...current, wholeWord: !current.wholeWord })); }}>Whole word</button></div>
        <button className="save-button" type="submit" disabled={!enabled || busy || !query}>{busy ? 'Searching…' : 'Search'}</button>
      </form>
      {error && <p className="file-error" role="alert">{error}</p>}
      {results && <><p role="status">{results.matches.length}{results.truncated ? '+' : ''} {results.matches.length === 1 ? 'match' : 'matches'} in {results.fileCount} {results.fileCount === 1 ? 'file' : 'files'}.{results.truncated ? ' Narrow your search to see more.' : ''}</p><ul className="workspace-search-results">{results.matches.map(match => <li key={`${match.fileId}:${match.start}`}><button className="text-button" aria-label={`Open match ${match.path}:${match.line}:${match.column}`} onClick={() => { dialog.current?.close(); onOpen(match); }}><strong>{match.path}:{match.line}:{match.column}</strong><code>{match.preview}</code></button></li>)}</ul></>}
    </dialog>
  </>;
}
