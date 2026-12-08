import { useEffect, useState } from 'react';
import { apiBase } from './client';

type Event = { id: string; at: number; actorId: string; action: string; targetId?: string; correlationId: string };

export function AuditHistory({ room }: { room: string }) {
  const [events, setEvents] = useState<Event[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async (signal?: AbortSignal) => {
    setBusy(true); setError('');
    try {
      const response = await fetch(`${apiBase}/api/workspaces/${room}/audit`, { credentials: 'include', cache: 'no-store', signal: signal ?? AbortSignal.timeout(15000) });
      const result = await response.json();
      if (!response.ok || !Array.isArray(result.events)) throw new Error(result.error ?? 'Could not load activity.');
      setEvents(result.events);
    } catch (reason) {
      if (!signal?.aborted) setError(reason instanceof Error ? reason.message : 'Could not load activity.');
    } finally { if (!signal?.aborted) setBusy(false); }
  };
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [room]);
  return <section aria-label="Management activity">
    <p className="library-description">Recent workspace management activity. This local log keeps the latest 512 events across workspaces and shows up to 100 for this room. It records IDs and actions, never invitation links, command text or source code.</p>
    {error && <p role="alert" className="file-error">{error}</p>}
    <button className="text-button" disabled={busy} onClick={() => void load()}>Refresh activity</button>
    {events.length === 0 && !busy && !error && <p>No activity recorded yet.</p>}
    <ul className="library-list">{events.map(event => <li key={event.id}><div><strong>{event.action.replaceAll('.', ' ').replaceAll('_', ' ')}</strong><p>{new Date(event.at).toLocaleString()} · Actor {event.actorId}{event.targetId ? ` · Target ${event.targetId}` : ''}</p><small>Correlation {event.correlationId}</small></div></li>)}</ul>
  </section>;
}
