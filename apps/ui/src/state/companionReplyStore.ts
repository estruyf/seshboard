import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { CompanionRelay, ReplyTarget } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';

// Replies in a companion's chat (#424, board 10): the message ⌥↑ and ⌥↓ highlight, a quote's jump, and the rows of
// replies sent straight to a session (the engine keeps those). In Simple chat, also the message you reply to.

interface CompanionReplyState {
  /** By chat: the message the keys highlight. */
  highlights: ReadonlyMap<string, string>;
  /** A quote was clicked: scroll that chat to the item and flash it. `thread`: its thread opens too, which can take the chat's place until you go back. */
  jump: { sessionId: string; key: string; nonce: number; thread: boolean } | null;
  /** By chat: its replies sent straight to a session, oldest first. */
  relays: ReadonlyMap<string, readonly CompanionRelay[]>;
  /** By chat: the message you reply to, over its box until you send or cancel it. */
  replyTo: ReadonlyMap<string, ReplyTarget>;
  setHighlight(sessionId: string, key: string | null): void;
  jumpTo(sessionId: string, key: string, thread?: boolean): void;
  jumped(): void;
  setRelays(sessionId: string, relays: readonly CompanionRelay[]): void;
  setReplyTo(sessionId: string, to: ReplyTarget | null): void;
}

const without = <V>(map: ReadonlyMap<string, V>, key: string): Map<string, V> => {
  const next = new Map(map);
  next.delete(key);
  return next;
};

let jumps = 0;

export const useCompanionReplies = create<CompanionReplyState>()((set) => ({
  highlights: new Map(),
  jump: null,
  relays: new Map(),
  replyTo: new Map(),
  setHighlight: (sessionId, key) => set((s) => ({ highlights: key ? new Map(s.highlights).set(sessionId, key) : without(s.highlights, sessionId) })),
  jumpTo: (sessionId, key, thread = false) => set({ jump: { sessionId, key, nonce: ++jumps, thread } }),
  jumped: () => set({ jump: null }),
  setRelays: (sessionId, relays) => set((s) => ({ relays: new Map(s.relays).set(sessionId, relays) })),
  setReplyTo: (sessionId, to) => set((s) => ({ replyTo: to ? new Map(s.replyTo).set(sessionId, to) : without(s.replyTo, sessionId) })),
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
