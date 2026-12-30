/** The app state that holds the notice about a damaged cache (`CacheReset`), until you dismiss it. */
export const CACHE_RESET_KEY = 'cache.reset';

/** The cache was damaged, so a new one was made with what could still be read of your choices. */
export interface CacheReset {
  /** The damaged file, which is kept. */
  file: string;
  /** Whether anything came over. */
  kept: boolean;
  /** What didn't (all) come over, in the words the notice uses ("profiles"). */
  lost: string[];
  /** What was turned off or paused, in the notice's words: a switch, limit or rule that held it back may be lost. */
  off: string[];
  /** Nothing was made yet. `restart`: the damage showed while Seshboard runs, so the next start does it. `temporary`: it couldn't be done now, and this run works on an empty cache that isn't kept. */
  state?: 'restart' | 'temporary';
}

/** Losing some of these changes nothing about what may run or be removed. */
const HARMLESS_LOSS = ['saved prompts', 'browser tabs, bookmarks and history', 'activity history'];
export const changesWhatRuns = (lost: readonly string[]): boolean => lost.some((label) => !HARMLESS_LOSS.includes(label));

/** Whether what keeps a session or a worktree (a pin, an unsent message, a project's own setting) may be lost: nothing is removed by itself until you dismiss the notice. */
export const holdsDeletion = (reset: CacheReset | null): boolean => !!reset && (!!reset.state || changesWhatRuns(reset.lost));
