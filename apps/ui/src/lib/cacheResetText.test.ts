import { expect, it } from 'vitest';
import type { CacheReset } from '@seshboard/protocol/client';
import { cacheResetText } from './cacheResetText.ts';

const text = (reset: Partial<CacheReset>) => cacheResetText({ file: '/data/cache.sqlite.broken-1', kept: true, lost: [], off: [], ...reset }).text;

it('says what came back from a damaged cache, what didn’t, and where to turn on what is off', () => {
  expect(text({})).toBe('Your projects, profiles, pins and other choices came back.');
  expect(text({ lost: ['browser tabs, bookmarks and history'] })).toBe('Most of your choices came back, but not all of these: browser tabs, bookmarks and history.');
  expect(text({ lost: ['triggers'], off: ['triggers', 'companions'] })).toMatch(/turn them on again: triggers \(Settings › Triggers\), companions \(Settings › Companions\)\./);
  expect(text({ lost: ['sync'], off: ['sync'] })).toMatch(/every project syncs/);
  expect(text({ lost: ['app settings'] })).toMatch(/ask once whether you trust them\./);
  // A lost pin no longer keeps a session.
  expect(text({ lost: ['pins and session details'] })).toMatch(/until you dismiss this\.$/);
  expect(text({ kept: false, lost: ['projects'] })).toMatch(/could not be read/);
});

it('asks for a restart when nothing was made yet', () => {
  expect(text({ state: 'restart' })).toMatch(/^Quit Seshboard and open it again\./);
  expect(text({ state: 'temporary', kept: false, lost: ['projects'] })).toMatch(/what you change now is not kept/);
});
