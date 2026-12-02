import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Trigger as TriggerSchema } from '@seshboard/protocol';
import type { Trigger } from '@seshboard/protocol/client';

// The Undo of a pause, a resume and a bulk resume: what it puts back, and the rules it goes through (Triggers settings,
// the project's switch). The engine is a fake that records its calls.
const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
const fakeClient = {
  call: vi.fn(async (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    if (method === 'triggers.setSwitch') return { switch: { on: params.on, offSince: null, offUntil: (params.offUntil as number | null | undefined) ?? null } };
    return {};
  }),
};
vi.mock('../engine/connection.ts', () => ({ engineConnection: { getSnapshot: () => ({ status: 'connected', client: fakeClient }) } }));

const { pauseTriggers, resumeTriggers } = await import('./triggersActions.ts');
const { useTriggers } = await import('./triggersStore.ts');
const { useTriggersFlow } = await import('./triggersFlowStore.ts');
const { useToasts } = await import('./toastStore.ts');
const { DEFAULT_TRIGGER_SETTINGS } = await import('./triggerSwitches.ts');

/** This platform's absolute path: the schema takes only that. */
const ROOT = process.platform === 'win32' ? 'C:\\dev\\seshboard' : '/dev/seshboard';
const trigger = (id: string, over: Partial<Trigger> = {}): Trigger => ({
  ...TriggerSchema.parse({ id, projectRoot: ROOT, name: `Trigger ${id}`, source: { kind: 'issues', label: 'x' }, prompt: 'p', createdAt: 1, updatedAt: 1 }),
  ...over,
});
const on = { on: true, offSince: null, offUntil: null };

const setStore = (triggers: Trigger[], over: { whenOnAgain?: 'ask' | 'start' | 'skip'; projectOff?: boolean } = {}) =>
  useTriggers.setState({
    triggers,
    settings: { ...DEFAULT_TRIGGER_SETTINGS, whenOnAgain: over.whenOnAgain ?? 'skip', switch: on },
    projectSwitches: over.projectOff ? [{ root: ROOT, switch: { on: false, offSince: 1, offUntil: null } }] : [],
  });
const lastToast = () => useToasts.getState().toasts.at(-1)!;
const methods = () => calls.map((c) => c.method);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  calls.length = 0;
  useToasts.setState({ toasts: [] });
  useTriggersFlow.setState({ turnOn: null, projectOff: null, quiet: new Map() });
});

describe('Undo of a pause', () => {
  it('resumes as if it was never paused: an Undo that starts what came in, whatever Triggers settings or its own choice say', async () => {
    const t = trigger('a', { afterPause: 'skip' });
    setStore([t], { whenOnAgain: 'skip' });
    await pauseTriggers([t], { announce: true });
    // The engine's change reaches the store.
    setStore([{ ...t, paused: true }], { whenOnAgain: 'skip' });
    calls.length = 0;
    lastToast().undo!();
    await settle();
    expect(calls).toEqual([{ method: 'triggers.setPaused', params: { id: 'a', paused: false, onResume: 'start', undo: true } }]);
  });

  it('asks nothing when Triggers settings say Ask: an Undo has nothing to decide', async () => {
    const t = trigger('a');
    setStore([t], { whenOnAgain: 'ask' });
    await pauseTriggers([t], { announce: true });
    setStore([{ ...t, paused: true }], { whenOnAgain: 'ask' });
    calls.length = 0;
    lastToast().undo!();
    await settle();
    expect(useTriggersFlow.getState().turnOn).toBeNull();
    expect(methods()).toEqual(['triggers.setPaused']);
  });

  it('has nothing to do for a trigger resumed since', async () => {
    const t = trigger('a');
    setStore([t]);
    await pauseTriggers([t], { announce: true });
    calls.length = 0;
    lastToast().undo!();
    await settle();
    expect(calls).toEqual([]);
  });
});

describe('Undo of a resume', () => {
  it('puts the project switch back off when the resume turned it on', async () => {
    const t = trigger('a', { paused: true });
    setStore([t], { projectOff: true });
    const done = resumeTriggers([t], { announce: true });
    await settle();
    useTriggersFlow.getState().projectOff!.resolve('turn-on');
    await done;
    expect(calls.find((c) => c.method === 'triggers.setSwitch')?.params).toMatchObject({ scope: { kind: 'project', root: ROOT }, on: true });
    calls.length = 0;
    setStore([{ ...t, paused: false }]);
    lastToast().undo!();
    await settle();
    expect(calls.map((c) => [c.method, c.params.paused ?? c.params.on])).toEqual([
      ['triggers.setPaused', true],
      ['triggers.setSwitch', false],
    ]);
  });

  it('ends the quiet window that Only this trigger started', async () => {
    const t = trigger('a', { paused: true });
    setStore([t], { projectOff: true });
    const done = resumeTriggers([t], { announce: true });
    await settle();
    useTriggersFlow.getState().projectOff!.resolve('only');
    await done;
    expect(useTriggersFlow.getState().quiet.has(ROOT)).toBe(true);
    // One toast for the resume: the quiet one carries the Undo, and there is no Resumed toast beside it.
    expect(useToasts.getState().toasts).toHaveLength(1);
    const quiet = useToasts.getState().toasts.find((x) => x.data?.['data-triggers-quiet-toast']);
    expect(quiet!.actions?.map((x) => x.label)).toEqual(['Turn them on', 'Undo']);
    quiet!.actions![1]!.onSelect();
    await settle();
    expect(useTriggersFlow.getState().quiet.has(ROOT)).toBe(false);
    expect(methods()).not.toContain('triggers.setSwitch');
  });
});

describe('Undo of a save, a sync or a restore', () => {
  it('reads the switch when it is clicked: a trigger paused since is not resumed', async () => {
    const { putBack } = await import('./triggersHistoryStore.ts');
    const before = trigger('a', { prompt: 'Old' });
    const saved = trigger('a', { prompt: 'New' });
    setStore([{ ...saved, paused: true }]);
    putBack(before, saved);
    await settle();
    const save = calls.find((c) => c.method === 'triggers.save')!;
    expect(save.params.trigger).toMatchObject({ id: 'a', prompt: 'Old', paused: true });
    expect(lastToast().message).toBe('It stays paused.');
  });

  it('writes nothing over an edit made since, and says where to go', async () => {
    const { putBack } = await import('./triggersHistoryStore.ts');
    setStore([trigger('a', { prompt: 'Third' })]);
    putBack(trigger('a', { prompt: 'Old' }), trigger('a', { prompt: 'New' }));
    await settle();
    expect(methods()).not.toContain('triggers.save');
    expect(lastToast().message).toBe('It changed since. Use History… to go back.');
  });
});

describe('Undo of Duplicate to…', () => {
  it('deletes only the copies that are unchanged and paused, and says which stay', async () => {
    const { deleteCopies } = await import('./triggersHistoryStore.ts');
    const made = [trigger('a', { paused: true }), trigger('b', { paused: true })];
    setStore([made[0]!, { ...made[1]!, paused: false }]);
    deleteCopies(made);
    await settle();
    expect(calls.filter((c) => c.method === 'triggers.delete').map((c) => c.params.id)).toEqual(['a']);
    expect(lastToast().message).toBe('1 copy changed since and stays.');
  });
});
