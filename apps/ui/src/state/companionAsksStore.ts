import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { CompanionAsk } from '@seshboard/protocol/client';
import { useEngineConnection } from '../engine/useEngine.ts';

// What you asked companions from each session (`@Nova …`, #424) and their answers: the engine keeps them apart from the
// transcript; the session view draws them where you asked. A question shows at once (optimistic), then follows the
// engine's.

interface CompanionAsksState {
  /** By session: its asks, oldest first, as the engine sent them last. */
  bySession: ReadonlyMap<string, readonly CompanionAsk[]>;
  /** By session: asks sent from this window the engine hasn't confirmed yet. */
  pending: ReadonlyMap<string, readonly CompanionAsk[]>;
  set(sessionId: string, asks: readonly CompanionAsk[]): void;
  /** Shows a question right away; `settle` takes it back once the engine has it (or failed to). */
  optimistic(ask: CompanionAsk): void;
  settle(sessionId: string, id: string): void;
}

export const useCompanionAsks = create<CompanionAsksState>()((set) => ({
  bySession: new Map(),
  pending: new Map(),
  set: (sessionId, asks) =>
    set((s) => {
      // A question the engine has now is no longer this window's alone.
      const left = (s.pending.get(sessionId) ?? []).filter((p) => !asks.some((a) => a.companionId === p.companionId && a.text === p.text && a.at >= p.at - 10_000));
      const pending = new Map(s.pending);
      if (left.length) pending.set(sessionId, left);
      else pending.delete(sessionId);
      return { bySession: new Map(s.bySession).set(sessionId, asks), pending };
    }),
  optimistic: (ask) => set((s) => ({ pending: new Map(s.pending).set(ask.fromSessionId, [...(s.pending.get(ask.fromSessionId) ?? []), ask]) })),
  settle: (sessionId, id) =>
    set((s) => {
      const left = (s.pending.get(sessionId) ?? []).filter((a) => a.id !== id);
      const pending = new Map(s.pending);
      if (left.length) pending.set(sessionId, left);
      else pending.delete(sessionId);
      return { pending };
    }),
}));

const NONE: readonly CompanionAsk[] = [];

/** An ask as it shows before the engine answers: working, with nothing back yet. */
export function optimisticAsk(fields: { id: string; companionId: string; companionName: string; fromSessionId: string; text: string; attachments: number; at: number; computer?: { id: string; name: string } | null }): CompanionAsk {
  return { ...fields, state: 'working', answer: null, error: null, doneAt: null };
}

/** Loads a session's asks while its view is open, and follows changes to every session's. */
export function useSessionCompanionAsks(sessionId: string): readonly CompanionAsk[] {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!client) return;
    void client.call('companions.asks', { sessionId }).then(({ asks }) => useCompanionAsks.getState().set(sessionId, asks), () => {});
  }, [client, sessionId]);
  const known = useCompanionAsks((s) => s.bySession.get(sessionId) ?? NONE);
  const pending = useCompanionAsks((s) => s.pending.get(sessionId) ?? NONE);
  return useMemo(() => (pending.length ? [...known, ...pending] : known), [known, pending]);
}

/** Follows the engine's changes to asks, in every session (once, in the app). */
export function useCompanionAsksSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!client) return;
    return client.on('companions.asks', ({ sessionId, asks }) => useCompanionAsks.getState().set(sessionId, asks));
  }, [client]);
}
