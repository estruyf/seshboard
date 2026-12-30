import { expect, it } from 'vitest';
import { cacheResetText } from './cacheResetText.ts';

const reset = { file: '/data/cache.sqlite.broken-1', kept: true, lost: [], paused: false };

it('says what came back from a damaged cache, and what didn’t', () => {
  expect(cacheResetText(reset)).toBe('Your projects, profiles, pins and other choices came back.');
  expect(cacheResetText({ ...reset, lost: ['profiles', 'browser tabs, bookmarks and history'] })).toBe('Most of your choices came back, but not all of these: profiles, browser tabs, bookmarks and history.');
  expect(cacheResetText({ ...reset, lost: ['triggers'], paused: true })).toMatch(/not all of these: triggers\. Triggers, schedules and companions are paused\./);
  // Nothing came back, so nothing is there to resume.
  expect(cacheResetText({ ...reset, kept: false, lost: ['projects'], paused: true })).not.toMatch(/paused/);
});
