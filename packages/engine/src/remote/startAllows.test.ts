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
    allows.add('c1', '/work/site', 'site');
    allows.add('c1', '/work/app', 'App');
    allows.add('c2', '/work/app', 'App');
    expect(allows.has('c1', '/work/app')).toBe(true);
    expect(allows.has('c1', '/work/other')).toBe(false);
    expect(allows.list('c1')).toEqual([{ root: '/work/app', name: 'App' }, { root: '/work/site', name: 'site' }]);
    expect(allows.remove('c1', '/work/app')).toBe(true);
    expect(allows.remove('c1', '/work/app')).toBe(false);
    expect(allows.has('c1', '/work/app')).toBe(false);
    // Forgetting a computer clears only its own.
    allows.forget('c1');
    expect(allows.list('c1')).toEqual([]);
    expect(allows.list('c2')).toEqual([{ root: '/work/app', name: 'App' }]);
  });
});
