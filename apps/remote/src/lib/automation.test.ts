import { describe, expect, it } from 'vitest';
import type { RemoteTrigger } from '@seshboard/protocol/remote-client';
import { counts, schedulesLine, triggerRows, triggersLine } from './automation.ts';

const NOW = new Date(2026, 11, 1, 11, 0, 0).getTime();
const trigger = (over: Partial<RemoteTrigger> = {}): RemoteTrigger => ({ id: 't1', name: 'CI fails on main', project: 'Web', source: 'ci', paused: false, pausedReason: null, failures: 0, lastError: null, blockedUntil: null, held: null, ...over });
const ON = { on: true, offSince: null, offUntil: null };

describe('the phone page for triggers', () => {
  it('says why a trigger does not run, in the computer\'s words', () => {
    const rows = triggerRows([trigger({ id: 'a', held: 'all' }), trigger({ id: 'b', held: 'project' }), trigger({ id: 'c', paused: true }), trigger({ id: 'd', paused: true, pausedReason: 'gh is signed out.' }), trigger({ id: 'e' })], NOW);
    const why = Object.fromEntries(rows.map((r) => [r.id, r.why]));
    expect(why).toEqual({ a: 'Off: all triggers are off', b: 'Off: triggers of this project are off', c: 'Paused', d: 'Paused by Seshboard: gh is signed out', e: null });
  });

  it('says when a trigger outside its active hours checks again', () => {
    const [row] = triggerRows([trigger({ quietUntil: new Date(2026, 11, 1, 18, 0).getTime() })], NOW);
    expect(row).toMatchObject({ why: 'Quiet until 18:00', needsYou: false });
  });

  it('shows a trigger\'s own hours, read-only', () => {
    const [own, none, old] = triggerRows([trigger({ id: 'a', activeHours: { days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' } }), trigger({ id: 'b', activeHours: null }), trigger({ id: 'c' })], NOW);
    expect([own!.hours, none!.hours, old!.hours]).toEqual(['Active Mon to Fri, 09:00 to 18:00', null, null]);
  });

  it('says what is wrong with one that is not paused but fails', () => {
    const [row] = triggerRows([trigger({ failures: 2, lastError: 'gh: not found.' })], NOW);
    expect(row).toMatchObject({ why: 'The last 2 checks failed: gh: not found', needsYou: true });
  });

  it('puts what needs you first, then orders by project and name, and dims what a switch above holds', () => {
    const rows = triggerRows([trigger({ id: 'a', name: 'B', project: 'Web' }), trigger({ id: 'b', name: 'A', project: 'Api' }), trigger({ id: 'c', name: 'Z', project: 'Web', paused: true, pausedReason: 'gh is signed out' }), trigger({ id: 'd', name: 'C', project: 'Api', held: 'all' })], NOW);
    expect(rows.map((r) => r.id)).toEqual(['c', 'b', 'd', 'a']);
    expect(rows.find((r) => r.id === 'd')).toMatchObject({ held: true, paused: false });
    // A paused trigger under a switch that is off is paused, not dimmed: its own switch is what you set.
    expect(triggerRows([trigger({ paused: true, held: 'all' })], NOW)[0]).toMatchObject({ held: false, paused: true });
  });

  it('does not let the phone resume what an import paused', () => {
    const rows = triggerRows([trigger({ id: 'a', paused: true, pausedReason: 'Imported. Check it, then resume' }), trigger({ id: 'b', paused: true }), trigger({ id: 'c' })], NOW);
    expect(Object.fromEntries(rows.map((r) => [r.id, r.canResume]))).toEqual({ a: false, b: true, c: true });
  });

  it('counts and words the line under All triggers', () => {
    const list = [trigger({ id: 'a' }), trigger({ id: 'b' }), trigger({ id: 'c', paused: true }), trigger({ id: 'd', paused: true, pausedReason: 'gh is signed out' }), trigger({ id: 'e', held: 'project' })];
    expect(counts(list, NOW)).toEqual({ on: 2, paused: 2, off: 1, needsYou: 1 });
    expect(triggersLine({ triggers: list, triggersSwitch: ON }, NOW)).toBe('2 on · 2 paused · 1 off · 1 needs you');
    expect(triggersLine({ triggers: [], triggersSwitch: ON }, NOW)).toBe('No triggers yet');
    expect(triggersLine({ triggers: list, triggersSwitch: { on: false, offSince: 1, offUntil: new Date(2026, 11, 1, 14, 0).getTime() } }, NOW)).toBe('Off, back on at 14:00');
    expect(triggersLine({ triggers: list, triggersSwitch: { on: false, offSince: 1, offUntil: null } }, NOW)).toBe('Off, until you turn them on');
  });

  it('words the line under All schedules', () => {
    expect(schedulesLine({ schedules: 3, schedulesSwitch: ON }, NOW)).toBe('3 schedules');
    expect(schedulesLine({ schedules: 1, schedulesSwitch: ON }, NOW)).toBe('1 schedule');
    expect(schedulesLine({ schedules: 0, schedulesSwitch: ON }, NOW)).toBe('No schedules yet');
    expect(schedulesLine({ schedules: 3, schedulesSwitch: { on: false, offSince: 1, offUntil: new Date(2026, 11, 2, 8, 0).getTime() } }, NOW)).toBe('Off, back on tomorrow 08:00');
  });
});
