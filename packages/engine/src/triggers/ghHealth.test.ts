import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runGh } from '../git/pullRequest.ts';
import { removeDir } from '../util/removeDir.ts';
import type { GhRun } from './sources/gh.ts';
import { GH_HEALTH_FRESH_MS, GH_HEALTH_KEEP_MS, GhHealthReader, readGhHealth, tightestLimit } from './ghHealth.ts';

const FAKE_GH = resolve(import.meta.dirname, '../../../../tests/fixtures/fake-gh-triggers.cjs');

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => removeDir(d)));
});

function repo(state: Record<string, unknown>): { root: string; gh: GhRun; calls(): number } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-gh-health-')));
  dirs.push(root);
  const file = join(root, 'gh.json');
  writeFileSync(file, JSON.stringify(state));
  writeFileSync(`${file}.calls`, '');
  return {
    root,
    gh: (args, cwd, timeout) => runGh({ file: process.execPath, args: [FAKE_GH] }, args, { cwd, env: { FAKE_GH_TRIGGERS: file }, timeout }),
    calls: () => readFileSync(`${file}.calls`, 'utf8').split('\n').filter(Boolean).length,
  };
}

describe('gh health', () => {
  it('reads who gh is and what is left of the limit', async () => {
    const { root, gh } = repo({ login: 'mara-k', rate: { remaining: 120, limit: 5000, reset: 1_900_000_000 } });
    expect(await readGhHealth(gh, root, 7)).toEqual({ state: 'ok', login: 'mara-k', rateLimit: { limit: 5000, remaining: 120, resetsAt: 1_900_000_000_000 }, message: null, at: 7 });
  });

  it('says signed out, offline and rate limited apart', async () => {
    const out = repo({ fail: 'signed-out' });
    expect(await readGhHealth(out.gh, out.root, 1)).toMatchObject({ state: 'signed-out', login: null, rateLimit: null });
    // Real gh offline output ("error connecting to api.github.com") is offline, not a failure about anything.
    const off = repo({ fail: 'offline' });
    expect(await readGhHealth(off.gh, off.root, 1)).toMatchObject({ state: 'offline' });
    // The limit is hit on the first call: gh still counts as signed in, and the limit call says what is left.
    const limited = repo({ fail: 'rate-limit' });
    expect(await readGhHealth(limited.gh, limited.root, 1)).toMatchObject({ state: 'ok', login: null, rateLimit: null });
  });

  it('takes the tighter of core and GraphQL', () => {
    const body = JSON.stringify({ resources: { core: { limit: 5000, remaining: 4000, reset: 10 }, graphql: { limit: 5000, remaining: 50, reset: 20 }, search: { limit: 30, remaining: 0, reset: 1 } } });
    expect(tightestLimit(body)).toEqual({ limit: 5000, remaining: 50, resetsAt: 20_000 });
    expect(tightestLimit('nope')).toBeNull();
  });

  it('asks gh once for several askers and keeps the answer for a few minutes', async () => {
    const { root, gh, calls } = repo({ login: 'mara-k' });
    let now = 1_000_000;
    const reader = new GhHealthReader({ gh, cwd: root, now: () => now });
    await Promise.all([reader.read(), reader.read(), reader.read(true)]);
    expect(calls()).toBe(2); // user + rate_limit, once
    now += GH_HEALTH_KEEP_MS - 1;
    await reader.read();
    expect(calls()).toBe(2);
    now += 2;
    await reader.read();
    expect(calls()).toBe(4);
    // Check again waits 15 seconds, not three minutes.
    now += GH_HEALTH_FRESH_MS - 1;
    await reader.read(true);
    expect(calls()).toBe(4);
    now += 2;
    await reader.read(true);
    expect(calls()).toBe(6);
  });
});
