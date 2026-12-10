import { useEffect, useState } from 'react';
import { Workbench } from '../workspace/Workbench';
import { apiBase, type Account } from './client';
import { AcceptInvitation } from './AcceptInvitation';

export function AuthGate() {
  const [invitation, setInvitation] = useState(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get('invite');
    if (token !== null) history.replaceState({ ...history.state, invitationPending: true }, '', location.pathname + location.search);
    return token;
  });
  const [status, setStatus] = useState<{ enabled: boolean; firstAccount: boolean; user: Account | null } | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [displayName, setDisplayName] = useState('');
  const [pending, setPending] = useState(false);
  const load = async () => {
    setError('');
    try {
      const response = await fetch(`${apiBase}/api/auth/me`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(10000) });
      const result = await response.json();
      if (!response.ok || typeof result.enabled !== 'boolean') throw new Error('The server is outdated. Restart npm run dev.');
      setStatus(result); if (result.firstAccount) setMode('register');
    } catch (reason) { setError(reason instanceof TypeError ? 'Cannot reach the account service. Start or restart npm run dev.' : reason instanceof Error ? reason.message : 'Account service unavailable.'); }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    // Hash-only navigation can reuse the current page. Reload through the usual
    // unsaved-work guard rather than unmounting an editor that holds local edits.
    const changed = () => { if (new URLSearchParams(location.hash.slice(1)).has('invite')) location.reload(); };
    addEventListener('hashchange', changed); return () => removeEventListener('hashchange', changed);
  }, []);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setPending(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/auth/${mode}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, ...(mode === 'register' ? { displayName } : {}) }), signal: AbortSignal.timeout(20000) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Sign-in failed.');
      setPassword(''); setStatus({ enabled: true, firstAccount: false, user: result.user });
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Account request failed.'); }
    finally { setPending(false); }
  };
  const signOut = async () => {
    const response = await fetch(`${apiBase}/api/auth/logout`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!response.ok && response.status !== 401) throw new Error('Sign-out failed. Check the server and retry.');
    setMode('login'); setError('');
    setStatus(current => current && { ...current, user: null });
  };
  const cancelInvitation = () => { history.replaceState({ ...history.state, invitationPending: false }, '', location.pathname + location.search); setInvitation(null); setStatus(current => current && { ...current }); };
  if (status?.enabled && status.user && invitation !== null) return <AcceptInvitation token={invitation} account={status.user} onCancel={cancelInvitation} onSwitchAccount={signOut} />;
  if (status?.enabled && status.user && history.state?.invitationPending) return <main className="account-screen"><section className="account-card"><h1>Reopen your invitation</h1><p>The invitation token was kept only in memory and was cleared by this page reload. Open the original invitation link again to review it.</p><button className="save-button" onClick={cancelInvitation}>Back to editor</button></section></main>;
  if (status && (!status.enabled || status.user)) return <Workbench key={status.user?.id ?? 'legacy-test'} account={status.user} onProfileChange={user => setStatus(current => current && { ...current, user })} onSignOut={status.enabled ? signOut : undefined} />;
  return <main className="account-screen"><section className="account-card">
    <span className="account-brand">CodeRoom / collaborative IDE</span>
    <h1>{!status ? 'Connecting to CodeRoom' : mode === 'register' ? 'Create your account' : 'Welcome back'}</h1>
    <p>Sign in to create private shared workspaces and collaborate with registered members. Browser drafts remain on this device.</p>
    {invitation !== null && <p className="account-migration">You have a workspace invitation. Sign in or create an account, then review and accept it.</p>}
    {error && <p role="alert" className="file-error">{error}</p>}
    {!status ? <button className="save-button" onClick={() => void load()}>Retry connection</button> : <>
      {status.firstAccount && <p className="account-migration">This is the first local account. It will own the saved rooms created before accounts were added.</p>}
      <form onSubmit={event => void submit(event)}>
        {mode === 'register' && <label>Display name<input autoComplete="nickname" value={displayName} minLength={2} maxLength={40} onChange={event => setDisplayName(event.target.value)} required disabled={pending} /></label>}
        <label>Email<input type="email" autoComplete="username" value={email} maxLength={254} onChange={event => setEmail(event.target.value)} required disabled={pending} /></label>
        <label>Password<input type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={password} minLength={12} onChange={event => setPassword(event.target.value)} required disabled={pending} /></label>
        <small>At least 12 characters.</small>
        <button className="save-button" type="submit" disabled={pending}>{pending ? 'Please wait...' : mode === 'register' ? 'Create account' : 'Sign in'}</button>
      </form>
      <button className="text-button" disabled={pending} onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>{mode === 'login' ? 'Create an account' : 'Use an existing account'}</button>
    </>}
  </section></main>;
}
