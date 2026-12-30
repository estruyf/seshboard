import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openCacheDatabase } from '../db/database.ts';
import { LocalStartAllows } from './localStartAllows.ts';

it('keeps Always allow per project and profile over a restart, takes one back, and clears a removed project', () => {
  const dir = mkdtempSync(join(tmpdir(), 'seshboard-local-allows-'));
  const file = join(dir, 'cache.sqlite');
  const before = openCacheDatabase(file);
  const first = new LocalStartAllows(before.db, () => 5);
  first.add('/work/app', 'default');
  first.add('/work/app', 'default');
  first.add('/work/app', 'copilot-1');
  first.add('/work/site', 'default');
  before.close();

  const cache = openCacheDatabase(file);
  try {
    const allows = new LocalStartAllows(cache.db);
    expect(allows.list('/work/app')).toEqual(['copilot-1', 'default']);
    expect(allows.has('/work/app', 'default')).toBe(true);
    // Only that very folder and profile.
    expect(allows.has('/work/app/sub', 'default')).toBe(false);
    expect(allows.has('/work/site', 'copilot-1')).toBe(false);
    allows.remove('/work/app', 'default');
    expect(allows.list('/work/app')).toEqual(['copilot-1']);
    expect(allows.has('/work/site', 'default')).toBe(true);
    allows.forgetProject('/work/app');
    expect(allows.list('/work/app')).toEqual([]);
    expect(allows.list('/work/site')).toEqual(['default']);
  } finally {
    cache.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
