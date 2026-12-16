import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openCacheDatabase } from '../db/database.ts';
import { LaterStore } from '../later/laterStore.ts';
import { removeDir } from '../util/removeDir.ts';
import { AutomationSettingsStore } from './automationSettings.ts';
import { DeletedTriggers, eventsForUndo, eventsFromUndo, lookAgainQueued, lookTargets, offUntilProblem, oncePerItem, type QueuedLookDeps } from './engineGlue.ts';
import { TriggerStore } from './triggerStore.ts';

const dirs: string[] = [];
const databases: { close(): void }[] = [];
afterEach(async () => {
  databases.splice(0).forEach((db) => db.close());
  await Promise.all(dirs.splice(0).map((d) => removeDir(d)));
});

/** A real cache with the queue, triggers and switches, on a clock the test moves. */
function stores() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-glue-')));
  dirs.push(dir);
  const { db } = openCacheDatabase(join(dir, 'cache.sqlite'));
  databases.push(db);
  const clock = { now: 1_000_000 };
  return { dir, clock, later: new LaterStore(db), triggers: new TriggerStore(db, () => clock.now), automation: new AutomationSettingsStore(db, () => clock.now) };
}

const pullRequest = { number: 7, branch: 'feat/x', repo: 'o/r', headSha: 'abc' } as never;

