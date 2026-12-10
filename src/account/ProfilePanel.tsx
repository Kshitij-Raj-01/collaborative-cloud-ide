import { useRef, useState } from 'react';
import { CircleUserRound } from 'lucide-react';
import { apiBase, type Account } from './client';
import { sidePanelKeyDown, toggleSidePanel } from '../workspace/side-panel';

export function ProfilePanel({ account, onChange }: { account: Account; onChange: (account: Account) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(account.displayName ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(`${apiBase}/api/auth/profile`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: name }), signal: AbortSignal.timeout(10000) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not save your profile.');
      onChange(result.user); setName(result.user.displayName); setNotice('Display name saved. Collaborators will see it in this session.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save your profile.'); }
    finally { setBusy(false); }
  };
  return <><button className="text-button" title="Profile" onClick={() => { setName(account.displayName ?? ''); setError(''); setNotice(''); toggleSidePanel(dialog.current); }}><CircleUserRound size={20} /><span>Profile</span></button>
    <dialog ref={dialog} className="workspace-library workbench-dock" aria-label="Profile settings" onKeyDown={sidePanelKeyDown}>
      <div className="library-heading"><h2>Profile</h2><button className="text-button" onClick={() => dialog.current?.close()}>Close profile</button></div>
      <p className="library-description">This name appears beside your cursor and in the collaborator list.</p>
      <form className="file-form" onSubmit={event => void save(event)}>
        <label>Display name<input aria-label="Display name" autoComplete="nickname" value={name} minLength={2} maxLength={40} onChange={event => setName(event.target.value)} required disabled={busy} /></label>
        <p className="library-description">Account: {account.email}</p>
        <button className="save-button" disabled={busy || name.trim() === account.displayName} type="submit">{busy ? 'Saving…' : 'Save profile'}</button>
      </form>
      {error && <p role="alert" className="file-error">{error}</p>}
      {notice && <p role="status" className="library-description">{notice}</p>}
    </dialog></>;
}
