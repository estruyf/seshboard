import { holdsDeletion, type CacheReset } from '@seshboard/protocol/client';

/** What the notice about a damaged cache says came back, what didn't, and what is off because of it. `deletes`: archived sessions go to the Trash by themselves. */
export function cacheResetText(reset: CacheReset, deletes: boolean): string {
  const { kept, lost, off } = reset;
  const text = [
    !lost.length
      ? 'Your projects, profiles, pins and other choices came back.'
      : kept
        ? `Most of your choices came back, but not all of these: ${lost.join(', ')}.`
        : 'Your projects, profiles, pins and other choices could not be read, so you start without them. Your sessions are all still there.',
  ];
  if (off.length) text.push(`To be safe, these are off or paused: ${off.join(', ')}. Check their settings, then turn them on again.`);
  if (kept && lost.includes('app settings')) text.push('Projects with their own hooks, MCP servers or settings ask once more whether you trust them.');
  if (deletes && holdsDeletion(reset)) text.push('No archived sessions go to the Trash by themselves until you dismiss this.');
  return text.join(' ');
}
