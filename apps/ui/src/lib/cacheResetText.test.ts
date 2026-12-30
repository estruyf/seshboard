import { expect, it } from 'vitest';
import { cacheResetText } from './cacheResetText.ts';

const reset = { file: '/data/cache.sqlite.broken-1', kept: true, lost: [] as string[], off: [] as string[] };

it('says what came back from a damaged cache, and what didn’t', () => {
  expect(cacheResetText(reset, true)).toBe('Your projects, profiles, pins and other choices came back.');
  expect(cacheResetText({ ...reset, lost: ['profiles', 'browser tabs, bookmarks and history'] }, true)).toBe('Most of your choices came back, but not all of these: profiles, browser tabs, bookmarks and history.');
  expect(cacheResetText({ ...reset, lost: ['triggers'], off: ['triggers', 'companions'] }, true)).toMatch(/not all of these: triggers\. To be safe, these are off or paused: triggers, companions\./);
  expect(cacheResetText({ ...reset, lost: ['app settings'] }, false)).toMatch(/ask once more whether you trust them\.$/);
  // Nothing came back, so no project is there to ask about.
  expect(cacheResetText({ ...reset, kept: false, lost: ['app settings'] }, false)).toMatch(/all still there\.$/);
  // A lost pin no longer keeps a session from the Trash.
  expect(cacheResetText({ ...reset, lost: ['pins and session details'] }, true)).toMatch(/until you dismiss this\.$/);
  expect(cacheResetText({ ...reset, lost: ['profiles'] }, true)).not.toMatch(/Trash/);
});
