import { useEffect } from 'react';
import { create } from 'zustand';
import { engineConnection } from '../engine/connection.ts';
import { useEngineConnection } from '../engine/useEngine.ts';
import { markSeen, type SeenMap } from './companionSeen.ts';
import { doneKey } from './jobReview.ts';
import { readKey } from '@seshboard/protocol/client';
import { useHeldRead } from './heldRead.ts';
import { useCompanions } from './companionsStore.ts';

/*
 * What you have seen of each companion's chat and its threads (#424, board 22): the engine keeps it, so every window and the phone
 * share it, and tells them when it changes (`companions.seen`). Loaded per companion as its chat shows. The rules are in
 * `companionSeen.ts`.
 */

const NONE: SeenMap = Object.freeze({});

interface SeenState {
  /** By companion id, once loaded. */
  seen: Readonly<Record<string, SeenMap>>;
  set(companionId: string, seen: SeenMap): void;
}

export const useSeenStore = create<SeenState>()((set) => ({
  seen: {},
  set: (companionId, seen) => set((s) => ({ seen: { ...s.seen, [companionId]: seen } })),
}));

const client = () => {
  const state = engineConnection.getSnapshot();
  return state.status === 'connected' ? state.client : null;
};

/** A companion's seen map (empty until it loads), loaded from the engine while something shows it. */
export function useCompanionSeen(companionId: string | null): SeenMap {
  const connection = useEngineConnection();
  const engine = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!engine || !companionId) return;
    void engine.call('companions.seen', { id: companionId }).then(({ seen }) => useSeenStore.getState().set(companionId, seen), () => {});
  }, [engine, companionId]);
  return useSeenStore((s) => (companionId ? (s.seen[companionId] ?? NONE) : NONE));
}

/** Follows what every window and the phone mark seen. Once, in the app. */
export function useCompanionSeenSync(): void {
  const connection = useEngineConnection();
  const engine = connection.status === 'connected' ? connection.client : null;
  useEffect(() => (engine ? engine.on('companions.seen', ({ id, seen }) => useSeenStore.getState().set(id, seen)) : undefined), [engine]);
}

/** Whether a companion's seen map came from the engine (until then nothing is marked or baselined). */
const loaded = (companionId: string): boolean => companionId in useSeenStore.getState().seen;

function write(companionId: string, before: SeenMap, next: SeenMap): void {
  if (next === before) return;
  useSeenStore.getState().set(companionId, next);
  const changed = Object.fromEntries(Object.entries(next).filter(([job, at]) => at !== before[job]));
  void client()?.call('companions.markSeen', { id: companionId, seen: changed }).catch(() => {});
}

/**
 * Done on a job (To review or Follow-up): kept in the seen map as `done:<job>` at `at`, so every window and the phone
 * agree that its pending work was closed on purpose (`followUpOf`).
 */
export function markJobDone(companionId: string, job: string, at: number): void {
  if (!loaded(companionId)) return;
  const seen = useSeenStore.getState().seen[companionId] ?? NONE;
  write(companionId, seen, markSeen(seen, doneKey(job), at));
}

/**
 * You read one of a companion's jobs at `at` (its thread, its session here or on another computer, Done): kept as
 * `read:<job>`, so it counts as touched today and shows in Done today (`jobTouchedAt`). Sent to the engine even before
 * this window loaded the companion's map: the engine keeps the later time.
 */
export function markJobRead(companionId: string, job: string, at: number): void {
  const key = readKey(job);
  if (!loaded(companionId)) {
    void client()?.call('companions.markSeen', { id: companionId, seen: { [key]: at } }).catch(() => {});
    return;
  }
  const seen = useSeenStore.getState().seen[companionId] ?? NONE;
  write(companionId, seen, markSeen(seen, key, at));
}

/**
 * Notes when you read a companion's job, wherever you read it: every view that reads a session while it shows holds it
 * (`holdRead`), so a new hold on a job is its read. Once, in the app.
 */
export function useJobReadWatch(): void {
  useEffect(
    () =>
      useHeldRead.subscribe((state, before) => {
        const fresh = [...state.ids].filter((id) => !before.ids.has(id));
        if (!fresh.length) return;
        const now = Date.now();
        for (const companion of useCompanions.getState().companions)
          for (const job of fresh) if (companion.started.some((s) => s.sessionId === job)) markJobRead(companion.id, job, now);
      }),
    [],
  );
}

/** Marks parts of its chat seen up to a time: the chat itself, or a thread (`threadSeenKey`). */
export function markChatSeen(companionId: string, upTo: Readonly<Record<string, number>>): void {
  if (!loaded(companionId)) return;
  const seen = useSeenStore.getState().seen[companionId] ?? NONE;
  write(companionId, seen, Object.entries(upTo).reduce((map, [key, at]) => markSeen(map, key, at), seen));
}
