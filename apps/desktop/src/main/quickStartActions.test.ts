import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bump, decayed, HALF_LIFE_MS, parseEntries, QuickStartActions } from './quickStartActions.ts';

const now = Date.UTC(2026, 11, 6, 12);

describe('frecency', () => {
  it('halves a score every half-life', () => {
    expect(decayed({ score: 4, at: now }, now)).toBe(4);
    expect(decayed({ score: 4, at: now }, now + HALF_LIFE_MS)).toBeCloseTo(2);
    expect(decayed({ score: 4, at: now }, now + 2 * HALF_LIFE_MS)).toBeCloseTo(1);
  });

  it('adds one use to what is left', () => {
    expect(bump(undefined, now)).toEqual({ score: 1, at: now });
    expect(bump({ score: 2, at: now - HALF_LIFE_MS }, now)).toEqual({ score: 2, at: now });
  });

  it('puts a daily habit above a burst from weeks ago', () => {
    let daily = bump(undefined, now - 6 * 86_400_000);
    for (let day = 5; day >= 0; day--) daily = bump(daily, now - day * 86_400_000);
    let old = bump(undefined, now - 30 * 86_400_000);
    for (let i = 0; i < 20; i++) old = bump(old, now - 30 * 86_400_000);
    expect(decayed(daily, now)).toBeGreaterThan(decayed(old, now));
  });

  it('keeps only valid entries from the file', () => {
    expect(parseEntries({ actions: { screenshot: { score: 2, at: now }, 'Bad id': { score: 1, at: now }, review: { score: 'x', at: now }, working: { score: -1, at: now } } })).toEqual({ screenshot: { score: 2, at: now } });
    expect(parseEntries(null)).toEqual({});
  });
});

describe('QuickStartActions', () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  it('writes each use and reads it back', () => {
    const dir = mkdtempSync(join(tmpdir(), 'seshboard-qsa-'));
    dirs.push(dir);
    const file = join(dir, 'quick-start-actions.json');
    const actions = new QuickStartActions(file);
    actions.used('screenshot', now);
    actions.used('screenshot', now);
    actions.used('../evil', now);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ actions: { screenshot: { score: 2, at: now } } });
    expect(new QuickStartActions(file).scores(now)).toEqual({ screenshot: 2 });
  });

  it('keeps them in memory without a file', () => {
    const actions = new QuickStartActions(null);
    actions.used('review', now);
    expect(actions.scores(now)).toEqual({ review: 1 });
  });
});
