import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openCacheDatabase } from '../db/database.ts';
import { StartAllows } from './startAllows.ts';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-start-allows-'));
  const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  cleanups.push(() => {
    cache.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return cache.db;
}

describe('StartAllows', () => {
  it('keeps Always allow per computer and project, lists it by name, and takes it back', () => {
    const allows = new StartAllows(tempDb(), () => 5);
    allows.add('c1', '/work/site', 'p-site', 'site');
    allows.add('c1', '/work/app', 'p-app', 'App');
    allows.add('c2', '/work/app', 'p-app2', 'App');
    expect(allows.has('c1', '/work/app', 'p-app')).toBe(true);
    expect(allows.has('c1', '/work/other', 'p-app')).toBe(false);
    expect(allows.has('c2', '/work/site', 'p-site')).toBe(false);
    expect(allows.list('c1')).toEqual([{ root: '/work/app', name: 'App' }, { root: '/work/site', name: 'site' }]);
    expect(allows.remove('c1', '/work/app')).toBe(true);
    expect(allows.remove('c1', '/work/app')).toBe(false);
    expect(allows.has('c1', '/work/app', 'p-app')).toBe(false);
    // Forgetting a computer clears only its own.
    allows.forget('c1');
    expect(allows.list('c1')).toEqual([]);
    expect(allows.list('c2')).toEqual([{ root: '/work/app', name: 'App' }]);
  });

  it('matches the folder exactly: no other case, no folder inside it, no prefix', () => {
    const allows = new StartAllows(tempDb());
    allows.add('c1', '/work/app', 'p-app', 'App');
    allows.add('c1', '/work/site', 'p-site', 'site');
    expect(allows.has('c1', '/Work/App', 'p-app')).toBe(false);
    expect(allows.has('c1', '/work/app/sub', 'p-app')).toBe(false);
    expect(allows.has('c1', '/work/app-evil', 'p-app')).toBe(false);
    expect(allows.has('c1', '/work', 'p-app')).toBe(false);
    // Taking one back keeps the computer's others.
    allows.remove('c1', '/work/app');
    expect(allows.has('c1', '/work/site', 'p-site')).toBe(true);
  });

  it('holds only for the project there it was given for', () => {
    const allows = new StartAllows(tempDb());
    allows.add('c1', '/work/app', 'p-app', 'App');
    expect(allows.has('c1', '/work/app', 'p-other')).toBe(false);
    // Always allow again on a card for the new match moves it there.
    allows.add('c1', '/work/app', 'p-other', 'App');
    expect(allows.has('c1', '/work/app', 'p-other')).toBe(true);
    expect(allows.has('c1', '/work/app', 'p-app')).toBe(false);
  });

  it('drops a removed project on every computer, and sorts the same names by folder', () => {
    const allows = new StartAllows(tempDb());
    allows.add('c1', '/b/app', 'p1', 'app');
    allows.add('c1', '/a/app', 'p2', 'app');
    allows.add('c2', '/b/app', 'p3', 'app');
    expect(allows.list('c1').map((a) => a.root)).toEqual(['/a/app', '/b/app']);
    expect(allows.forgetRoot('/b/app')).toBe(true);
    expect(allows.forgetRoot('/b/app')).toBe(false);
    expect(allows.list('c1').map((a) => a.root)).toEqual(['/a/app']);
    expect(allows.list('c2')).toEqual([]);
  });
});
