import { useRef, useState } from 'react';
import { Blocks } from 'lucide-react';
import { sidePanelKeyDown, toggleSidePanel } from '../workspace/side-panel';
import type { CodeRoomExtension } from './api';

export function ExtensionManager({ extensions, enabled, onToggle }: { extensions: readonly CodeRoomExtension[]; enabled: readonly string[]; onToggle: (id: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return <>
    <button className="text-button" title="Extensions" onClick={() => { toggleSidePanel(dialog.current); setOpen(!!dialog.current?.open); }}><Blocks size={20} /><span>Extensions</span></button>
    <dialog ref={dialog} className="workspace-library workbench-dock" aria-label="CodeRoom extensions" onKeyDown={sidePanelKeyDown} onClose={() => setOpen(false)}>
      <div className="library-heading"><h2>CodeRoom extensions</h2><button className="text-button" onClick={() => dialog.current?.close()}>Close extensions</button></div>
      {open && <><p className="library-description">Enable bundled editor commands in this browser. Commands edit the shared document with your own undo history.</p>
        <ul>{extensions.map(extension => <li key={extension.id}><label><input type="checkbox" checked={enabled.includes(extension.id)} onChange={() => onToggle(extension.id)} /> {extension.name}</label><p>{extension.description}</p><small>{extension.commands.map(command => command.label).join(' · ')}</small></li>)}</ul>
        <p className="library-description">These extensions ship with CodeRoom. Repository contributors can add a command through the typed API; external extension installation is not enabled.</p></>}
    </dialog>
  </>;
}
