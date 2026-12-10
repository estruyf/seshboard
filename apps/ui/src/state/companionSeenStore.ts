import { usePreferences } from './preferencesStore.ts';
import { applySeen, baselineSeen, type SeenMap } from './companionSeen.ts';

/*
 * What you have seen of each companion's jobs (`companionSeen` in the preferences, #424 board 14): read and marked
 * here. The rules are in `companionSeen.ts`.
 */

const NONE: SeenMap = Object.freeze({});

/** A companion's seen map, or the empty one. */
export const useCompanionSeen = (companionId: string | null): SeenMap => usePreferences((s) => (companionId ? (s.prefs.companionSeen[companionId] ?? NONE) : NONE));

/** Whether this companion has a seen map at all (none: it was never looked at with the overview). */
export const hasSeenMap = (companionId: string): boolean => companionId in usePreferences.getState().prefs.companionSeen;

function write(companionId: string, next: SeenMap): void {
  const all = usePreferences.getState().prefs.companionSeen;
  if (all[companionId] === next) return;
  usePreferences.getState().update({ companionSeen: { ...all, [companionId]: { ...next } } });
}

/** Marks `jobs` seen up to their newest item; nothing is written when nothing changes. */
export function markJobsSeen(companionId: string, jobs: readonly string[], lastAt: ReadonlyMap<string, number | null>): void {
  if (!jobs.length) return;
  const seen = usePreferences.getState().prefs.companionSeen[companionId] ?? NONE;
  const next = applySeen(seen, jobs, lastAt);
  if (next !== seen) write(companionId, next);
}

/** The first look at a companion's overview: what is there is seen, so an old chat doesn't open with every job new. */
export function baselineCompanionSeen(companionId: string, lastAt: ReadonlyMap<string, number | null>): void {
  if (hasSeenMap(companionId)) return;
  write(companionId, baselineSeen(lastAt));
}

/** "Also post in the overview" under a job's thread, remembered per companion. */
export const useAlsoPost = (companionId: string | null): boolean => usePreferences((s) => (companionId ? s.prefs.companionThreadAlsoPost.includes(companionId) : false));

export function setAlsoPost(companionId: string, on: boolean): void {
  const list = usePreferences.getState().prefs.companionThreadAlsoPost;
  const next = on ? [...new Set([...list, companionId])] : list.filter((c) => c !== companionId);
  usePreferences.getState().update({ companionThreadAlsoPost: next });
}
