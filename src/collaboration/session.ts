import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import * as Y from 'yjs';
import type { EditorDocument, Selection } from '../editor/document';
import { serviceUrl } from './service-url';

export type ConnectionState = 'connecting' | 'syncing' | 'synced' | 'disconnected' | 'limited' | 'rejected';
export type Participant = { id: number; name: string; selection?: Selection };
export const ROOM_PATTERN = /^[a-z0-9][a-z0-9-]{2,47}$/;

export class CollaborationSession {
  readonly provider: HocuspocusProvider;
  readonly socket: HocuspocusProviderWebsocket;
  private connected = false;
  private synced = false;
  private initialized = false;
  private pending = 0;
  private rejected = false;
  private limited = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly model: EditorDocument,
    room: string,
    private readonly stateChanged: (state: ConnectionState, ready: boolean) => void,
    private readonly peopleChanged: (people: Participant[]) => void,
    displayName?: string,
  ) {
    const socketUrl = serviceUrl(import.meta.env.VITE_COLLABORATION_URL, location);
    const service = new URL(socketUrl);
    service.protocol = service.protocol === 'wss:' ? 'https:' : 'http:';
    let checkingAccess = false;
    const verifyAccess = async () => {
      if (checkingAccess || this.rejected || !navigator.onLine) return;
      checkingAccess = true;
      try {
        const response = await fetch(new URL(`/api/workspaces/${room.split('~')[0]}/files`, service), { credentials: 'include', signal: AbortSignal.timeout(3000), cache: 'no-store' });
        if (response.status === 401 || response.status === 403 || response.status === 404) { this.rejected = true; this.socket.disconnect(); this.report(); }
      } catch { /* A network outage is still a recoverable disconnection. */ }
      finally { checkingAccess = false; }
    };
    this.socket = new HocuspocusProviderWebsocket({
      url: socketUrl,
      autoConnect: false,
      minDelay: 200,
      maxDelay: 2000,
    });
    this.provider = new HocuspocusProvider({
      websocketProvider: this.socket,
      name: room,
      token: 'session-cookie',
      document: model.doc,
      onDisconnect: () => { this.connected = false; this.synced = false; this.report(); void verifyAccess(); },
      onClose: ({ event }) => {
        if (event.code === 4401 || event.reason === 'Session or workspace access ended.') { this.rejected = true; this.socket.disconnect(); }
        this.connected = false; this.synced = false; this.report();
        if (!this.rejected) void verifyAccess();
      },
      onStatus: ({ status }) => { this.connected = status === 'connected'; if (!this.connected) this.synced = false; this.report(); },
      onSynced: ({ state }) => { this.synced = state; if (state) { this.initialized = true; this.limited = false; } this.report(); },
      onUnsyncedChanges: ({ number }) => { this.pending = number; this.report(); },
      onAuthenticationFailed: ({ reason }) => {
        if (['account-capacity', 'cluster-capacity', 'admission-unavailable'].includes(reason)) {
          this.limited = true;
          this.socket.disconnect();
          this.report();
          if (!this.retryTimer) this.retryTimer = setTimeout(() => { this.retryTimer = undefined; if (navigator.onLine && !this.rejected) void this.socket.connect(); }, 3000);
          return;
        }
        this.rejected = true; this.report(); this.socket.disconnect();
      },
      onStateless: ({ payload }) => {
        if (payload === 'presence:refresh') {
          const awareness = this.provider.awareness;
          const local = awareness?.getLocalState();
          // Republish with a new awareness clock. A reconnecting client discarded
          // old remote presence; an equal-clock replay cannot revive it.
          if (awareness && local) awareness.setLocalState({ ...local });
        }
      },
      onAwarenessChange: () => this.reportPeople(),
      onAwarenessUpdate: () => this.reportPeople(),
    });
    this.provider.attach();
    this.setDisplayName(displayName ?? 'Developer');
    model.doc.on('afterTransaction', this.reportPeople);
    window.addEventListener('offline', this.goOffline);
    window.addEventListener('online', this.goOnline);
    if (navigator.onLine) void this.socket.connect();
  }

  private goOffline = (): void => { this.socket.disconnect(); this.connected = false; this.synced = false; this.report(); };
  private goOnline = (): void => { if (!this.rejected) void this.socket.connect(); };

  private report(): void {
    const state = this.rejected ? 'rejected' : this.limited ? 'limited' : !this.connected ? (this.initialized ? 'disconnected' : 'connecting') : !this.synced || this.pending ? 'syncing' : 'synced';
    this.stateChanged(state, this.initialized);
    if (!this.connected) this.peopleChanged([]);
    else if (this.synced) this.reportPeople();
  }

  publishSelection(selection: Selection): void {
    const anchored = this.model.anchor(selection);
    this.provider.setAwarenessField('selection', {
      start: Y.relativePositionToJSON(anchored.start),
      end: Y.relativePositionToJSON(anchored.end),
      direction: anchored.direction,
    });
  }

  setDisplayName(name: string): void {
    this.provider.setAwarenessField('name', name);
  }

  private reportPeople = (): void => {
    if (!this.connected || !this.provider?.awareness) return;
    const people: Participant[] = [];
    for (const [id, state] of this.provider.awareness.getStates()) {
      if (id === this.model.doc.clientID) continue;
      let selection: Selection | undefined;
      try {
        if (state.selection) selection = this.model.resolve({
          start: Y.createRelativePositionFromJSON(state.selection.start),
          end: Y.createRelativePositionFromJSON(state.selection.end),
          direction: state.selection.direction,
        });
      } catch { /* Presence is untrusted advisory data, not document authority. */ }
      people.push({ id, name: typeof state.name === 'string' ? state.name.slice(0, 40) : 'Developer', selection });
    }
    this.peopleChanged(people);
  };

  destroy(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    window.removeEventListener('offline', this.goOffline);
    window.removeEventListener('online', this.goOnline);
    this.model.doc.off('afterTransaction', this.reportPeople);
    this.provider.destroy();
    this.socket.destroy();
  }
}
