import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useCommandRequest } from './use-command-request';
import { linePosition, type TextPosition } from './navigation';

export function GoToLine({ enabled, line, column, getText, onGo, request }: { enabled: boolean; request?: string; line: number; column: number; getText: () => string; onGo: (position: TextPosition) => void }) {
  const dialog = useRef<HTMLDialogElement>(null); const input = useRef<HTMLInputElement>(null); const composing = useRef(false);
  const [visible, setVisible] = useState(false);
  const [value, setValue] = useState(''); const [error, setError] = useState('');
  const show = () => {
    if (!enabled) return;
    setValue(String(line)); setError(''); setVisible(true); dialog.current?.showModal();
  };
  useCommandRequest(request, enabled, show);
  useLayoutEffect(() => { if (visible) { input.current?.focus(); input.current?.select(); } }, [visible]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'g' || event.isComposing || event.keyCode === 229 || composing.current || !enabled) return;
      const active = document.querySelector('dialog[open]:modal');
      if (active && active !== dialog.current) return;
      event.preventDefault();
      if (dialog.current?.open) input.current?.focus(); else show();
    };
    window.addEventListener('keydown', shortcut); return () => window.removeEventListener('keydown', shortcut);
  }, [enabled, line]);
  useEffect(() => { if (!enabled) dialog.current?.close(); }, [enabled]);
  return <>
    <button className="text-button status-location" aria-label="Go to line" aria-description={`Current position: line ${line}, column ${column}.`} title="Go to line (Ctrl+G)" disabled={!enabled} onClick={show}>Ln {line}, Col {column}</button>
    <dialog ref={dialog} className="workspace-library go-to-line" aria-label="Go to line" onClose={() => { composing.current = false; setVisible(false); }} onCancel={event => { if (composing.current) event.preventDefault(); }}>
      <div className="library-heading"><h2>Go to line</h2><button className="text-button" onClick={() => dialog.current?.close()}>Close go to line</button></div>
      <p className="library-description" id="go-to-line-help">Enter line or line:column. Numbering starts at 1. Columns past the line end go to its end.</p>
      <form className="file-form" onSubmit={event => {
        event.preventDefault(); if (!enabled || composing.current) return;
        try { const position = linePosition(getText(), value); dialog.current?.close(); onGo(position); }
        catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not navigate to this position.'); }
      }}>
        <label>Line and column<input ref={input} aria-label="Line and column" aria-describedby="go-to-line-help" aria-invalid={!!error} value={value} maxLength={32} placeholder="12:5" onChange={event => { setValue(event.target.value); setError(''); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || composing.current || event.keyCode === 229)) event.preventDefault(); }} /></label>
        {error && <p role="alert" className="file-error">{error}</p>}
        <button className="save-button" type="submit" disabled={!enabled || !value.trim()}>Go</button>
      </form>
    </dialog>
  </>;
}
