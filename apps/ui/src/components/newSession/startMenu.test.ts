import { describe, expect, it } from 'vitest';
import { focusStartBlock, startButtonState, submitKey, type StartButtonInput } from './startMenu.ts';

const ready: StartButtonInput = { blocked: null, sending: false, hasMessage: true, hasText: true, startBlocked: null, canWorktree: true, worktree: false, question: false };
const press = (key: string, mods: { meta?: boolean; shift?: boolean } = {}) => ({ key, metaKey: !!mods.meta, shiftKey: !!mods.shift, ctrlKey: false, altKey: false });

describe('the Start button', () => {
  it('starts from the main part, with the menu offering start, queue and a new worktree', () => {
    const state = startButtonState(ready);
    expect(state).toMatchObject({ label: 'Start', disabled: false, menuDisabled: false, reason: null });
    expect(state.items.map((i) => [i.action, i.label, i.shortcut ?? null, i.disabled])).toEqual([
      ['start', 'Start session', 'new-session.start', false],
      ['queue', 'Add to queue', 'new-session.queue', false],
      ['start-worktree', 'Start in a new worktree', null, false],
    ]);
  });

  it('starts an orchestrator now, as one session: no queue, schedule or worktree in the menu, also at the focus limit', () => {
    const state = startButtonState({ ...ready, orchestrator: true, canSchedule: true, canTrigger: true, atFocusLimit: 'nudge' });
    expect(state).toMatchObject({ main: 'start', label: 'Start orchestrator', disabled: false, reason: null });
    expect(state.items.map((i) => [i.action, i.label])).toEqual([['start', 'Start orchestrator']]);
    expect(startButtonState({ ...ready, orchestrator: true, hasMessage: false, hasText: false })).toMatchObject({ disabled: true, reason: 'Type the tasks first' });
    // A question is never an orchestrator.
    expect(startButtonState({ ...ready, orchestrator: true, question: true })).toMatchObject({ label: 'Ask' });
  });

  it('leads with Add to queue when opened to follow a session, with starting in the menu', () => {
    const state = startButtonState({ ...ready, queueFirst: true });
    expect(state).toMatchObject({ main: 'queue', shortcut: 'new-session.queue', label: 'Add to queue', disabled: false, reason: null });
    expect(state.items.map((i) => i.action)).toEqual(['queue', 'start', 'start-worktree']);
    expect(startButtonState({ ...ready, queueFirst: true, hasText: false, hasMessage: false })).toMatchObject({ disabled: true, reason: 'Type a message first' });
    expect(startButtonState(ready)).toMatchObject({ main: 'start', shortcut: 'new-session.start' });
  });

  it('keeps a new worktree and the queue when the branch is checked out in another worktree', () => {
    const reason = 'feature is checked out in another worktree. Pick another branch, or start in a new worktree.';
    const state = startButtonState({ ...ready, branchBlocked: reason });
    expect(state).toMatchObject({ disabled: true, menuDisabled: false, reason });
    expect(state.items.map((i) => [i.action, i.disabled])).toEqual([
      ['start', true],
      ['queue', false],
      ['start-worktree', false],
    ]);
  });

  it('never offers Run pipeline in the menu: the Run as chip picks a pipeline', () => {
    const state = startButtonState({ ...ready, canSchedule: true, canTrigger: true, canPipeline: true });
    expect(state.items.map((i) => i.action)).toEqual(['start', 'queue', 'schedule', 'trigger', 'start-worktree']);
    expect(state).toMatchObject({ main: 'start', label: 'Start' });
    const picked = startButtonState({ ...ready, canSchedule: true, canTrigger: true, canPipeline: true, runAs: { id: 'p', name: 'Plan' } });
    expect(picked.items.some((i) => i.action === 'pipeline')).toBe(false);
  });

  it('runs the pipeline the Run as chip picked, with Start one session first in the menu', () => {
    const runAs = { id: 'builtin-execute-validate', name: 'Execute and validate' };
    const state = startButtonState({ ...ready, canSchedule: true, canTrigger: true, canPipeline: true, runAs });
    expect(state).toMatchObject({ main: 'pipeline', shortcut: 'new-session.start', label: 'Run pipeline', disabled: false, reason: null });
    expect(state.items.map((i) => [i.action, i.label, i.disabled])).toEqual([
      ['start-one', 'Start one session', false],
      ['queue', 'Add to queue', false],
      ['schedule', 'Schedule…', false],
      ['trigger', 'Start when…', false],
      ['start-worktree', 'Start in a new worktree', false],
    ]);
    expect(startButtonState({ ...ready, canPipeline: true, runAs, sending: true })).toMatchObject({ label: 'Starting…', disabled: true, reason: null });
    expect(startButtonState({ ...ready, canPipeline: true, runAs, hasText: false, hasMessage: false })).toMatchObject({ disabled: true, reason: 'Type the task first' });
    expect(startButtonState({ ...ready, canPipeline: true, runAs, blocked: 'Choose a folder first' })).toMatchObject({ disabled: true, reason: 'Choose a folder first' });
    // A pipeline runs in its own worktree: the branch and the focus limit stop only one session.
    const branchBlocked = 'feature is checked out in another worktree.';
    expect(startButtonState({ ...ready, canPipeline: true, runAs, branchBlocked, startBlocked: 'At the limit' })).toMatchObject({ main: 'pipeline', disabled: false, reason: null });
    expect(startButtonState({ ...ready, canPipeline: true, runAs, branchBlocked }).items[0]).toMatchObject({ action: 'start-one', disabled: true });
  });

  it('never runs a pipeline for a question, while a schedule is open, or where none can run', () => {
    const runAs = { id: 'p', name: 'Plan' };
    expect(startButtonState({ ...ready, canPipeline: true, runAs, question: true })).toMatchObject({ main: 'start', label: 'Ask' });
    expect(startButtonState({ ...ready, canSchedule: true, canPipeline: true, runAs, editingSchedule: true })).toMatchObject({ main: 'save-schedule', label: 'Save' });
    expect(startButtonState({ ...ready, canPipeline: false, runAs })).toMatchObject({ main: 'start' });
    for (const state of [startButtonState({ ...ready, canPipeline: true, runAs, question: true }), startButtonState({ ...ready, canSchedule: true, canPipeline: true, runAs, editingSchedule: true })]) {
      expect(state.items.some((i) => i.action === 'pipeline' || i.action === 'start-one')).toBe(false);
    }
  });

  it('offers a new worktree only on the current checkout of a git repository', () => {
    expect(startButtonState({ ...ready, worktree: true }).items.map((i) => i.action)).toEqual(['start', 'queue']);
    expect(startButtonState({ ...ready, canWorktree: false }).items.map((i) => i.action)).toEqual(['start', 'queue']);
  });

  it('offers Schedule… after Add to queue in New session', () => {
    const state = startButtonState({ ...ready, canSchedule: true });
    expect(state.items.map((i) => [i.action, i.label])).toEqual([
      ['start', 'Start session'],
      ['queue', 'Add to queue'],
      ['schedule', 'Schedule…'],
      ['start-worktree', 'Start in a new worktree'],
    ]);
    expect(startButtonState({ ...ready, canSchedule: true, hasText: false, hasMessage: false }).items[2]!.disabled).toBe(true);
    expect(startButtonState({ ...ready, canSchedule: true, question: true, canWorktree: false }).items.map((i) => i.action)).toEqual(['start', 'queue']);
  });

  it('offers Start when… after Schedule…, not for a question or while a schedule is open', () => {
    const state = startButtonState({ ...ready, canSchedule: true, canTrigger: true });
    expect(state.items.map((i) => [i.action, i.label])).toEqual([
      ['start', 'Start session'],
      ['queue', 'Add to queue'],
      ['schedule', 'Schedule…'],
      ['trigger', 'Start when…'],
      ['start-worktree', 'Start in a new worktree'],
    ]);
    expect(startButtonState({ ...ready, canSchedule: true, canTrigger: true, hasText: false, hasMessage: false }).items[3]).toMatchObject({ action: 'trigger', disabled: true });
    expect(startButtonState({ ...ready, canTrigger: true, question: true }).items.some((i) => i.action === 'trigger')).toBe(false);
    expect(startButtonState({ ...ready, canSchedule: true, canTrigger: true, editingSchedule: true }).items.some((i) => i.action === 'trigger')).toBe(false);
  });

  it('saves an open schedule rather than starting: Save on Enter, Save and run now in the menu, no start', () => {
    for (const input of [
      { ...ready, canSchedule: true, canTrigger: true, editingSchedule: true },
      // Nothing that starts leads either: not the focus limit, a pipeline, an orchestrator or Schedule a session.
      { ...ready, canSchedule: true, editingSchedule: true, atFocusLimit: 'nudge' as const, canPipeline: true, runAs: { id: 'p', name: 'Plan' }, orchestrator: true, scheduleFirst: true, queueFirst: true },
    ]) {
      const state = startButtonState(input);
      expect(state).toMatchObject({ main: 'save-schedule', shortcut: 'new-session.start', label: 'Save', disabled: false, menuDisabled: false, reason: null });
      expect(state.items.map((i) => [i.action, i.label, i.disabled])).toEqual([['save-run', 'Save and run now', false]]);
    }
    expect(startButtonState({ ...ready, editingSchedule: true, sending: true })).toMatchObject({ label: 'Saving…', disabled: true });
    expect(startButtonState({ ...ready, editingSchedule: true, hasText: false, hasMessage: false })).toMatchObject({ disabled: true, menuDisabled: true, reason: 'Type a message first' });
    // Starting is blocked (the focus limit in Strict mode, a branch taken): saving isn't.
    expect(startButtonState({ ...ready, editingSchedule: true, startBlocked: 'At the limit', branchBlocked: 'Taken' })).toMatchObject({ disabled: false });
  });

  it('asks for a quick question', () => {
    const state = startButtonState({ ...ready, canWorktree: false, question: true });
    expect(state.label).toBe('Ask');
    expect(state.items[0]!.label).toBe('Ask');
  });

  it('disables the whole button with the reason when nothing can go anywhere', () => {
    for (const [input, reason] of [
      [{ ...ready, blocked: 'Choose a folder first' }, 'Choose a folder first'],
      [{ ...ready, blocked: 'Connecting to the engine…' }, 'Connecting to the engine…'],
      [{ ...ready, hasMessage: false, hasText: false }, 'Type a message first'],
    ] as const) {
      const state = startButtonState(input);
      expect(state).toMatchObject({ disabled: true, menuDisabled: true, reason });
      expect(state.items.every((i) => i.disabled)).toBe(true);
    }
  });

  it('keeps the menu for Add to queue when only starting is blocked', () => {
    const state = startButtonState({ ...ready, startBlocked: 'At your focus limit' });
    expect(state).toMatchObject({ disabled: true, menuDisabled: false, reason: 'At your focus limit' });
    expect(state.items.filter((i) => !i.disabled).map((i) => i.action)).toEqual(['queue']);
  });

  it('starts with only images, which the queue leaves behind', () => {
    const state = startButtonState({ ...ready, hasText: false });
    expect(state.disabled).toBe(false);
    expect(state.items.find((i) => i.action === 'queue')!.disabled).toBe(true);
  });

  it('waits while sending, without a reason', () => {
    const state = startButtonState({ ...ready, sending: true });
    expect(state).toMatchObject({ label: 'Starting…', disabled: true, menuDisabled: true, reason: null });
  });
});

