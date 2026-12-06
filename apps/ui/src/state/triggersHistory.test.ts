import { describe, expect, it } from 'vitest';
import type { Trigger, TriggerVersion } from '@seshboard/protocol/client';
// The schema itself (with zod, so only a test imports it): the fixtures below are what it makes of a minimal trigger, so a default that changes fails here.
import { Trigger as TriggerSchema } from '@seshboard/protocol';
import { byLabel, changedLabels, clearHistoryQuestion, priorityUndoPlan, changedLine, copiesStayLine, fieldsOfSave, firstToShow, restoreChanges, restoredLine, savedSomething, splitCopies, undoPlan, undoSaveOf, versionRows, versionSummary, whenLine } from './triggersHistory.ts';
import { fieldsOf, type DescribeContext } from './triggersDuplicate.ts';

/** This platform's absolute path: the schema takes only that. */
const ROOT = process.platform === 'win32' ? 'C:\\dev\\seshboard' : '/dev/seshboard';
const MINIMAL = { id: 't1', projectRoot: ROOT, name: 'Issues for you', source: { kind: 'issues', label: 'seshboard', assignee: '@me' }, prompt: 'Work on {{event.title}}', createdAt: 1000, updatedAt: 2000 } as const;

/** A trigger as the engine makes one: the schema's own defaults for everything a save leaves out. */
const trigger = (over: Partial<Trigger> = {}): Trigger => ({ ...TriggerSchema.parse(MINIMAL), ...over });

/** A version as the engine stores it: what you edit, without the switch and the priority. */
const saveOf = (t: Trigger): TriggerVersion['trigger'] => {
  const { paused: _paused, priority: _priority, ...fields } = fieldsOf(t);
  // The type has the schema's defaults filled in; the stored JSON leaves these two out.
  return { id: t.id, projectRoot: t.projectRoot, ...fields } as TriggerVersion['trigger'];
};
const version = (id: string, at: number, t: Trigger, by: TriggerVersion['by'] = 'you'): TriggerVersion => ({ id, triggerId: t.id, at, by, trigger: saveOf(t) });
const ctx: DescribeContext = { profileName: (id) => id ?? 'Default account', pipelineName: () => null, modelName: (m) => m, login: null };

describe('a saved version as fields', () => {
  it('fills in what a save leaves out exactly as the schema does', () => {
    expect(fieldsOfSave({ projectRoot: MINIMAL.projectRoot, name: MINIMAL.name, source: MINIMAL.source, prompt: MINIMAL.prompt })).toEqual(fieldsOf(trigger()));
    expect(fieldsOfSave(saveOf(trigger()))).toEqual(fieldsOf(trigger()));
  });

  it('does the same for every kind of source and for a pipeline start', () => {
    const sources = [{ kind: 'ci' }, { kind: 'issues', label: 'x' }, { kind: 'reviews' }] as const;
    for (const source of sources) {
      const parsed = TriggerSchema.parse({ ...MINIMAL, source });
      expect(fieldsOfSave({ projectRoot: MINIMAL.projectRoot, name: MINIMAL.name, source, prompt: MINIMAL.prompt })).toEqual(fieldsOf(parsed));
    }
    const start = { kind: 'pipeline', pipelineId: 'p1' } as const;
    expect(fieldsOfSave({ projectRoot: MINIMAL.projectRoot, name: MINIMAL.name, source: MINIMAL.source, prompt: MINIMAL.prompt, start })).toEqual(fieldsOf(TriggerSchema.parse({ ...MINIMAL, start })));
  });
});

