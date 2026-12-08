import { RuntimeLineDiff } from './RuntimeLineDiff';

export type AgentProposalData = { id: string; path: string; kind: 'edit' | 'file' | 'folder'; before: string; text: string; createdAt: number };

export function AgentProposal({ item, busy, approve, dismiss }: { item: AgentProposalData; busy: boolean; approve: () => void; dismiss: () => void }) {
  const title = item.kind === 'edit' ? 'Edit' : item.kind === 'file' ? 'New file' : 'New folder';
  return <section aria-label={`AI proposal for ${item.path}`} className="agent-proposal">
    <h4>{title}: {item.path}</h4>
    <p className="library-description">Proposed {new Date(item.createdAt).toLocaleString()}. Approval checks that the current file or workspace tree still matches the proposal.</p>
    {item.kind === 'folder' ? <p>Creates an empty folder.</p> : <RuntimeLineDiff label={`Changes in ${item.path}`} before={item.kind === 'edit' ? { kind: 'file', text: item.before } : null} after={{ kind: 'file', text: item.text }} />}
    {item.kind !== 'folder' && <details><summary>Show complete file versions</summary><div className="git-comparison"><div><strong>{item.kind === 'edit' ? 'Current at proposal time' : 'New file'}</strong><pre>{item.kind === 'edit' ? item.before || '(empty file)' : '(file does not exist)'}</pre></div><div><strong>Proposed</strong><pre>{item.text || '(empty file)'}</pre></div></div></details>}
    <div className="runtime-controls"><button className="save-button" disabled={busy} onClick={approve}>{item.kind === 'edit' ? 'Approve edit' : 'Approve creation'}</button><button className="text-button" disabled={busy} onClick={dismiss}>Dismiss</button></div>
  </section>;
}
