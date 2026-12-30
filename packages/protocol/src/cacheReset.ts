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
}

/** Whether what keeps an archived session from the Trash (a pin, an unsent message, a queued prompt) may be lost: none is deleted by itself until you dismiss the notice. */
export const holdsDeletion = (reset: CacheReset | null): boolean => !!reset?.lost.some((label) => ['pins and session details', 'app settings', 'queued prompts'].includes(label));
