import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { CompanionRelay } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';
import type { ReplyDraft, ReplyRoute } from '../components/companions/companionReplyState.ts';

// Replies in a companion's chat (#424, board 10): the reply being written in each chat, the message ⌥↑ and ⌥↓
// highlight, the job filter of each companion (kept while the app runs, not across a restart), a quote's jump, and the
// rows of replies sent straight to a session (the engine keeps those).

interface CompanionReplyState {
  /** By chat (the companion's session): the reply being written. */
  drafts: ReadonlyMap<string, ReplyDraft>;
  /** By chat: the message the keys highlight. */
  highlights: ReadonlyMap<string, string>;
  /** By companion: the job its chat shows (a session it started). */
  filters: ReadonlyMap<string, string>;
  /** A quote was clicked: scroll that chat to the item and flash it. */
  jump: { sessionId: string; key: string; nonce: number } | null;
  /** By chat: its replies sent straight to a session, oldest first. */
  relays: ReadonlyMap<string, readonly CompanionRelay[]>;
  start(sessionId: string, draft: ReplyDraft): void;
  setRoute(sessionId: string, route: ReplyRoute): void;
  cancel(sessionId: string): void;
  setHighlight(sessionId: string, key: string | null): void;
  setFilter(companionId: string, job: string | null): void;
  jumpTo(sessionId: string, key: string): void;
  jumped(): void;
  setRelays(sessionId: string, relays: readonly CompanionRelay[]): void;
}

const without = <V>(map: ReadonlyMap<string, V>, key: string): Map<string, V> => {
  const next = new Map(map);
  next.delete(key);
  return next;
};

let jumps = 0;

export const useCompanionReplies = create<CompanionReplyState>()((set) => ({
  drafts: new Map(),
  highlights: new Map(),
  filters: new Map(),
  jump: null,
  relays: new Map(),
  start: (sessionId, draft) => set((s) => ({ drafts: new Map(s.drafts).set(sessionId, draft), highlights: without(s.highlights, sessionId) })),
  setRoute: (sessionId, route) =>
    set((s) => {
      const draft = s.drafts.get(sessionId);
      return draft ? { drafts: new Map(s.drafts).set(sessionId, { ...draft, route }) } : {};
    }),
  cancel: (sessionId) => set((s) => (s.drafts.has(sessionId) ? { drafts: without(s.drafts, sessionId) } : {})),
  setHighlight: (sessionId, key) => set((s) => ({ highlights: key ? new Map(s.highlights).set(sessionId, key) : without(s.highlights, sessionId) })),
  setFilter: (companionId, job) => set((s) => ({ filters: job ? new Map(s.filters).set(companionId, job) : without(s.filters, companionId) })),
  jumpTo: (sessionId, key) => set({ jump: { sessionId, key, nonce: ++jumps } }),
  jumped: () => set({ jump: null }),
  setRelays: (sessionId, relays) => set((s) => ({ relays: new Map(s.relays).set(sessionId, relays) })),
}));

const NONE: readonly CompanionRelay[] = [];

/** Loads a companion chat's relays while its view is open (`on`), and follows the engine's changes to them. */
export function useCompanionRelays(sessionId: string, on: boolean): readonly CompanionRelay[] {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!client || !on) return;
    void client.call('companions.relays', { sessionId }).then(({ relays }) => useCompanionReplies.getState().setRelays(sessionId, relays), () => {});
    return client.on('companions.relays', (event) => {
      if (event.sessionId === sessionId) useCompanionReplies.getState().setRelays(sessionId, event.relays);
    });
  }, [client, sessionId, on]);
  const relays = useCompanionReplies((s) => s.relays.get(sessionId) ?? NONE);
  return useMemo(() => (on ? relays : NONE), [on, relays]);
}
