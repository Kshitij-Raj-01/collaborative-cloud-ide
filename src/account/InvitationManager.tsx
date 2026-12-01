import { useEffect, useState } from 'react';
import { apiBase } from './client';
import { invitationStatus, type InvitationSummary } from './invitations';

export function InvitationManager({ room }: { room: string }) {
  const [items, setItems] = useState<InvitationSummary[]>([]);
  const [hours, setHours] = useState(24); const [uses, setUses] = useState(1);
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);
  const [busy, setBusy] = useState(true); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const endpoint = `${apiBase}/api/workspaces/${room}/invitations`;
  const refresh = async () => {
    const response = await fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(15000) });
    const result = await response.json(); if (!response.ok || !Array.isArray(result.invitations)) throw new Error(result.error ?? 'Could not load invitations.');
    setItems(result.invitations);
  };
  const load = async () => {
    setBusy(true); setError('');
    try { await refresh(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load invitations.'); }
    finally { setBusy(false); }
  };
  useEffect(() => { void load(); }, [endpoint]);
  const mutate = async (id?: string) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(id ? `${endpoint}/${id}/revoke` : endpoint, {
        credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(id ? {} : { hours, maxUses: uses }), signal: AbortSignal.timeout(15000),
      });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Invitation request failed.');
      const invitation = result.invitation as InvitationSummary;
      setItems(current => [invitation, ...current.filter(item => item.id !== invitation.id)]);
      if (id) { if (link?.id === id) setLink(null); setNotice('Invitation revoked. Existing members keep their access.'); }
      else { setLink({ id: invitation.id, url: `${location.origin}/#invite=${encodeURIComponent(result.token)}` }); setNotice('Copy this link before closing this panel. It will not be shown again.'); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Invitation request failed.'); }
    finally { setBusy(false); }
  };
  return <section aria-label="Invitation links">
    <p className="library-description">Invite someone without knowing their email. Anyone holding an active link can sign in and accept it as a collaborator.</p>
    <form className="file-form" aria-label="Create invitation" onSubmit={event => { event.preventDefault(); void mutate(); }}>
      <label>Expires after<select aria-label="Invitation duration" value={hours} onChange={event => setHours(Number(event.target.value))} disabled={busy}><option value={1}>1 hour</option><option value={24}>24 hours</option><option value={168}>7 days</option></select></label>
      <label>Maximum new members<select aria-label="Invitation uses" value={uses} onChange={event => setUses(Number(event.target.value))} disabled={busy}><option value={1}>1 member</option><option value={5}>5 members</option><option value={10}>10 members</option></select></label>
      <button className="save-button" type="submit" disabled={busy}>{busy ? 'Working...' : 'Create invitation link'}</button>
    </form>
    {error && <p role="alert" className="file-error">{error}</p>}
    {notice && <p role="status" className="library-description">{notice}</p>}
    {link && <div className="invitation-copy"><label>Invitation link<input aria-label="Invitation link" autoComplete="off" spellCheck={false} readOnly value={link.url} onFocus={event => event.currentTarget.select()} /></label><button className="save-button" onClick={() => { void navigator.clipboard.writeText(link.url).then(() => setNotice('Invitation link copied. Share it with your intended collaborators.')).catch(() => setError('Could not copy. Select and copy the invitation link above.')); }}>Copy invitation link</button></div>}
    <ul className="library-list">{items.map(item => <li key={item.id}><div><strong>{invitationStatus(item)}</strong><p>{item.useCount} / {item.maxUses} new members · Expires {new Date(item.expiresAt).toLocaleString()}</p><code>{item.id}</code></div>{item.revokedAt === null && item.expiresAt > Date.now() && <button className="text-button" aria-label={`Revoke invitation ${item.id}`} disabled={busy} onClick={() => void mutate(item.id)}>Revoke</button>}</li>)}</ul>
    {!items.length && <p className="library-description">No invitation links yet.</p>}
    <button className="text-button" disabled={busy} onClick={() => void load()}>Refresh invitations</button>
  </section>;
}
