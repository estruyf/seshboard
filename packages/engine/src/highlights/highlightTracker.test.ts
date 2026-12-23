import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_HIGHLIGHT_SETTINGS, sanitizeHighlightSettings, type HighlightSettings } from '@seshboard/protocol';
import { openCacheDatabase, type CacheDatabase } from '../db/database.ts';
import { HighlightTracker } from './highlightTracker.ts';

const dirs: string[] = [];
const caches: CacheDatabase[] = [];
afterEach(() => {
  for (const cache of caches.splice(0)) cache.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ON = sanitizeHighlightSettings({
  enabled: true,
  own: [
    { token: 'BLOCKED', name: 'Blocked', icon: 'lock', colour: 'caution', when: 'I need something.', actions: ['needsYou', 'notify'] },
    { token: 'RISK', name: 'Risk', icon: 'triangle', colour: 'warn', when: 'A risk.', actions: ['collect'] },
  ],
});

function setup(settings: HighlightSettings = ON, on = true) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-highlights-')));
  dirs.push(dir);
  const path = join(dir, 'cache.sqlite');
  const cache = openCacheDatabase(path);
  caches.push(cache);
  const notices: Array<{ sessionId: string; title: string; body: string }> = [];
  const changed: string[] = [];
  let collected = 0;
  const make = (db = cache.db) =>
    new HighlightTracker({ db, settings: () => settings, isOn: () => on, notify: (n) => notices.push(n), changed: (id) => changed.push(id), collectedChanged: () => collected++, now: () => 1_000 });
  return { tracker: make(), make, notices, changed, collected: () => collected, path };
}

const DECISION = '> [!DECISION]\n> Which one?\n> 1. Keep it\n> 2. Remove it';
const DELETED = '> [!DELETED]\n> `src/a.ts` (96 lines). Restore with `git checkout HEAD~1 -- src/a.ts`.';

describe('HighlightTracker', () => {
  it('shows Decide and Needs you while the last reply ends with a Decision, until a new turn', () => {
    const { tracker, changed } = setup();
    tracker.turnEnded('s1', { replyId: 'r1', texts: [`Done.\n\n${DECISION}`], cwd: null });
    expect(tracker.of('s1')).toEqual({ decide: true, deleted: 0, needs: 'Decision' });
    expect(changed).toEqual(['s1']);
    tracker.turnStarted('s1');
    expect(tracker.of('s1')).toBeNull();
  });

  it('counts Deleted blocks across the turn and across turns, once per turn', () => {
    const { tracker } = setup();
    tracker.turnEnded('s1', { replyId: 'r1', texts: [DELETED, `Also:\n\n${DELETED}`], cwd: '/p' });
    tracker.turnEnded('s1', { replyId: 'r1', texts: [DELETED, DELETED], cwd: '/p' });
    tracker.turnEnded('s1', { replyId: 'r2', texts: ['Fine.', DELETED], cwd: '/p' });
    expect(tracker.of('s1')).toEqual({ decide: false, deleted: 3, needs: null });
  });

  it('collects Deleted (its default) and your own blocks that collect, and takes one off', () => {
    const { tracker, collected } = setup();
    tracker.turnEnded('s1', { replyId: 'r1', texts: [`${DELETED}\n\n> [!RISK]\n> The cache may be cold.`], cwd: '/p' });
    const list = tracker.collected(0);
    expect(list.map((c) => c.token)).toEqual(['DELETED', 'RISK']);
    expect(list[0]).toMatchObject({ sessionId: 's1', cwd: '/p', at: 1_000 });
    expect(collected()).toBe(1);
    tracker.forget(list[0]!.id);
    expect(tracker.collected(0).map((c) => c.token)).toEqual(['RISK']);
  });

  it('marks Needs you and notifies for your own block in the last reply', () => {
    const { tracker, notices } = setup();
    tracker.turnEnded('s1', { replyId: 'r1', texts: ['> [!BLOCKED]\n> I need read access to the config repo.\n> Thanks.'], cwd: null });
    expect(tracker.of('s1')).toEqual({ decide: false, deleted: 0, needs: 'Blocked' });
    expect(notices).toEqual([{ sessionId: 's1', title: 'Blocked', body: 'I need read access to the config repo.' }]);
  });

  it('does nothing for a block nobody knows, or a block in code', () => {
    const { tracker, notices } = setup();
    tracker.turnEnded('s1', { replyId: 'r1', texts: ['> [!WHATEVER]\n> hm\n\n```\n> [!BLOCKED]\n> x\n```'], cwd: null });
    expect(tracker.of('s1')).toBeNull();
    expect(notices).toEqual([]);
  });

  it('reads nothing while the profile has highlights off, and closes what was open', () => {
    const { tracker, notices } = setup(DEFAULT_HIGHLIGHT_SETTINGS, false);
    tracker.turnEnded('s1', { replyId: 'r1', texts: [DECISION, '> [!BLOCKED]\n> x'], cwd: null });
    expect(tracker.of('s1')).toBeNull();
    expect(notices).toEqual([]);
  });

  it('keeps its state in the database', () => {
    const { tracker, make } = setup();
    tracker.turnEnded('s1', { replyId: 'r1', texts: [DECISION, DELETED], cwd: null });
    expect(make().of('s1')).toEqual({ decide: false, deleted: 1, needs: null });
    tracker.turnEnded('s2', { replyId: 'r1', texts: [DECISION], cwd: null });
    expect(make().of('s2')).toEqual({ decide: true, deleted: 0, needs: 'Decision' });
  });
});
