import { useState } from 'react';
import { apiBase, type Account } from './client';
import { ROOM_PATTERN } from '../collaboration/session';

export function AcceptInvitation({ token, account, onCancel, onSwitchAccount }: { token: string; account: Account; onCancel: () => void; onSwitchAccount: () => Promise<void> }) {
  const [pending, setPending] = useState(false); const [error, setError] = useState('');
  const accept = async () => {
    setPending(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/invitations/redeem`, { credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }), signal: AbortSignal.timeout(15000) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not accept invitation.');
      if (typeof result.room !== 'string' || !ROOM_PATTERN.test(result.room)) throw new Error('Invalid invitation response.');
      location.assign(`/?room=${encodeURIComponent(result.room)}`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not accept invitation.'); setPending(false); }
  };
  return <main className="account-screen"><section className="account-card">
    <span className="account-brand">CodeRoom / workspace invitation</span><h1>Join a workspace</h1>
    <p>Accept this invitation to join as a collaborator and edit the shared files.</p>
    <p className="invitation-account">Signed in as <strong>{account.email}</strong></p>
    {error && <p role="alert" className="file-error">{error}</p>}
    <button className="save-button" disabled={pending} onClick={() => void accept()}>{pending ? 'Joining...' : 'Accept invitation'}</button>
    <button className="text-button" disabled={pending} onClick={onCancel}>Cancel invitation</button>
    <button className="text-button" disabled={pending} onClick={() => { void onSwitchAccount().catch(reason => setError(reason instanceof Error ? reason.message : 'Could not switch accounts.')); }}>Use another account</button>
  </section></main>;
}