describe('focusStartBlock', () => {
  it('blocks starting only at the limit in Strict mode', () => {
    expect(focusStartBlock({ limit: 3, count: 3, mode: 'strict' })).toMatch(/focus limit/);
    expect(focusStartBlock({ limit: 3, count: 4, mode: 'strict' })).toMatch(/focus limit/);
    expect(focusStartBlock({ limit: 3, count: 2, mode: 'strict' })).toBeNull();
    expect(focusStartBlock({ limit: 3, count: 3, mode: 'nudge' })).toBeNull();
    expect(focusStartBlock({ limit: null, count: 9, mode: 'strict' })).toBeNull();
  });
});

describe('submitKey', () => {
  it('starts on ⌘↵ and ↵, queues on ⌘⇧↵', () => {
    expect(submitKey(press('Enter', { meta: true }), 'new-session.queue')).toBe('send');
    expect(submitKey(press('Enter'), 'new-session.queue')).toBe('send');
    expect(submitKey(press('Enter', { meta: true, shift: true }), 'new-session.queue')).toBe('secondary');
  });

  it('leaves ⇧↵ (a new line) and other keys alone', () => {
    expect(submitKey(press('Enter', { shift: true }), 'new-session.queue')).toBeNull();
    expect(submitKey(press('a', { meta: true }), 'new-session.queue')).toBeNull();
  });

  it('does nothing on ⌘⇧↵ without a second action', () => {
    expect(submitKey(press('Enter', { meta: true, shift: true }))).toBeNull();
  });
});

