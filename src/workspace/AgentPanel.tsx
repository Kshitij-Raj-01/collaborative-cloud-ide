import { useEffect, useRef, useState } from 'react';
import { Bot } from 'lucide-react';
import { openSidePanel, sidePanelKeyDown, toggleSidePanel } from './side-panel';
import { apiBase } from '../account/client';
import { AgentProposal, type AgentProposalData } from './AgentProposal';

type Status = { expiresAt: number | null; proposals: AgentProposalData[] };
type ChatStatus = { connected: boolean; email: string | null; running?: boolean; requestLimit?: number; requestsRemaining?: number; resetsAt?: number | null };

export function AgentPanel({ room, fileId, path, files }: { room: string; fileId: string | null; path: string; files: { id: string; path: string }[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>({ expiresAt: null, proposals: [] });
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [chat, setChat] = useState<ChatStatus>({ connected: false, email: null });
  const [models, setModels] = useState<{ slug: string; name: string }[]>([]);
  const [model, setModel] = useState('');
  const [prompt, setPrompt] = useState('');
  const [task, setTask] = useState<'edit' | 'create' | 'explain'>('edit');
  const [newFileName, setNewFileName] = useState('');
  const [answer, setAnswer] = useState<{ path: string; text: string } | null>(null);
  const [contextFileIds, setContextFileIds] = useState<string[]>([]);
  useEffect(() => { setAnswer(null); setContextFileIds([]); }, [room]);
  useEffect(() => { setContextFileIds(current => { const next = current.filter(id => id !== fileId && files.some(item => item.id === id)); return next.length === current.length ? current : next; }); }, [fileId, files]);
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
    setOpen(true); openSidePanel(dialog.current);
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
        const result = await chatRequest('/ask', { fileId, prompt, model, mode: task, contextFileIds, ...(task === 'create' ? { newFileName } : {}) });
        if (task === 'explain') { setAnswer({ path: result.path, text: result.answer }); setNotice('Explanation ready. No file was changed.'); }
        else { setAnswer(null); setNotice(`${result.summary} Review the proposal below before applying it.`); if (task === 'create') setNewFileName(''); await refresh(); }
        setPrompt('');
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'ChatGPT request failed.'); }
    finally { if (action === 'ask') { try { setChat(await chatRequest()); } catch { /* Keep the original request result visible. */ } } setBusy(false); }
  };
  const cancelChat = async () => {
    if (canceling) return;
    setCanceling(true); setError('');
    try { const result = await chatRequest('/cancel', {}); setNotice(result.canceled ? 'Cancel requested. Waiting for the model request to stop.' : 'No ChatGPT request is running.'); setChat(await chatRequest()); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not cancel ChatGPT request.'); }
    finally { setCanceling(false); }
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
  return <><button className="text-button" title="AI agents" onClick={() => { toggleSidePanel(dialog.current); setOpen(!!dialog.current?.open); }}><Bot size={20} /><span>AI agents</span></button>
    <dialog ref={dialog} className="workspace-library source-control workbench-dock" aria-label="AI agents" onKeyDown={sidePanelKeyDown} onClose={() => { setOpen(false); setToken(''); }}>
      <header><h2>AI agents</h2><button className="icon-button" aria-label="Close AI agents" onClick={() => dialog.current?.close()}>×</button></header>
      <p className="library-description">Ask ChatGPT to change the open file, then review and approve its proposed edit. Your CodeRoom server holds the connection; your browser never receives the ChatGPT token.</p>
      {error && <p role="alert" className="file-error">{error}</p>}{notice && <p role="status">{notice}</p>}
      <section aria-label="ChatGPT coding" className="chatgpt-coding"><h3>ChatGPT</h3>
        {chat.connected ? <><p>Connected as {chat.email}</p><button className="text-button" disabled={busy} onClick={() => void chatAction('disconnect')}>Disconnect ChatGPT</button>
          {typeof chat.requestsRemaining === 'number' && <p className="library-description">{chat.requestsRemaining} of {chat.requestLimit} requests available{chat.resetsAt ? ` · resets ${new Date(chat.resetsAt).toLocaleTimeString()}` : ' per 10 minutes'}. At most two requests run at once on this local server.</p>}
          <p className="library-description">The open file and your request are sent to ChatGPT. You can add up to three related files as read-only context. CodeRoom blocks common credential files and recognizable secrets before sending.</p>
          <p>Open file: {fileId ? path : 'Choose a file in Explorer'}</p>
          {fileId && files.some(item => item.id !== fileId) && <fieldset className="chatgpt-context"><legend>Related files ({contextFileIds.length}/3)</legend><p className="library-description">Only checked files are included with your request. AI changes still target one file.</p><div>{files.filter(item => item.id !== fileId).map(item => <label key={item.id}><input type="checkbox" checked={contextFileIds.includes(item.id)} disabled={busy || (!contextFileIds.includes(item.id) && contextFileIds.length >= 3)} onChange={event => setContextFileIds(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))} />{item.path}</label>)}</div></fieldset>}
          <label>Task <select value={task} onChange={event => { setTask(event.target.value as 'edit' | 'create' | 'explain'); setAnswer(null); }} disabled={busy}><option value="edit">Edit open file</option><option value="create">Create file beside open file</option><option value="explain">Explain open file</option></select></label>
          {task === 'create' && <label>New file name <input value={newFileName} maxLength={128} onChange={event => setNewFileName(event.target.value)} placeholder="utils.ts" disabled={busy} /></label>}
          <label>Model <select value={model} onChange={event => setModel(event.target.value)} disabled={busy}>{models.map(item => <option value={item.slug} key={item.slug}>{item.name}</option>)}</select></label>
          <label>{task === 'create' ? 'What should the new file contain?' : task === 'explain' ? 'What do you want to understand?' : 'What should ChatGPT change?'} <textarea value={prompt} maxLength={2000} onChange={event => setPrompt(event.target.value)} placeholder={task === 'create' ? 'For example: Add a reusable input validation helper' : task === 'explain' ? 'For example: Explain this function and possible edge cases' : 'For example: Add input validation and explain the error'} /></label>
          <button className="save-button" disabled={busy || !fileId || !model || !prompt.trim() || (task === 'create' && !newFileName.trim())} onClick={() => void chatAction('ask')}>{busy ? 'Working…' : 'Ask ChatGPT'}</button>
          {(busy || chat.running) && <button className="text-button" disabled={canceling} onClick={() => void cancelChat()}>{canceling ? 'Canceling…' : 'Cancel request'}</button>}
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
      {status.proposals.map(item => <AgentProposal key={item.id} item={item} busy={busy} approve={() => void act('/approve', { id: item.id })} dismiss={() => void act('/dismiss', { id: item.id })} />)}
    </dialog></>;
}
