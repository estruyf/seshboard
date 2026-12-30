import type { CacheReset } from '@seshboard/protocol/client';

/** What the notice about a damaged cache says came back, and what didn't. */
export function cacheResetText({ kept, lost, paused }: CacheReset): string {
  if (!kept && lost.length) return 'Your projects, profiles, pins and other choices could not be read, so you start without them. Your sessions are all still there.';
  const back = lost.length ? `Most of your choices came back, but not all of these: ${lost.join(', ')}.` : 'Your projects, profiles, pins and other choices came back.';
  return paused ? `${back} Triggers, schedules and companions are paused. Check them, then resume them.` : back;
}