describe('Schedule a session', () => {
  it('puts Schedule… on the main part, without a key, and starting in the menu', () => {
    const state = startButtonState({ blocked: null, sending: false, hasMessage: true, hasText: true, startBlocked: null, canWorktree: false, worktree: false, question: false, canSchedule: true, scheduleFirst: true });
    expect(state).toMatchObject({ main: 'schedule', label: 'Schedule…', shortcut: null, disabled: false });
    expect(state.items.map((i) => i.action)).toEqual(['schedule', 'start', 'queue']);
    expect(startButtonState({ blocked: null, sending: false, hasMessage: false, hasText: false, startBlocked: null, canWorktree: false, worktree: false, question: false, canSchedule: true, scheduleFirst: true })).toMatchObject({ main: 'schedule', disabled: true, reason: 'Type a message first' });
    // A quick question can't be scheduled: Ask stays.
    expect(startButtonState({ blocked: null, sending: false, hasMessage: true, hasText: true, startBlocked: null, canWorktree: false, worktree: false, question: true, canSchedule: true, scheduleFirst: true }).main).toBe('start');
  });

  it("keeps off what another provider doesn't have yet, saying why", () => {
    const base = { blocked: null, sending: false, hasMessage: true, hasText: true, startBlocked: null, canWorktree: true, worktree: false, question: false, canSchedule: true, canTrigger: true, scheduleFirst: true } as const;
    const none = startButtonState({ ...base, provider: { reason: 'Not with GitHub Copilot yet', supports: [] } });
    expect(none.main).toBe('start');
    expect(none.disabled).toBe(false);
    expect(none.items.filter((i) => i.action !== 'start').map((i) => [i.action, i.disabled, i.reason])).toEqual([
      ['queue', true, 'Not with GitHub Copilot yet'],
      ['schedule', true, 'Not with GitHub Copilot yet'],
      ['trigger', true, 'Not with GitHub Copilot yet'],
      ['start-worktree', true, 'Not with GitHub Copilot yet'],
    ]);
    // One with the queue, schedules and triggers: only the worktree stays off, and Schedule… can be the main part.
    const some = startButtonState({ ...base, provider: { reason: 'Not with GitHub Copilot yet', supports: ['later', 'schedule', 'trigger'] } });
    expect(some.main).toBe('schedule');
    expect(some.items.filter((i) => i.disabled).map((i) => [i.action, i.reason])).toEqual([['start-worktree', 'Not with GitHub Copilot yet']]);
  });

  describe('at the focus limit', () => {
    const atLimit = (mode: 'nudge' | 'strict', extra: Partial<StartButtonInput> = {}) =>
      startButtonState({ ...ready, atFocusLimit: mode, startBlocked: focusStartBlock({ limit: 3, count: 3, mode }), ...extra });

    it('reads Add to queue on the key that starts, with Start anyway in the menu (Nudge)', () => {
      const state = atLimit('nudge');
      expect(state).toMatchObject({ main: 'queue', label: 'Add to queue', shortcut: 'new-session.start', disabled: false, reason: null });
      expect(state.items.map((i) => i.label)).toEqual(['Add to queue', 'Start anyway', 'Start in a new worktree']);
      expect(state.items.find((i) => i.action === 'start-anyway')?.disabled).toBe(false);
    });

    it('leaves Start anyway out (Strict), and can still add to the queue', () => {
      const state = atLimit('strict');
      expect(state).toMatchObject({ main: 'queue', label: 'Add to queue', disabled: false });
      expect(state.items.map((i) => i.action)).not.toContain('start-anyway');
      expect(state.items.map((i) => i.action)).not.toContain('start');
    });

    it('waits for text, since images stay behind', () => {
      expect(atLimit('nudge', { hasText: false })).toMatchObject({ disabled: true, reason: 'Type a message first' });
    });

    it('keeps Ask for a quick question, and Run pipeline for a pipeline', () => {
      expect(atLimit('nudge', { question: true })).toMatchObject({ main: 'start', label: 'Ask' });
      expect(atLimit('nudge', { canPipeline: true, runAs: { id: 'p', name: 'Plan' } })).toMatchObject({ main: 'pipeline', label: 'Run pipeline' });
    });

    it('keeps Start for a provider without the queue', () => {
      expect(atLimit('nudge', { provider: { reason: 'Not yet', supports: [] } })).toMatchObject({ main: 'start', label: 'Start' });
    });

    it('stays Start under the limit', () => {
      expect(startButtonState({ ...ready, atFocusLimit: null })).toMatchObject({ main: 'start', label: 'Start' });
    });
  });
});
