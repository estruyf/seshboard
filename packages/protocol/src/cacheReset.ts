/** The app state that holds the notice about a damaged cache (`CacheReset`), until you dismiss it. */
export const CACHE_RESET_KEY = 'cache.reset';

/** The cache was damaged, so a new one was made with what could still be read of your choices. */
export interface CacheReset {
  /** The damaged file, kept as it was. */
  file: string;
  /** Whether anything came over. */
  kept: boolean;
  /** What didn't (all) come over, in the words the notice uses ("profiles"). */
  lost: string[];
  /** Triggers, schedules and companions were paused: a switch or rule that kept them from starting may be lost. */
  paused: boolean;
}
