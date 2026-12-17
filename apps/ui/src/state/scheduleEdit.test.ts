import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LaterDraft, Schedule } from '@seshboard/protocol/client';

// Save talks to the engine through `engineConnection`: a fake client answers here and records each call.
const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
const client = {
  call: async (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    if (method === 'schedules.save') return { schedule: { ...schedule(), ...(params.schedule as object), updatedAt: 2 } };
    if (method === 'schedules.runNow') return { run: { scheduleId: params.id, name: 'X daily brief', result: 'started', sessionId: 'run-1', reason: null } };
    return {};
  },
};
vi.mock('../engine/connection.ts', () => ({ engineConnection: { getSnapshot: () => ({ status: 'connected', client, generation: 1 }), subscribe: () => () => {} } }));
vi.mock('../engine/useEngine.ts', () => ({ useEngineConnection: () => ({ status: 'connected', client, generation: 1 }) }));

const { editSavedMessage, sameScheduleDraft, scheduleChanged, scheduleEdit, timingOf } = await import('./scheduleEdit.ts');
const { saveEditedSchedule, useSchedules } = await import('./schedulesStore.ts');
const { useSessions } = await import('./sessionsStore.ts');
const { useToasts } = await import('./toastStore.ts');

/** This platform's absolute path. */
const SOCIAL = process.platform === 'win32' ? 'C:\\dev\\social-posts' : '/dev/social-posts';

function schedule(over: Partial<Schedule> = {}): Schedule {
  return {
    id: 'brief',
    name: 'X daily brief',
    runsOn: null,
    draft: { cwd: SOCIAL, prompt: 'Write the brief', attachments: [], typed: 'Write the brief', context: [], model: null, effort: null, permissionMode: 'default', workspace: 'current', baseRef: 'fresh', branch: null, profileId: null, autoStart: false },
    rule: { kind: 'weekdays', time: '08:00' },
    missed: 'run',
    paused: false,
    pausedReason: null,
    lastRun: null,
    runs: [],
    skippedRuns: [],
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}
/** What New session's box builds from the open schedule, before any change. */
const boxDraft = (over: Partial<LaterDraft> = {}): LaterDraft => ({ cwd: SOCIAL, prompt: 'Write the brief', attachments: [], typed: 'Write the brief', context: [], model: null, effort: null, permissionMode: 'default', workspace: 'current', baseRef: 'fresh', branch: null, profileId: null, ...over });

afterEach(() => {
  calls.splice(0);
  useToasts.setState({ toasts: [] });
});

describe('editing a schedule in New session', () => {
  it('opens New session with the schedule to edit, taken once', () => {
    const open = vi.spyOn(useSessions.getState(), 'openNewSession').mockImplementation(() => {});
    useSchedules.getState().edit(schedule());
    expect(open).toHaveBeenCalledOnce();
    expect(useSchedules.getState().take()).toMatchObject({ id: 'brief', draft: { permissionMode: 'default', prompt: 'Write the brief' } });
    expect(useSchedules.getState().take()).toBeNull();
    open.mockRestore();
  });

  it('sees no change when the box holds what the schedule runs, an agent’s draft without typed text included', () => {
    expect(scheduleChanged(schedule(), boxDraft(), timingOf(schedule()))).toBe(false);
    const fromAgent = schedule({ draft: { ...schedule().draft, typed: null } });
    expect(sameScheduleDraft(fromAgent.draft, boxDraft())).toBe(true);
  });

  it('sees every option the box shows as a change: prompt, project, profile, model, effort, mode, worktree, branch', () => {
    const changes: Partial<LaterDraft>[] = [
      { prompt: 'Write the brief, short', typed: 'Write the brief, short' },
      { cwd: process.platform === 'win32' ? 'C:\\dev\\web' : '/dev/web' },
      { profileId: 'work' },
      { model: 'sonnet' },
      { effort: 'high' },
      { permissionMode: 'auto' },
      { workspace: 'worktree' },
      { baseRef: 'head' },
      { branch: 'main' },
    ];
    for (const change of changes) expect(scheduleChanged(schedule(), boxDraft(change), timingOf(schedule())), JSON.stringify(change)).toBe(true);
  });

  it('sees a change of timing or name', () => {
    const timing = timingOf(schedule());
    expect(scheduleChanged(schedule(), boxDraft(), { ...timing, rule: { kind: 'daily', time: '12:00', repeatDuring: { everyMinutes: 120, until: '20:00' } } })).toBe(true);
    expect(scheduleChanged(schedule(), boxDraft(), { ...timing, missed: 'skip' })).toBe(true);
    expect(scheduleChanged(schedule(), boxDraft(), { ...timing, name: 'Morning brief' })).toBe(true);
    expect(scheduleChanged(schedule(), boxDraft(), { ...timing, name: ' X daily brief ' })).toBe(false);
  });

  it('saves the box and the timing on the same schedule, keeping its pause', () => {
    const paused = schedule({ paused: true });
    const save = scheduleEdit(paused, boxDraft({ permissionMode: 'auto' }), { ...timingOf(paused), rule: { kind: 'daily', time: '09:00' } });
    expect(save).toMatchObject({ id: 'brief', paused: true, name: 'X daily brief', rule: { kind: 'daily', time: '09:00' }, missed: 'run', draft: { permissionMode: 'auto', cwd: SOCIAL, autoStart: false } });
  });

  it('Save updates the schedule and starts nothing', async () => {
    await saveEditedSchedule(scheduleEdit(schedule(), boxDraft({ permissionMode: 'auto' }), timingOf(schedule())));
    expect(calls.map((c) => c.method)).toEqual(['schedules.save']);
    expect(calls[0]!.params.schedule).toMatchObject({ id: 'brief', draft: { permissionMode: 'auto' } });
    expect(useToasts.getState().toasts.at(-1)?.message).toMatch(/^Schedule saved\. Next: /);
  });

  it('Save and run now saves first, then runs it and opens its session', async () => {
    const select = vi.spyOn(useSessions.getState(), 'select').mockImplementation(() => {});
    await saveEditedSchedule(scheduleEdit(schedule(), boxDraft({ permissionMode: 'auto' }), timingOf(schedule())), { runNow: true });
    expect(calls.map((c) => c.method)).toEqual(['schedules.save', 'schedules.runNow']);
    expect(calls[1]!.params).toEqual({ id: 'brief' });
    expect(select).toHaveBeenCalledWith('run-1');
    select.mockRestore();
  });

  it('says a paused schedule stays paused', () => {
    expect(editSavedMessage(schedule({ paused: true }))).toBe('Schedule saved. It stays paused.');
  });
});

describe('Runs on in the editor', () => {
  it('counts as a change, and is sent only when it changed', () => {
    const mac = { kind: 'device' as const, id: 'mac', name: 'MacBook' };
    const saved = schedule({ runsOn: mac });
    const timing = timingOf(saved);
    expect(scheduleChanged(saved, saved.draft as never, { ...timing, runsOn: { ...mac, name: 'Renamed' } })).toBe(false);
    expect(scheduleEdit(saved, saved.draft as never, timing)).not.toHaveProperty('runsOn');
    const moved = { ...timing, runsOn: { kind: 'every' as const } };
    expect(scheduleChanged(saved, saved.draft as never, moved)).toBe(true);
    expect(scheduleEdit(saved, saved.draft as never, moved).runsOn).toEqual({ kind: 'every' });
  });
});
