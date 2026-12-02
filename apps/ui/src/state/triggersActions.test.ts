import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Trigger, TriggerLookResult } from '@seshboard/protocol/client';
// The schema (with zod, so only a test imports it), for whole triggers.
import { Trigger as TriggerSchema } from '@seshboard/protocol';

// The flows talk to the engine through `engineConnection`: a fake client answers here and records each call.
const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
/** The `updatedAt` the fake engine has stored for a trigger a test saves. */
let storedUpdatedAt = 0;
const lookOf = new Map<string, TriggerLookResult>();
const client = {
  call: async (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    if (method === 'triggers.look') {
      const scope = params.scope as { kind: string; id?: string; root?: string };
      return lookOf.get(scope.kind === 'trigger' ? `trigger:${scope.id}` : scope.kind === 'project' ? `project:${scope.root}` : 'all') ?? none();
    }
    if (method === 'triggers.setSwitch' || method === 'schedules.setSwitch') return { switch: { on: params.on as boolean, offSince: null, offUntil: null } };
    if (method === 'triggers.save') {
      // The engine refuses a save whose expectedUpdatedAt is not the stored trigger's.
      if (params.expectedUpdatedAt !== undefined && params.expectedUpdatedAt !== storedUpdatedAt) throw Object.assign(new Error('It changed'), { code: 'CONFLICT' });
      return { trigger: { ...(params.trigger as object), updatedAt: storedUpdatedAt + 1 } };
    }
    if (method === 'triggers.delete') return { trigger: null, events: [], queuedPrompts: { [`e-${params.id as string}`]: `Queued prompt of ${params.id as string}` } };
    return {};
  },
};
vi.mock('../engine/connection.ts', () => ({ engineConnection: { getSnapshot: () => ({ status: 'connected', client, generation: 1 }), subscribe: () => () => {} } }));
vi.mock('../engine/useEngine.ts', () => ({ useEngineConnection: () => ({ status: 'connected', client, generation: 1 }) }));

const { changePriority, deleteTriggers, pauseTriggers, resumeTriggers, turnAllAutomationOff, turnTriggersOff } = await import('./triggersActions.ts');
const { deleteTrigger, useTriggers } = await import('./triggersStore.ts');
const { putBack } = await import('./triggersHistoryStore.ts');
const { useSchedules } = await import('./schedulesStore.ts');
const { useToasts } = await import('./toastStore.ts');
const { useTriggersFlow } = await import('./triggersFlowStore.ts');
const { DEFAULT_TRIGGER_SETTINGS } = await import('./triggerSwitches.ts');

const none = (): TriggerLookResult => ({ offForMs: 0, issues: 0, prs: 0, runs: 0, waiting: 0, ownChoice: 0, complete: true });
/** This platform's absolute path: the schema takes only that. */
const ACME = process.platform === 'win32' ? 'C:\\dev\\acme' : '/dev/acme';
const trigger = (over: Partial<Trigger> = {}): Trigger =>
  ({ id: 'ci', projectRoot: ACME, name: 'CI', paused: false, pausedReason: null, afterPause: 'default', failures: 0, lastError: null, blockedUntil: null, ...over }) as Trigger;
const OFF = { on: false, offSince: Date.now() - 3_600_000, offUntil: null };

/** Waits until the flow shows a dialog of `kind`, and gives it. */
async function dialog<K extends 'projectOff' | 'turnOn'>(kind: K): Promise<NonNullable<ReturnType<typeof useTriggersFlow.getState>[K]>> {
  for (let i = 0; i < 100; i++) {
    const open = useTriggersFlow.getState()[kind];
    if (open) return open as NonNullable<ReturnType<typeof useTriggersFlow.getState>[K]>;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`No ${kind} dialog`);
}

/** Clicks Undo on the newest toast, and waits for what it sends. */
async function undoLast(): Promise<void> {
  const undo = useToasts.getState().toasts.at(-1)?.undo;
  if (!undo) throw new Error('No toast with Undo');
  const before = calls.length;
  undo();
  for (let i = 0; i < 100 && calls.length === before; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 10));
}

/** The calls after `from`, without the looks. */
const sent = (from = 0) => calls.slice(from).filter((c) => c.method !== 'triggers.look');

beforeEach(() => {
  calls.length = 0;
  useToasts.setState({ toasts: [] });
  lookOf.clear();
  useTriggersFlow.setState({ turnOn: null, projectOff: null, schedules: null, schedulesBusy: false, quiet: new Map() });
});
afterEach(() => useTriggers.setState({ triggers: [], projectSwitches: [], settings: DEFAULT_TRIGGER_SETTINGS }));

