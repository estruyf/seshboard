/*
 * What you have seen of a companion's chat (#424, board 22): by part of it, the time of the newest item you saw there:
 * `general` for the chat itself, `thread:<root>` for a thread, `thread:*` for every thread up to a time. The engine
 * keeps it (`companion_seen`), so it is the same after a restart, in every window and on the phone. Pure, so tests
 * import it; `companionSeenStore.ts` applies it. Two kinds of keys are about a session: `read:<job>` is when you last
 * read it, and `done:<job>` when you closed it with Done (`jobReview.ts`).
 */

export type SeenMap = Readonly<Record<string, number>>;

/** How long you must look at its end, in the focused window, before what is there counts as seen. */
export const SEEN_DWELL_MS = 2_000;

/** The map with `key` seen up to `at` (never back in time). Unchanged when it was seen up to then already. */
export function markSeen(seen: SeenMap, key: string, at: number): SeenMap {
  if ((seen[key] ?? 0) >= at) return seen;
  return { ...seen, [key]: at };
}
