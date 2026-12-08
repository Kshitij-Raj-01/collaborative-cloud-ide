import { useEffect, useRef, useState } from 'react';
import { apiBase } from '../account/client';

type Proposal = { id: string; path: string; kind: 'edit' | 'file' | 'folder'; before: string; text: string; createdAt: number };
type Status = { expiresAt: number | null; proposals: Proposal[] };
type ChatStatus = { connected: boolean; email: string | null };

export function AgentPanel({ room, fileId, path }: { room: string; fileId: string | null; path: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>({ expiresAt: null, proposals: [] });
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [chat, setChat] = useState<ChatStatus>({ connected: false, email: null });
  const [models, setModels] = useState<{ slug: string; name: string }[]>([]);
  const [model, setModel] = useState('');
  const [prompt, setPrompt] = useState('');
  const [task, setTask] = useState<'edit' | 'create' | 'explain'>('edit');
  const [newFileName, setNewFileName] = useState('');
  const [answer, setAnswer] = useState<{ path: string; text: string } | null>(null);
  useEffect(() => { setAnswer(null); }, [room]);
  const endpoint = `${apiBase}/api/workspaces/${room}/agent`;
  const chatEndpoint = `${apiBase}/api/workspaces/${room}/chatgpt`;
  const request = async (action = '', body?: object) => {
    const response = await fetch(endpoint + action, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(10000), ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'AI connection request failed.');
    return result;
  };
  const refresh = async () => { const result = await request(); setStatus(result); };
  const chatRequest = async (action = '', payload?: object) => {
    const response = await fetch(chatEndpoint + action, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(action === '/ask' ? 100000 : 15000), ...(payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'ChatGPT request failed.');
    return result;
  };
  const refreshChat = async () => {
    const next = await chatRequest(); setChat(next);
    if (next.connected) { const data = await chatRequest('/models'); setModels(data.models); setModel(current => data.models.some((item: {slug: string}) => item.slug === current) ? current : data.models[0]?.slug ?? ''); }
    else { setModels([]); setModel(''); }
  };
  useEffect(() => {
    if (!open) return;
    let active = true;
    const update = () => { void request().then(result => { if (active) setStatus(result); }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Could not load AI proposals.'); }); };
    update(); void refreshChat().catch(reason => setError(reason instanceof Error ? reason.message : 'Could not check ChatGPT connection.'));
    const timer = setInterval(update, 4000);
    return () => { active = false; clearInterval(timer); };
  }, [open, endpoint]);
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('chatgpt');
    if (!value) return;
    setOpen(true); dialog.current?.showModal();
    if (value === 'connected') setNotice('ChatGPT connected. Choose a file and ask for a change.');
    else setError(value === 'denied' ? 'ChatGPT access was declined.' : 'ChatGPT sign-in failed. Try again.');
    const url = new URL(window.location.href); url.searchParams.delete('chatgpt'); window.history.replaceState(null, '', url);
  }, []);
  const chatAction = async (action: 'start' | 'disconnect' | 'ask') => {
    if (busy) return; setBusy(true); setError(''); setNotice('');
    try {
      if (action === 'start') { const result = await chatRequest('/start', {}); window.location.assign(result.url); return; }
      if (action === 'disconnect') { const result = await chatRequest('/disconnect', {}); await refreshChat(); setAnswer(null); setNotice(result.revoked ? 'ChatGPT disconnected.' : 'Disconnected locally. Remote revocation could not be confirmed; remove CodeRoom in ChatGPT Settings if needed.'); }
      if (action === 'ask') {
        const result = await chatRequest('/ask', { fileId, prompt, model, mode: task, ...(task === 'create' ? { newFileName } : {}) });
        if (task === 'explain') { setAnswer({ path: result.path, text: result.answer }); setNotice('Explanation ready. No file was changed.'); }
        else { setAnswer(null); setNotice(`${result.summary} Review the proposal below before applying it.`); if (task === 'create') setNewFileName(''); await refresh(); }
        setPrompt('');
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'ChatGPT request failed.'); }
    finally { setBusy(false); }
  };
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
      <p className="library-description">Ask ChatGPT to change the open file, then review and approve its proposed edit. Your CodeRoom server holds the connection; your browser never receives the ChatGPT token.</p>
      {error && <p role="alert" className="file-error">{error}</p>}{notice && <p role="status">{notice}</p>}
      <section aria-label="ChatGPT coding" className="chatgpt-coding"><h3>ChatGPT</h3>
        {chat.connected ? <><p>Connected as {chat.email}</p><button className="text-button" disabled={busy} onClick={() => void chatAction('disconnect')}>Disconnect ChatGPT</button>
          <p className="library-description">Open a file for context. Only that file and your request are sent to ChatGPT.</p>
          <p>Open file: {fileId ? path : 'Choose a file in Explorer'}</p>
          <label>Task <select value={task} onChange={event => { setTask(event.target.value as 'edit' | 'create' | 'explain'); setAnswer(null); }} disabled={busy}><option value="edit">Edit open file</option><option value="create">Create file beside open file</option><option value="explain">Explain open file</option></select></label>
          {task === 'create' && <label>New file name <input value={newFileName} maxLength={128} onChange={event => setNewFileName(event.target.value)} placeholder="utils.ts" disabled={busy} /></label>}
          <label>Model <select value={model} onChange={event => setModel(event.target.value)} disabled={busy}>{models.map(item => <option value={item.slug} key={item.slug}>{item.name}</option>)}</select></label>
          <label>{task === 'create' ? 'What should the new file contain?' : task === 'explain' ? 'What do you want to understand?' : 'What should ChatGPT change?'} <textarea value={prompt} maxLength={2000} onChange={event => setPrompt(event.target.value)} placeholder={task === 'create' ? 'For example: Add a reusable input validation helper' : task === 'explain' ? 'For example: Explain this function and possible edge cases' : 'For example: Add input validation and explain the error'} /></label>
          <button className="save-button" disabled={busy || !fileId || !model || !prompt.trim() || (task === 'create' && !newFileName.trim())} onClick={() => void chatAction('ask')}>{busy ? 'Working…' : 'Ask ChatGPT'}</button>
          {answer && <section aria-label="ChatGPT explanation" className="chatgpt-answer"><h4>Explanation of {answer.path}</h4><p className="library-description">Based on the file snapshot at the time of your request. No code was changed.</p><div>{answer.text}</div></section>}
        </> : <button className="save-button" disabled={busy} onClick={() => void chatAction('start')}>Continue with ChatGPT</button>}
      </section>
      <details><summary>Advanced: connect Codex or Claude Code on this computer</summary>
      <p className="library-description">External agents use a local workspace connection and can propose file changes. They cannot run commands through this connection.</p>
      <p>{status.expiresAt ? `Connection expires ${new Date(status.expiresAt).toLocaleTimeString()}` : 'No active external agent connection.'}</p>
      <div className="runtime-controls"><button className="save-button" disabled={busy} onClick={() => void act('/connect')}>{status.expiresAt ? 'Replace connection' : 'Create connection'}</button>{status.expiresAt && <button className="text-button" disabled={busy} onClick={() => void act('/disconnect')}>Disconnect agent</button>}</div>
      {token && <section aria-label="Agent setup"><h3>Set up your agent</h3><p className="library-description">These commands contain a one-hour workspace token. Run one command in PowerShell on the same computer as CodeRoom. Keep the token private. Reconnect after it expires.</p>
        <button className="text-button" onClick={() => void copy(codexCommand)}>Copy Codex setup</button><pre aria-label="Codex setup command">{codexCommand}</pre>
        <button className="text-button" onClick={() => void copy(claudeCommand)}>Copy Claude Code setup</button><pre aria-label="Claude Code setup command">{claudeCommand}</pre>
      </section>}
      </details>
      <h3>Proposed edits</h3>
      {!status.proposals.length && <p>No edits waiting for review.</p>}
      {status.proposals.map(item => <section key={item.id} aria-label={`AI proposal for ${item.path}`} className="git-comparison"><h4>{item.kind === 'edit' ? 'Edit' : item.kind === 'file' ? 'New file' : 'New folder'}: {item.path}</h4><p className="library-description">Proposed {new Date(item.createdAt).toLocaleString()}. Approval checks that the current file or workspace tree still matches the proposal.</p><div><div><strong>Current at proposal time</strong><pre>{item.before || '(new entry)'}</pre></div><div><strong>Proposed</strong><pre>{item.text || '(empty folder)'}</pre></div></div><button className="save-button" disabled={busy} onClick={() => void act('/approve', { id: item.id })}>{item.kind === 'edit' ? 'Approve edit' : 'Approve creation'}</button><button className="text-button" disabled={busy} onClick={() => void act('/dismiss', { id: item.id })}>Dismiss</button></section>)}
    </dialog></>;
}