describe('resuming a trigger and turning its project on too', () => {
  it("counts what came in for the resumed trigger in the project's question, and sends that answer", async () => {
    // acme is off, and its only trigger is paused with 5 failed runs.
    const ci = trigger({ paused: true });
    useTriggers.setState({ triggers: [ci], projectSwitches: [{ root: ACME, switch: OFF }], settings: { ...DEFAULT_TRIGGER_SETTINGS, whenOnAgain: 'ask' } });
    lookOf.set('trigger:ci', { ...none(), runs: 5 });
    const done = resumeTriggers([ci]);
    (await dialog('projectOff')).resolve('turn-on');
    const question = await dialog('turnOn');
    expect(question.subject).toMatchObject({ kind: 'project', root: ACME });
    // The project's look and the resumed trigger's, summed.
    for (let i = 0; i < 100 && !useTriggersFlow.getState().turnOn?.look; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(useTriggersFlow.getState().turnOn?.look?.runs).toBe(5);
    expect(calls.filter((c) => c.method === 'triggers.look').map((c) => c.params.scope)).toEqual([{ kind: 'project', root: ACME }, { kind: 'trigger', id: 'ci' }]);
    useTriggersFlow.getState().turnOn!.resolve({ choice: 'skip', remember: false });
    expect(await done).toBe(true);
    expect(calls.filter((c) => c.method !== 'triggers.look').map((c) => [c.method, c.params.onResume])).toEqual([
      ['triggers.setSwitch', 'skip'],
      ['triggers.setPaused', 'skip'],
    ]);
  });

  it('asks nothing when every trigger the switch lets run has its own choice, and says how many follow it otherwise', async () => {
    const own = trigger({ paused: true, afterPause: 'skip' });
    useTriggers.setState({ triggers: [own], projectSwitches: [{ root: ACME, switch: OFF }], settings: { ...DEFAULT_TRIGGER_SETTINGS, whenOnAgain: 'ask' } });
    const done = resumeTriggers([own]);
    (await dialog('projectOff')).resolve('turn-on');
    expect(await done).toBe(true);
    expect(useTriggersFlow.getState().turnOn).toBeNull();

    // With one on the default beside it, the project's question counts the other once.
    calls.length = 0;
    const plain = trigger({ id: 'b', paused: true });
    useTriggers.setState({ triggers: [own, plain], projectSwitches: [{ root: ACME, switch: OFF }] });
    const second = resumeTriggers([own, plain]);
    (await dialog('projectOff')).resolve('turn-on');
    expect((await dialog('turnOn')).ownChoice).toBe(1);
    useTriggersFlow.getState().turnOn!.resolve(null);
    expect(await second).toBe(false);
    expect(calls.filter((c) => c.method !== 'triggers.look')).toEqual([]);
  });
});

describe('Undo puts things back as if they never went off', () => {
  it('Undo of an off turns the switch on as an Undo, so a trigger\'s own Skip does not overrule it', async () => {
    useTriggers.setState({ triggers: [trigger()], projectSwitches: [], settings: DEFAULT_TRIGGER_SETTINGS });
    await turnTriggersOff({ kind: 'all' }, 'manual');
    const mark = calls.length;
    await undoLast();
    expect(sent(mark).map((c) => c.params)).toEqual([{ scope: { kind: 'all' }, on: true, onResume: 'start', undo: true }]);

    // A project's switch the same way.
    await turnTriggersOff({ kind: 'project', root: ACME }, 'hour');
    const project = calls.length;
    await undoLast();
    expect(sent(project).map((c) => c.params)).toEqual([{ scope: { kind: 'project', root: ACME }, on: true, onResume: 'start', undo: true }]);
  });

  it('Undo of Turn all automation off turns triggers on as an Undo, and schedules back on', async () => {
    useTriggers.setState({ triggers: [trigger()], projectSwitches: [], settings: DEFAULT_TRIGGER_SETTINGS });
    useSchedules.setState({ switch: { on: true, offSince: null, offUntil: null } });
    await turnAllAutomationOff();
    const mark = calls.length;
    await undoLast();
    expect(sent(mark).map((c) => [c.method, c.params.on, c.params.undo])).toEqual(
      expect.arrayContaining([
        ['triggers.setSwitch', true, true],
        ['schedules.setSwitch', true, undefined],
      ]),
    );
  });

  it('Undo of a (bulk) pause resumes each as an Undo, starting what came in', async () => {
    const a = trigger({ id: 'a' });
    const b = trigger({ id: 'b', afterPause: 'skip' });
    await pauseTriggers([a, b], { announce: true });
    // The engine's change reaches the store: the Undo works on them as they are then.
    useTriggers.setState({ triggers: [{ ...a, paused: true }, { ...b, paused: true }] });
    const mark = calls.length;
    await undoLast();
    expect(sent(mark).map((c) => c.params)).toEqual([
      { id: 'a', paused: false, onResume: 'start', undo: true },
      { id: 'b', paused: false, onResume: 'start', undo: true },
    ]);
  });

  it('Undo of a Resume pauses again, and is no Undo of an off: nothing goes on', async () => {
    const ci = trigger({ paused: true });
    useTriggers.setState({ triggers: [ci], projectSwitches: [], settings: { ...DEFAULT_TRIGGER_SETTINGS, whenOnAgain: 'start' } });
    await resumeTriggers([ci], { announce: true });
    const mark = calls.length;
    await undoLast();
    expect(sent(mark).map((c) => c.params)).toEqual([{ id: 'ci', paused: true }]);
  });
});

describe('Undo of a delete', () => {
  it('gives each queued prompt back to the restore, for one and for several', async () => {
    await deleteTrigger(trigger({ id: 'one' }));
    let mark = calls.length;
    await undoLast();
    expect(sent(mark).map((c) => [c.method, c.params.queuedPrompts])).toEqual([['triggers.restore', { 'e-one': 'Queued prompt of one' }]]);

    await deleteTriggers([trigger({ id: 'a' }), trigger({ id: 'b' })]);
    mark = calls.length;
    await undoLast();
    expect(sent(mark).map((c) => [c.method, (c.params.trigger as Trigger).id, c.params.queuedPrompts])).toEqual([
      ['triggers.restore', 'a', { 'e-a': 'Queued prompt of a' }],
      ['triggers.restore', 'b', { 'e-b': 'Queued prompt of b' }],
    ]);
  });
});

describe('Undo of Priority ›', () => {
  const lastText = () => useToasts.getState().toasts.at(-1)?.message;

  it('puts the old priority back while the trigger still has the one it set', async () => {
    const ci = trigger({ priority: 'normal' });
    await changePriority(ci, 'high');
    useTriggers.setState({ triggers: [{ ...ci, priority: 'high' }] });
    const mark = calls.length;
    await undoLast();
    expect(sent(mark).map((c) => [c.method, c.params])).toEqual([['triggers.setPriority', { id: 'ci', priority: 'normal' }]]);
  });

  it('does nothing when the priority changed again since, and says so', async () => {
    const ci = trigger({ priority: 'normal' });
    await changePriority(ci, 'high');
    useTriggers.setState({ triggers: [{ ...ci, priority: 'low' }] });
    const undo = useToasts.getState().toasts.at(-1)!.undo!;
    const mark = calls.length;
    undo();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sent(mark)).toEqual([]);
    expect(lastText()).toBe('It changed since. Use History… to go back.');
  });

  it('does nothing for a trigger that was deleted, and says so', async () => {
    const ci = trigger({ priority: 'normal' });
    await changePriority(ci, 'low');
    useTriggers.setState({ triggers: [] });
    const undo = useToasts.getState().toasts.at(-1)!.undo!;
    const mark = calls.length;
    undo();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sent(mark)).toEqual([]);
    expect(lastText()).toBe('It was deleted.');
  });
});

