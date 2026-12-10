import { useRef, useState } from 'react';
import { UsersRound } from 'lucide-react';
import { sidePanelKeyDown, toggleSidePanel } from '../workspace/side-panel';
import { apiBase } from './client';
import { InvitationManager } from './InvitationManager';
import { AuditHistory } from './AuditHistory';
type Member = { id: string; email: string; displayName?: string; role: string };
export function AccessPanel({ room }: { room: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<{ owner: boolean; members: Member[] } | null>(null);
  const [error, setError] = useState(''); const [email, setEmail] = useState(''); const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'members' | 'invitations' | 'activity'>('members');
  const request = async (action?: string, body?: unknown) => {
    setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/workspaces/${room}/members${action === 'remove' ? '/remove' : ''}`, {
        credentials: 'include', method: action ? 'POST' : 'GET', cache: 'no-store',
        ...(action ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000),
      });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Access request failed.');
      setData(result); if (action === 'add') setEmail('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load members.'); }
    finally { setBusy(false); }
  };
  return <><button className="text-button" title="Manage access" onClick={() => { toggleSidePanel(dialog.current); if (dialog.current?.open) void request(); }}><UsersRound size={20} /><span>Manage access</span></button>
    <dialog className="workspace-library workbench-dock" ref={dialog} aria-label="Workspace access" onKeyDown={sidePanelKeyDown} onClose={() => setView('members')}>
      <div className="library-heading"><h2>Workspace access</h2><button className="text-button" onClick={() => dialog.current?.close()}>Close access</button></div>
      <p className="library-description">Only members can open this workspace. Add an email or create an invitation link to grant collaborator access.</p>
      {data?.owner && <div className="access-tabs"><button className="text-button" aria-pressed={view === 'members'} onClick={() => setView('members')}>Members</button><button className="text-button" aria-pressed={view === 'invitations'} onClick={() => setView('invitations')}>Invitations</button><button className="text-button" aria-pressed={view === 'activity'} onClick={() => setView('activity')}>Activity</button></div>}
      {error && <p role="alert" className="file-error">{error}</p>}
      {view === 'invitations' && data?.owner ? <InvitationManager room={room} /> : view === 'activity' && data?.owner ? <AuditHistory room={room} /> : <>
      {data?.owner && <form className="file-form" onSubmit={event => { event.preventDefault(); void request('add', { email }); }}>
        <label>Collaborator email<input type="email" aria-label="Collaborator email" value={email} onChange={event => setEmail(event.target.value)} required disabled={busy} /></label>
        <p className="library-description">Ask your collaborator to create a local account first, then add their email here.</p>
        <button type="submit" className="save-button" disabled={busy}>Add collaborator</button>
      </form>}
      <ul className="library-list">{data?.members.map(member => <li key={member.id}><div><strong>{member.displayName || member.email}</strong><p>{member.email} · {member.role}</p></div>{data.owner && member.role !== 'owner' && <button className="text-button" aria-label={`Remove ${member.email}`} disabled={busy} onClick={() => void request('remove', { userId: member.id })}>Remove</button>}</li>)}</ul>
      <button className="text-button" disabled={busy} onClick={() => void request()}>Refresh access</button>
      </>}
    </dialog>
  </>;
}
