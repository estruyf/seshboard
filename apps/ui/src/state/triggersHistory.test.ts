import { describe, expect, it } from 'vitest';
import type { Trigger, TriggerVersion } from '@seshboard/protocol/client';
import { byLabel, changedLabels, changedLine, fieldsOfSave, firstToShow, restoreChanges, restoredLine, savedSomething, undoSaveOf, versionRows, whenLine } from './triggersHistory.ts';
import { fieldsOf, type DescribeContext } from './triggersDuplicate.ts';

const trigger = (over: Partial<Trigger> = {}): Trigger => ({
  id: 't1',
  projectRoot: '/dev/seshboard',
  name: 'Issues for you',
  source: { kind: 'issues', label: 'seshboard', assignee: '@me', collaboratorsOnly: true },
  prompt: 'Work on {{event.title}}',
  start: { kind: 'session' },
  draft: { profileId: null, model: null, effort: null, permissionMode: 'default', workspace: 'worktree', baseRef: 'fresh' },
  maxAtOnce: 3,
  waiting: 'list',
  maxWaiting: 10,
  priority: 'normal',
  intervalMinutes: 5,
  stateLabels: { on: false, working: 'seshboard: working', needsInput: 'seshboard: needs input', prOpen: 'seshboard: pr open', reviewed: 'seshboard: reviewed', failed: 'seshboard: failed' },
  assignOnPickUp: false,
  doneWhenFinished: false,
  copiedFrom: null,
  paused: false,
  pausedReason: null,
  failures: 0,
  lastError: null,
  blockedUntil: null,
  lastCheckedAt: null,
  seededAt: null,
  createdAt: 1000,
  updatedAt: 2000,
  ...over,
});

const saveOf = (t: Trigger): TriggerVersion['trigger'] => ({ id: t.id, projectRoot: t.projectRoot, ...fieldsOf(t) });
const version = (id: string, at: number, t: Trigger, by: TriggerVersion['by'] = 'you'): TriggerVersion => ({ id, triggerId: t.id, at, by, trigger: saveOf(t) });
const ctx: DescribeContext = { profileName: (id) => id ?? 'Default account', pipelineName: () => null, modelName: (m) => m, login: null };

describe('a saved version as fields', () => {
  it('fills in what a save leaves out, so it compares equal to the trigger it came from', () => {
    const t = trigger();
    expect(fieldsOfSave({ projectRoot: t.projectRoot, name: t.name, source: t.source, prompt: t.prompt })).toEqual(fieldsOf(t));
    expect(fieldsOfSave(saveOf(t))).toEqual(fieldsOf(t));
  });

  it('keeps a pipeline start with its switches, defaulting them to off', () => {
    expect(fieldsOfSave({ ...saveOf(trigger()), start: { kind: 'pipeline', pipelineId: 'p1' } }).start).toEqual({ kind: 'pipeline', pipelineId: 'p1', unattended: false, autoPush: false });
  });
});

describe('Undo', () => {
  it('saves the fields it had, with the switch as it is now', () => {
    const before = trigger({ prompt: 'Old', paused: false });
    const save = undoSaveOf(before, { paused: true });
    expect(save).toMatchObject({ id: 't1', projectRoot: '/dev/seshboard', prompt: 'Old', paused: true });
    expect(save).not.toHaveProperty('copiedFrom');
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
    const c = trigger({ prompt: 'Two', priority: 'high' });
    const rows = versionRows([version('v3', now, c, 'agent'), version('v2', now - 1000, b), version('v1', now - 2000, a, 'import')], now);
    expect(rows.map((r) => [r.by, r.line])).toEqual([
      ['An agent', 'Changed priority'],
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

  it('opens on the newest version that differs from now', () => {
    const current = trigger({ prompt: 'Two' });
    const versions = [version('v3', 3, current), version('v2', 2, current), version('v1', 1, trigger({ prompt: 'One' }))];
    expect(firstToShow(current, versions)?.id).toBe('v1');
    expect(firstToShow(current, [versions[0]!])?.id).toBe('v3');
    expect(firstToShow(current, [])).toBeNull();
  });

  it('says what was restored', () => {
    const now = new Date(2026, 11, 1, 15, 0).getTime();
    expect(restoredLine('Fix CI', { at: new Date(2026, 11, 1, 9, 5).getTime() }, now)).toBe('Restored Fix CI to the version from today 09:05');
  });
});