describe('a Resume under a switch that stays off', () => {
  it('says in its one toast that what was skipped stays skipped, beside Undo', async () => {
    const ci = trigger({ paused: true });
    useTriggers.setState({ triggers: [ci], projectSwitches: [{ root: ACME, switch: OFF }], settings: { ...DEFAULT_TRIGGER_SETTINGS, whenOnAgain: 'skip' } });
    const done = resumeTriggers([ci], { announce: true });
    (await dialog('projectOff')).resolve('only');
    expect(await done).toBe(true);
    const toasts = useToasts.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]!.data?.['data-triggers-quiet-toast']).toBe(true);
    expect(toasts[0]!.body).toBe('Undo pauses it again. What was skipped stays skipped.');
    expect(toasts[0]!.actions?.some((a) => a.label === 'Undo')).toBe(true);
  });

  it('says nothing of it when nothing was skipped', async () => {
    const ci = trigger({ paused: true });
    useTriggers.setState({ triggers: [ci], projectSwitches: [{ root: ACME, switch: OFF }], settings: { ...DEFAULT_TRIGGER_SETTINGS, whenOnAgain: 'start' } });
    const done = resumeTriggers([ci], { announce: true });
    (await dialog('projectOff')).resolve('only');
    await done;
    expect(useToasts.getState().toasts.at(-1)!.body).toBeUndefined();
  });
});

describe('Undo of a save', () => {
  // A whole trigger, as the engine makes one: an Undo saves all its fields.
  const full = (over: Partial<Trigger>): Trigger => ({ ...TriggerSchema.parse({ id: 'ci', projectRoot: ACME, name: 'CI', source: { kind: 'ci' }, prompt: 'x', createdAt: 1, updatedAt: 1 }), ...over });
  const before = full({ prompt: 'Old', updatedAt: 100 });
  const saved = full({ prompt: 'New', updatedAt: 200 });

  it('sends the time of the trigger it checked, so the engine can refuse it', async () => {
    storedUpdatedAt = 200;
    useTriggers.setState({ triggers: [saved] });
    const mark = calls.length;
    putBack(before, saved);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sent(mark).map((c) => [c.method, c.params.expectedUpdatedAt, (c.params.trigger as Trigger).prompt])).toEqual([['triggers.save', 200, 'Old']]);
    expect(useToasts.getState().toasts).toEqual([]);
  });

  it('says it changed since when another save came in between (CONFLICT)', async () => {
    // The store hasn't heard of the save the engine took a moment ago.
    storedUpdatedAt = 300;
    useTriggers.setState({ triggers: [saved] });
    putBack(before, saved);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(useToasts.getState().toasts.at(-1)?.message).toBe('It changed since. Use History… to go back.');
  });
});
