import { describe, expect, it } from 'vitest';
import { answerSuggestion, lookHold, lookPrompt, lookScheduleLine, nextLook, readLookSchedule, suggestionNote, suggestionRefusal } from './companionLook.ts';
import { toolsFor } from './seshboardTools.ts';

const HOUR = 3_600_000;

describe('the background look', () => {
  it('is off unless set, and is due every few hours or at the rule’s next time after the last look', () => {
    expect(readLookSchedule(null)).toEqual({ kind: 'off' });
    expect(readLookSchedule({ kind: 'every', hours: 999 })).toEqual({ kind: 'off' });
    expect(nextLook({ kind: 'off' }, null, 0)).toBeNull();
    expect(nextLook({ kind: 'every', hours: 4 }, null, 1_000)).toBe(1_000 + 4 * HOUR);
    expect(nextLook({ kind: 'every', hours: 4 }, 5_000, 1_000)).toBe(5_000 + 4 * HOUR);
    const last = new Date(2026, 11, 7, 9, 0).getTime(); // a Monday, after 08:00
    const next = new Date(nextLook({ kind: 'at', rule: { kind: 'weekdays', time: '08:00' } }, last, 0)!);
    expect([next.getDate(), next.getHours(), next.getMinutes()]).toEqual([8, 8, 0]);
    expect(lookScheduleLine({ kind: 'at', rule: { kind: 'weekly', days: [1, 3], time: '07:30' } })).toBe('Mon, Wed at 07:30');
    expect(lookScheduleLine({ kind: 'every', hours: 1 })).toBe('Every hour');
  });

  it('never runs while paused, under Do not disturb or at a usage limit', () => {
    const free = { paused: false, dnd: false, limited: false, hasSession: true, running: false };
    expect(lookHold(free)).toBeNull();
    expect(lookHold({ ...free, paused: true })).toContain('paused');
    expect(lookHold({ ...free, dnd: true })).toContain('Do not disturb');
    expect(lookHold({ ...free, limited: true })).toContain('usage limit');
  });

  it('lists only reading tools besides suggest, write_notes and notify_me, and tells the look what not to repeat', () => {
    const { tools } = toolsFor('look');
    expect(tools).toContain('suggest');
    for (const writes of ['start_session', 'start_orchestrator', 'message_session', 'save_pipeline', 'run_action', 'delete']) expect(tools).not.toContain(writes);
    expect(lookPrompt({ name: 'Nova', projects: ['app'], never: ['Rewrite it in Rust'], recent: [] })).toContain('- Rewrite it in Rust');
  });
});

describe('suggestions', () => {
  it('move from new only, once', () => {
    expect(answerSuggestion('new', 'start')).toBe('started');
    expect(answerSuggestion('new', 'never')).toBe('never');
    expect(answerSuggestion('new', 'not-now')).toBe('not-now');
    expect(answerSuggestion('started', 'never')).toBeNull();
  });

  it('never come back after Never, nor twice while new', () => {
    const existing = [{ text: 'Rewrite it in Rust.', state: 'never' as const }, { text: 'Fix the CI', state: 'new' as const }, { text: 'Bump deps', state: 'not-now' as const }];
    expect(suggestionRefusal('rewrite it in rust', existing)).toContain('Never');
    expect(suggestionRefusal('Fix the CI!', existing)).toContain('already waiting');
    expect(suggestionRefusal('Bump deps', existing)).toBeNull();
    expect(suggestionRefusal('  ', existing)).toContain('needs a text');
  });

  it('say your answer in its notes', () => {
    expect(suggestionNote('never', 'Rewrite it\nin Rust', 'app', Date.UTC(2026, 11, 5))).toBe('- 2026-12-05: the user said Never for the suggestion in app: Rewrite it in Rust');
  });
});
