import { holdsDeletion, type CacheReset } from '@seshboard/protocol/client';

/** Where you turn each thing the engine turned off back on. */
const PLACES: Record<string, string> = {
  sync: 'sync (Settings › Sync and backup)',
  triggers: 'triggers (Settings › Triggers)',
  schedules: 'schedules (Upcoming)',
  companions: 'companions (Settings › Companions)',
  'agents across computers': 'agents across computers (Settings › Remote)',
};

/** What the notice about a damaged cache says: what came back, what didn't, and what is off because of it. */
export function cacheResetText(reset: CacheReset): { title: string; text: string } {
  const { kept, lost, off, state } = reset;
  if (state === 'restart') {
    return { title: "Seshboard's database is damaged", text: 'Quit Seshboard and open it again. It then makes a new one with every choice it can still read. Until then, no sessions or worktrees are removed by themselves.' };
  }
  if (state === 'temporary') {
    return {
      title: "Seshboard can't copy your choices from its damaged database right now",
      text: 'You see it without your projects, profiles, pins and other choices, and what you change now is not kept. Quit Seshboard and open it again to try once more. Until then, no sessions or worktrees are removed by themselves.',
    };
  }
  const text = [
    !lost.length
      ? 'Your projects, profiles, pins and other choices came back.'
      : kept
        ? `Most of your choices came back, but not all of these: ${lost.join(', ')}.`
        : 'Your projects, profiles, pins and other choices could not be read, so you start without them. Your sessions are all still there.',
  ];
  if (off.length) text.push(`To be safe, these are off or paused until you turn them on again: ${off.map((what) => PLACES[what] ?? what).join(', ')}.`);
  if (off.includes('sync')) text.push('When you set up sync again, every project syncs: keep the ones that should not on this device again.');
  if (lost.includes('app settings')) text.push('Folders with their own hooks, MCP servers or settings ask once whether you trust them.');
  if (holdsDeletion(reset)) text.push('No sessions or worktrees are removed by themselves until you dismiss this.');
  return { title: "Seshboard's database was damaged, so it made a new one", text: text.join(' ') };
}
