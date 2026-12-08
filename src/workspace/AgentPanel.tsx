import { useEffect, useRef, useState } from 'react';
import { apiBase } from '../account/client';

type Proposal = { id: string; path: string; kind: 'edit' | 'file' | 'folder'; before: string; text: string; createdAt: number };
type Status = { expiresAt: number | null; proposals: Proposal[] };

export function AgentPanel({ room }: { room: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>({ expiresAt: null, proposals: [] });
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const endpoint = `${apiBase}/api/workspaces/${room}/agent`;
  const request = async (action = '', body?: object) => {
    const response = await fetch(endpoint + action, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(10000), ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'AI connection request failed.');
    return result;
  };
  const refresh = async () => { const result = await request(); setStatus(result); };
  useEffect(() => {
    if (!open) return;
    let active = true;
    const update = () => { void request().then(result => { if (active) setStatus(result); }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Could not load AI proposals.'); }); };
    update(); const timer = setInterval(update, 4000);
    return () => { active = false; clearInterval(timer); };
  }, [open, endpoint]);
  const act = async (action: string, body: object = {}) => {
    if (busy) return; setBusy(true); setError(''); setNotice('');
    try {
      const result = await request(action, body);
      if (action === '/connect') { setToken(result.token); setNotice('Connection created for this sign-in session. Copy setup from this screen before closing it.'); }
      if (action === '/disconnect') { setToken(''); setNotice('AI connection revoked.'); }
      if (action === '/approve') setNotice('Approved edit applied to the live workspace.');
      if (action === '/dismiss') setNotice('Proposal dismissed.');
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'AI connection request failed.'); }
    finally { setBusy(false); }
  };
  const url = `${apiBase}/mcp/${room}`;
  const name = `coderoom-${room.slice(0, 8)}`;
  const codexCommand = `$env:CODEROOM_AGENT_TOKEN='${token}'; codex mcp add ${name} --url ${url} --bearer-token-env-var CODEROOM_AGENT_TOKEN`;
  const claudeCommand = `$env:CODEROOM_AGENT_TOKEN='${token}'; claude mcp add --transport http ${name} ${url} --header 'Authorization: Bearer \${CODEROOM_AGENT_TOKEN}'`;
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setNotice('Setup command copied. Run it in PowerShell on this computer, then start your agent in the same shell.'); }
    catch { setError('Clipboard unavailable. Select and copy the command below.'); }
  };
  return <><button className="text-button" onClick={() => { setOpen(true); dialog.current?.showModal(); }}>AI agents</button>
    <dialog ref={dialog} className="workspace-library source-control" aria-label="AI agents" onClose={() => { setOpen(false); setToken(''); }}>
      <header><h2>AI agents</h2><button className="icon-button" aria-label="Close AI agents" onClick={() => dialog.current?.close()}>×</button></header>
      <p className="library-description">Connect your own Codex or Claude Code app to this shared workspace. CodeRoom does not receive your AI account credentials. The agent can read files and propose edits; you review and approve each edit here. It cannot run commands through this connection.</p>
      {error && <p role="alert" className="file-error">{error}</p>}{notice && <p role="status">{notice}</p>}
      <p>{status.expiresAt ? `Connection expires ${new Date(status.expiresAt).toLocaleTimeString()}` : 'No active connection.'}</p>
      <div className="runtime-controls"><button className="save-button" disabled={busy} onClick={() => void act('/connect')}>{status.expiresAt ? 'Replace connection' : 'Create connection'}</button>{status.expiresAt && <button className="text-button" disabled={busy} onClick={() => void act('/disconnect')}>Disconnect agent</button>}</div>
      {token && <section aria-label="Agent setup"><h3>Set up your agent</h3><p className="library-description">These commands contain a one-hour workspace token. Run one command in PowerShell on the same computer as CodeRoom. Keep the token private. Reconnect after it expires.</p>
        <button className="text-button" onClick={() => void copy(codexCommand)}>Copy Codex setup</button><pre aria-label="Codex setup command">{codexCommand}</pre>
        <button className="text-button" onClick={() => void copy(claudeCommand)}>Copy Claude Code setup</button><pre aria-label="Claude Code setup command">{claudeCommand}</pre>
      </section>}
      <h3>Proposed edits</h3>
      {!status.proposals.length && <p>No edits waiting for review. Ask your agent to list files, read a file, and propose a change.</p>}
      {status.proposals.map(item => <section key={item.id} aria-label={`AI proposal for ${item.path}`} className="git-comparison"><h4>{item.kind === 'edit' ? 'Edit' : item.kind === 'file' ? 'New file' : 'New folder'}: {item.path}</h4><p className="library-description">Proposed {new Date(item.createdAt).toLocaleString()}. Approval checks that the current file or workspace tree still matches the proposal.</p><div><div><strong>Current at proposal time</strong><pre>{item.before || '(new entry)'}</pre></div><div><strong>Proposed</strong><pre>{item.text || '(empty folder)'}</pre></div></div><button className="save-button" disabled={busy} onClick={() => void act('/approve', { id: item.id })}>{item.kind === 'edit' ? 'Approve edit' : 'Approve creation'}</button><button className="text-button" disabled={busy} onClick={() => void act('/dismiss', { id: item.id })}>Dismiss</button></section>)}
    </dialog></>;
}
