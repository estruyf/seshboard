import { describe, expect, it } from 'vitest';
import { CHAT_REMINDER_MS, chatReminder, ChatTurns, chatWaitArgs } from './chatTurns.ts';

describe('ChatTurns', () => {
  it('is due once a turn has worked for a minute, once per turn', () => {
    let now = 0;
    const turns = new ChatTurns(() => now);
    expect(turns.takeReminder('s')).toBe(false);
    turns.state('s', 'running');
    now = CHAT_REMINDER_MS - 1;
    // Said again while it works (its context, a step): the turn goes on.
    turns.state('s', 'running');
    expect(turns.takeReminder('s')).toBe(false);
    now = CHAT_REMINDER_MS;
    expect(turns.takeReminder('s')).toBe(true);
    now *= 3;
    expect(turns.takeReminder('s')).toBe(false);
    turns.state('s', 'idle');
    turns.state('s', 'running');
    now += CHAT_REMINDER_MS;
    expect(turns.takeReminder('s')).toBe(true);
  });

  it('leaves out the time it waits for you', () => {
    let now = 0;
    const turns = new ChatTurns(() => now);
    turns.state('s', 'running');
    now = 40_000;
    turns.state('s', 'needs-you');
    now = 600_000;
    expect(turns.takeReminder('s')).toBe(false);
    turns.state('s', 'running');
    now += 19_000;
    expect(turns.takeReminder('s')).toBe(false);
    now += 1_000;
    expect(turns.takeReminder('s')).toBe(true);
  });

  it('starts anew when a turn ends and the next message goes at once', () => {
    let now = 0;
    const turns = new ChatTurns(() => now);
    turns.state('s', 'running');
    now = 59_000;
    turns.ended('s');
    turns.state('s', 'running');
    now = 61_000;
    expect(turns.takeReminder('s')).toBe(false);
  });
});

it('says nothing of sessions to one that works in its chat', () => {
  expect(chatReminder(false)).toContain('start_session');
  expect(chatReminder(true)).not.toMatch(/session/i);
});

it('keeps a shorter wait, and cuts a longer one', () => {
  expect(chatWaitArgs({ session: 's', timeout_minutes: 45 })).toEqual({ session: 's', timeout_minutes: 2 });
  expect(chatWaitArgs({ session: 's' })).toEqual({ session: 's', timeout_minutes: 2 });
  expect(chatWaitArgs({ session: 's', timeout_minutes: 1 })).toEqual({ session: 's', timeout_minutes: 1 });
});