describe('Undo', () => {
  it('saves the fields it had, with the switch as it is now', () => {
    const before = trigger({ prompt: 'Old', paused: false });
    const save = undoSaveOf(before, { paused: true });
    expect(save).toMatchObject({ id: 't1', projectRoot: ROOT, prompt: 'Old', paused: true });
    expect(save).not.toHaveProperty('copiedFrom');
  });

  it('puts the choice after a pause back, and reads it from a version', () => {
    expect(undoSaveOf(trigger({ afterPause: 'skip' }), { paused: false }).afterPause).toBe('skip');
    expect(fieldsOfSave(saveOf(trigger({ afterPause: 'start' }))).afterPause).toBe('start');
    expect(restoreChanges(trigger({ afterPause: 'skip' }), version('v1', 1, trigger()), ctx).map((c) => c.key)).toEqual(['afterPause']);
  });

  it('puts its own hours back, and reads them from a version', () => {
    const hours = { days: [6, 0], from: '10:00', to: '16:00' };
    expect(undoSaveOf(trigger({ activeHours: hours }), { paused: false }).activeHours).toEqual(hours);
    // Undo to none sends null, so the engine clears them instead of keeping them.
    expect(undoSaveOf(trigger({ activeHours: null }), { paused: false }).activeHours).toBeNull();
    expect(fieldsOfSave(saveOf(trigger({ activeHours: hours }))).activeHours).toEqual(hours);
    expect(restoreChanges(trigger({ activeHours: hours }), version('v1', 1, trigger()), ctx).map((c) => c.key)).toEqual(['activeHours']);
  });

  it('puts the copy link back for a sync', () => {
    const link = { triggerId: 'o1', at: 5, fieldsHash: 'a' };
    expect(undoSaveOf(trigger({ copiedFrom: link }), { paused: false }, { copyLink: true }).copiedFrom).toEqual(link);
    expect(undoSaveOf(trigger({ copiedFrom: null }), { paused: false }, { copyLink: true }).copiedFrom).toBeNull();
  });

  it('counts a save as something only when a field changed', () => {
    expect(savedSomething(trigger(), trigger({ updatedAt: 9000 }))).toBe(false);
    expect(savedSomething(trigger(), trigger({ prompt: 'New' }))).toBe(true);
  });

  const before = trigger({ prompt: 'Old' });
  const saved = trigger({ prompt: 'New' });

  it('saves the old fields over what the save left', () => {
    const plan = undoPlan(before, saved, trigger({ prompt: 'New', updatedAt: 4242 }));
    // Sent with the save: the engine refuses it when the trigger changed after this check.
    expect(plan).toMatchObject({ kind: 'save', staysPaused: false, expectedUpdatedAt: 4242 });
    expect(plan.kind === 'save' && plan.save).toMatchObject({ prompt: 'Old', paused: false });
  });

  it('reads the switch from the trigger as it is when Undo is clicked, so it never resumes one paused since', () => {
    const pausedSince = trigger({ prompt: 'New', paused: true });
    const plan = undoPlan(before, saved, pausedSince);
    expect(plan.kind === 'save' && plan.save.paused).toBe(true);
    expect(plan).toMatchObject({ staysPaused: true });
  });

  it('keeps a copy a sync paused paused, and says so only then', () => {
    const syncedAndPaused = trigger({ prompt: 'New', paused: true });
    expect(undoPlan(trigger({ prompt: 'Old', paused: false }), syncedAndPaused, syncedAndPaused, { copyLink: true })).toMatchObject({ kind: 'save', staysPaused: true });
    expect(undoPlan(trigger({ prompt: 'Old', paused: true }), syncedAndPaused, syncedAndPaused)).toMatchObject({ kind: 'save', staysPaused: false });
  });

  it('does nothing over edits made since, whatever made them', () => {
    expect(undoPlan(before, saved, trigger({ prompt: 'Third' }))).toEqual({ kind: 'changed' });
    expect(undoPlan(before, saved, trigger({ prompt: 'New', priority: 'high' }))).toEqual({ kind: 'changed' });
    // Only its switch changed: that is not an edit.
    expect(undoPlan(before, saved, trigger({ prompt: 'New', paused: true })).kind).toBe('save');
  });

  it('does nothing for a trigger that is deleted', () => {
    expect(undoPlan(before, saved, undefined)).toEqual({ kind: 'gone' });
  });
});

describe('Undo of Priority ›', () => {
  it('puts the old one back only while the priority is the one it set', () => {
    expect(priorityUndoPlan(trigger({ priority: 'high' }), 'high')).toBe('put-back');
    expect(priorityUndoPlan(trigger({ priority: 'low' }), 'high')).toBe('changed');
    expect(priorityUndoPlan(undefined, 'high')).toBe('gone');
    // One saved before priorities is Normal.
    expect(priorityUndoPlan({ priority: undefined as unknown as Trigger['priority'] }, 'normal')).toBe('put-back');
  });
});

