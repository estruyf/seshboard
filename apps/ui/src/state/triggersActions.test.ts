import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Trigger, TriggerLookResult } from '@seshboard/protocol/client';

// The flows talk to the engine through `engineConnection`: a fake client answers here and records each call.
const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
const lookOf = new Map<string, TriggerLookResult>();
const client = {
  call: async (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    if (method === 'triggers.look') {
      const scope = params.scope as { kind: string; id?: string; root?: string };
      return lookOf.get(scope.kind === 'trigger' ? `trigger:${scope.id}` : scope.kind === 'project' ? `project:${scope.root}` : 'all') ?? none();
    }
    if (method === 'triggers.setSwitch') return { switch: { on: params.on as boolean, offSince: null, offUntil: null } };
    return {};
  },
};
vi.mock('../engine/connection.ts', () => ({ engineConnection: { getSnapshot: () => ({ status: 'connected', client, generation: 1 }), subscribe: () => () => {} } }));
vi.mock('../engine/useEngine.ts', () => ({ useEngineConnection: () => ({ status: 'connected', client, generation: 1 }) }));

const { resumeTriggers } = await import('./triggersActions.ts');
const { useTriggers } = await import('./triggersStore.ts');
const { useTriggersFlow } = await import('./triggersFlowStore.ts');
const { DEFAULT_TRIGGER_SETTINGS } = await import('./triggerSwitches.ts');

const none = (): TriggerLookResult => ({ offForMs: 0, issues: 0, prs: 0, runs: 0, waiting: 0, ownChoice: 0, complete: true });
const ACME = '/dev/acme';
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

beforeEach(() => {
  calls.length = 0;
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
