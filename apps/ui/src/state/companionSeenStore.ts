import { useEffect } from 'react';
import { create } from 'zustand';
import { engineConnection } from '../engine/connection.ts';
import { useEngineConnection } from '../engine/useEngine.ts';
import { usePreferences } from './preferencesStore.ts';
import { applySeen, baselineSeen, markSeen, type SeenMap } from './companionSeen.ts';
import { doneKey } from './jobReview.ts';

/*
 * What you have seen of each companion's jobs (#424, board 14): the engine keeps it, so every window and the phone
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

/** Marks `jobs` seen up to their newest item; nothing goes to the engine when nothing changes. */
export function markJobsSeen(companionId: string, jobs: readonly string[], lastAt: ReadonlyMap<string, number | null>): void {
  if (!jobs.length || !loaded(companionId)) return;
  const seen = useSeenStore.getState().seen[companionId] ?? NONE;
  write(companionId, seen, applySeen(seen, jobs, lastAt));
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

/** The first look at a companion's overview: what is there is seen, so an old chat doesn't open with every job new. */
export function baselineCompanionSeen(companionId: string, lastAt: ReadonlyMap<string, number | null>): void {
  if (!loaded(companionId)) return;
  const seen = useSeenStore.getState().seen[companionId] ?? NONE;
  if (Object.keys(seen).length > 0) return;
  // `*` marks the first look as done, so a companion with no jobs yet is not baselined again later.
  write(companionId, seen, { ...baselineSeen(lastAt), '*': 0 });
}

/** "Also post in the overview" under a job's thread, remembered per companion. */
export const useAlsoPost = (companionId: string | null): boolean => usePreferences((s) => (companionId ? s.prefs.companionThreadAlsoPost.includes(companionId) : false));

export function setAlsoPost(companionId: string, on: boolean): void {
  const list = usePreferences.getState().prefs.companionThreadAlsoPost;
  const next = on ? [...new Set([...list, companionId])] : list.filter((c) => c !== companionId);
  usePreferences.getState().update({ companionThreadAlsoPost: next });
}