describe('looking again before a queued item starts', () => {
  const deps = (s: ReturnType<typeof stores>, look: QueuedLookDeps['look']) => {
    const told = { n: 0 };
    return { told, deps: { look, get: (id: string) => s.later.get(id), remove: (id: string) => s.later.remove(id), changed: () => void told.n++ } };
  };

  it("doesn't start an item removed while gh was asked", async () => {
    const s = stores();
    const item = s.later.add({ cwd: s.dir, prompt: 'Work on #1' });
    const { deps: d } = deps(s, async (id) => {
      s.later.remove(id);
      return { prompt: 'Work on #1, renamed', queuedPrompt: 'Work on #1', pullRequest: null };
    });
    await expect(lookAgainQueued(item, d)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('takes one that no longer fits off the queue, and says why', async () => {
    const s = stores();
    const item = s.later.add({ cwd: s.dir, prompt: 'Work on #1' });
    const { deps: d, told } = deps(s, async () => ({ skip: 'closed while waiting' }));
    await expect(lookAgainQueued(item, d)).rejects.toMatchObject({ code: 'INVALID', message: 'Not started: it closed while waiting' });
    expect(s.later.get(item.id)).toBeNull();
    expect(told.n).toBe(1);
  });

  it('starts one that fits with the new prompt, unless you edited it after it was queued', async () => {
    const s = stores();
    const item = s.later.add({ cwd: s.dir, prompt: 'Work on #1' });
    const looked = { prompt: 'Work on #1, renamed', queuedPrompt: 'Work on #1', pullRequest };
    const { deps: d } = deps(s, async () => looked);
    expect(await lookAgainQueued(item, d)).toMatchObject({ id: item.id, prompt: 'Work on #1, renamed', pullRequest: { number: 7, fork: false } });
    s.later.update(item.id, { draft: { cwd: s.dir, prompt: 'Work on #1, and mind the tests' } });
    expect(await lookAgainQueued(item, d)).toMatchObject({ prompt: 'Work on #1, and mind the tests', pullRequest: { number: 7 } });
    // Queued before the prompt was kept: the look's prompt, as before.
    const { deps: unknown } = deps(s, async () => ({ ...looked, queuedPrompt: null }));
    expect((await lookAgainQueued(item, unknown)).prompt).toBe('Work on #1, renamed');
    // Not a trigger's item, or gh couldn't answer: as it is.
    const { deps: none } = deps(s, async () => null);
    expect((await lookAgainQueued(item, none)).prompt).toBe('Work on #1, and mind the tests');
  });
});

describe('one start per queued item', () => {
  it('refuses a second start of an item while the first one is still under way, and allows it after', async () => {
    const s = stores();
    const item = s.later.add({ cwd: s.dir, prompt: 'Work on #1' });
    const gates: Array<() => void> = [];
    let starts = 0;
    const start = oncePerItem(async () => {
      starts++;
      await new Promise<void>((done) => gates.push(done));
      return `session-${starts}`;
    });
    const first = start(item);
    await expect(start(item)).rejects.toMatchObject({ code: 'INVALID', message: 'It is starting already' });
    gates.shift()!();
    expect(await first).toBe('session-1');
    const again = start(item);
    gates.shift()!();
    expect(await again).toBe('session-2');
    expect(starts).toBe(2);
  });
});

describe('what the turn-on dialog looks at', () => {
  it('all triggers leaves out paused ones and those whose project is off; a project its unpaused; a trigger itself', () => {
    const s = stores();
    const other = resolve(s.dir, '..');
    const base = { prompt: 'Fix', source: { kind: 'ci' as const }, paused: false };
    const a = s.triggers.save({ ...base, projectRoot: s.dir, name: 'A' });
    const paused = s.triggers.save({ ...base, projectRoot: s.dir, name: 'Paused' });
    s.triggers.setPaused(paused.id, true);
    const b = s.triggers.save({ ...base, projectRoot: other, name: 'B' });
    s.automation.setProjectSwitch(other, false);
    s.automation.setGlobalSwitch(false);
    const all = lookTargets({ kind: 'all' }, s)!;
    expect(all.list.map((t) => t.name)).toEqual(['A']);
    expect(all.offSince).toBe(1_000_000);
    expect(lookTargets({ kind: 'project', root: other }, s)!.list.map((t) => t.id)).toEqual([b.id]);
    expect(lookTargets({ kind: 'project', root: s.dir }, s)!.list.map((t) => t.id)).toEqual([a.id]);
    s.clock.now += 60_000;
    s.triggers.save({ ...s.triggers.get(paused.id)!, name: 'Paused, renamed' });
    // Since it was paused, not since its last change.
    expect(lookTargets({ kind: 'trigger', id: paused.id }, s)).toMatchObject({ list: [{ id: paused.id }], offSince: 1_000_000 });
    expect(lookTargets({ kind: 'trigger', id: a.id }, s)!.offSince).toBeNull();
    expect(lookTargets({ kind: 'trigger', id: 'gone' }, s)).toBeNull();
  });

  it('refuses a time off that has already come', () => {
    expect(offUntilProblem(false, 1_000, 1_000)).toBe('Pick a time still to come');
    expect(offUntilProblem(false, 999, 1_000)).toBe('Pick a time still to come');
    expect(offUntilProblem(false, 1_001, 1_000)).toBeNull();
    expect(offUntilProblem(false, null, 1_000)).toBeNull();
    expect(offUntilProblem(false, undefined, 1_000)).toBeNull();
    expect(offUntilProblem(true, 999, 1_000)).toBeNull();
  });
});

describe('Undo of a delete', () => {
  it('puts the events back with when their items were opened, so they keep their place in the line', () => {
    const s = stores();
    const t = s.triggers.save({ projectRoot: s.dir, name: 'Issues', prompt: 'Fix', source: { kind: 'issues', label: 'x' }, paused: false });
    s.triggers.addEvent(t.id, { key: '#7', kind: 'issue', title: 'Seven', url: '', fields: { number: '7' }, at: 42_000, context: null }, 'waiting');
    const deleted = new DeletedTriggers();
    // As triggers.delete and triggers.restore do.
    const stored = s.triggers.eventsOf(t.id);
    const { events, queuedPrompts } = eventsForUndo(stored);
    deleted.keep(t.id, stored, s.triggers.history(t.id));
    s.triggers.remove(t.id);
    s.triggers.restore(t, eventsFromUndo(events, queuedPrompts, deleted.take(t.id).itemAts));
    expect(s.triggers.eventsOf(t.id).map((e) => e.itemAt)).toEqual([42_000]);
    // Given once.
    expect(deleted.take(t.id)).toEqual({ versions: [], itemAts: {} });
  });

  it('keeps only the last deletes', () => {
    const deleted = new DeletedTriggers(2);
    const one = (id: string) => [{ event: { id: `e-${id}` }, context: null, itemAt: 1 }] as never;
    for (const id of ['a', 'b', 'c']) deleted.keep(id, one(id), []);
    expect([deleted.take('a'), deleted.take('b'), deleted.take('c')].map((d) => d.itemAts)).toEqual([{}, { 'e-b': 1 }, { 'e-c': 1 }]);
  });

  it('keeps no more prompt text than its limit, dropping the oldest deletes first, the newest always', () => {
    const deleted = new DeletedTriggers(500, 100);
    const versions = (id: string, length: number) => [{ id: `v-${id}`, triggerId: id, at: 1, by: 'you', trigger: { prompt: 'x'.repeat(length) } }] as never;
    deleted.keep('a', [], versions('a', 40));
    deleted.keep('b', [], versions('b', 40));
    deleted.keep('c', [], versions('c', 40));
    expect(['a', 'b', 'c'].map((id) => deleted.peek(id).versions.length)).toEqual([0, 1, 1]);
    // Taken, its text no longer counts.
    deleted.take('b');
    deleted.keep('d', [], versions('d', 50));
    expect(['c', 'd'].map((id) => deleted.peek(id).versions.length)).toEqual([1, 1]);
    deleted.keep('huge', [], versions('huge', 500));
    expect(['c', 'd', 'huge'].map((id) => deleted.peek(id).versions.length)).toEqual([0, 0, 1]);
  });
});