describe('Undo after Duplicate to…', () => {
  const copy = (id: string, over: Partial<Trigger> = {}) => trigger({ id, paused: true, ...over });

  it('removes the copies that are unchanged and still paused', () => {
    const made = [copy('a'), copy('b')];
    expect(splitCopies(made, made).remove.map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('keeps a copy that was resumed or edited since, and skips one that is gone', () => {
    const made = [copy('a'), copy('b'), copy('c'), copy('d')];
    const live = [copy('a'), copy('b', { paused: false }), copy('c', { prompt: 'Edited' })];
    const { remove, keep } = splitCopies(made, live);
    expect(remove.map((t) => t.id)).toEqual(['a']);
    expect(keep.map((t) => t.id)).toEqual(['b', 'c']);
  });

  it('says how many stay', () => {
    expect(copiesStayLine(1)).toBe('1 copy changed since and stays.');
    expect(copiesStayLine(3)).toBe('3 copies changed since and stay.');
  });
});

describe('a version line', () => {
  it('names who made it', () => {
    expect((['you', 'agent', 'sync', 'import', 'restore'] as const).map(byLabel)).toEqual(['You', 'An agent', 'Sync', 'Import', 'Restore']);
  });

  it('says when, in the day', () => {
    const now = new Date(2026, 11, 1, 15, 0).getTime();
    expect(whenLine(new Date(2026, 11, 1, 9, 5).getTime(), now)).toBe('Today 09:05');
    expect(whenLine(new Date(2026, 10, 30, 23, 59).getTime(), now)).toBe('Yesterday 23:59');
    expect(whenLine(new Date(2026, 10, 12, 8, 0).getTime(), now)).toBe('12 Nov 08:00');
    expect(whenLine(new Date(2025, 0, 3, 8, 0).getTime(), now)).toBe('3 Jan 2025 08:00');
  });

  it('sums up a picked version in one line', () => {
    expect(versionSummary({ when: 'Today 14:02', by: 'You', line: 'Changed prompt and priority' })).toBe('Version from today 14:02, by you. Changed prompt and priority.');
    expect(versionSummary({ when: 'Yesterday 09:10', by: 'An agent', line: 'Earliest version kept' })).toBe('Version from yesterday 09:10, by an agent. Earliest version kept.');
    // A date keeps its month's capital.
    expect(versionSummary({ when: '12 Nov 09:10', by: 'Sync', line: 'Changed prompt' })).toBe('Version from 12 Nov 09:10, by sync. Changed prompt.');
  });

  it('says what changed in a few words', () => {
    expect(changedLine([])).toBe('Nothing it does changed');
    expect(changedLine(['Prompt'])).toBe('Changed prompt');
    expect(changedLine(['Name', 'Prompt'])).toBe('Changed name and prompt');
    expect(changedLine(['Name', 'Prompt', 'Priority'])).toBe('Changed name, prompt and priority');
    expect(changedLine(['Name', 'Prompt', 'Priority', 'Mode', 'Model'])).toBe('Changed name, prompt and 3 more');
  });

  it('names the fields that differ', () => {
    expect(changedLabels(fieldsOf(trigger()), fieldsOf(trigger({ prompt: 'x', priority: 'high' })))).toEqual(['Prompt', 'Priority']);
  });

  it('compares each version with the older one, and the oldest with none', () => {
    const now = new Date(2026, 11, 1, 15, 0).getTime();
    const a = trigger({ prompt: 'One' });
    const b = trigger({ prompt: 'Two' });
    const c = trigger({ prompt: 'Two', name: 'Renamed' });
    const rows = versionRows([version('v3', now, c, 'agent'), version('v2', now - 1000, b), version('v1', now - 2000, a, 'import')], now);
    expect(rows.map((r) => [r.by, r.line])).toEqual([
      ['An agent', 'Changed name'],
      ['You', 'Changed prompt'],
      ['Import', 'Earliest version kept'],
    ]);
  });
});

describe('Restore', () => {
  it('lists what would change from the trigger as it is, and leaves the switch alone', () => {
    const now = trigger({ prompt: 'New', paused: true });
    const v = version('v1', 1, trigger({ prompt: 'Old', paused: false }));
    expect(restoreChanges(now, v, ctx).map((c) => [c.key, c.current, c.incoming])).toEqual([['prompt', 'New', 'Old']]);
  });

  it('has nothing to restore from the newest version when it is the trigger as it is, whatever its priority and switch', () => {
    const current = trigger({ prompt: 'Two', priority: 'high', paused: true });
    const newest = version('v2', 2, current);
    expect(newest.trigger).not.toHaveProperty('priority');
    expect(restoreChanges(current, newest, ctx)).toEqual([]);
    // So the dialog opens on the older one that differs, never on a priority change that isn't there.
    expect(firstToShow(current, [newest, version('v1', 1, trigger({ prompt: 'One' }))])?.id).toBe('v1');
  });

  it('opens on the newest version that differs from now', () => {
    const current = trigger({ prompt: 'Two' });
    const versions = [version('v3', 3, current), version('v2', 2, current), version('v1', 1, trigger({ prompt: 'One' }))];
    expect(firstToShow(current, versions)?.id).toBe('v1');
    expect(firstToShow(current, [versions[0]!])?.id).toBe('v3');
    expect(firstToShow(current, [])).toBeNull();
  });

  it('asks before clearing the history, with how many versions go', () => {
    expect(clearHistoryQuestion('Fix CI', 4)).toEqual({ title: 'Clear the history of Fix CI?', body: "Its 4 earlier versions are removed. Backups made before still hold them, but importing one doesn't bring them back." });
    expect(clearHistoryQuestion('Fix CI', 1).body).toBe("Its 1 earlier version is removed. Backups made before still hold them, but importing one doesn't bring them back.");
  });

  it('says what was restored', () => {
    const now = new Date(2026, 11, 1, 15, 0).getTime();
    expect(restoredLine('Fix CI', { at: new Date(2026, 11, 1, 9, 5).getTime() }, now)).toBe('Restored Fix CI to the version from today 09:05');
    expect(restoredLine('Fix CI', { at: new Date(2026, 10, 12, 9, 5).getTime() }, now)).toBe('Restored Fix CI to the version from 12 Nov 09:05');
  });
});
