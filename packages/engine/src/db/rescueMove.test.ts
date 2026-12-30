import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openCacheDatabase } from './database.ts';

/** How many more times moving the new cache into place fails, as it does while a virus scanner on Windows has it open. */
const held = vi.hoisted(() => ({ times: 0 }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const renameSync: typeof fs.renameSync = (from, to) => {
    if (String(from).endsWith('.new') && held.times-- > 0) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    fs.renameSync(from, to);
  };
  return { ...fs, renameSync };
});

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'seshboard-rescue-move-'));
  path = join(dir, 'cache.sqlite');
  writeFileSync(path, 'no database'.repeat(500));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('waits until the new cache can be moved into place', () => {
  held.times = 2;
  const cache = openCacheDatabase(path);
  expect([cache.path, cache.recovered, existsSync(`${path}.new`)]).toEqual([path, true, false]);
  cache.close();
});

it('never leaves half a cache in its place: when it can’t be moved at all, the next start rescues from the same file', () => {
  held.times = Infinity;
  const without = openCacheDatabase(path);
  expect([without.path === path, existsSync(path)]).toEqual([false, false]);
  without.close();
  held.times = 0;
  const cache = openCacheDatabase(path);
  expect([cache.path, cache.recovered]).toEqual([path, true]);
  cache.close();
  expect(readdirSync(dir).filter((name) => name.includes('.broken-'))).toHaveLength(1);
});
