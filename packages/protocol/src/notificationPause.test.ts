import { describe, expect, it } from 'vitest';
import { addPauseTime, DND_UNTIL_OFF, heldSummary, isPaused, NOTIFICATION_PAUSES, parsePauseTime, pauseLabel, pauseLeft, pauseUntil, untilTurnedOff } from './notificationPause.ts';

describe('Do not disturb', () => {
  const now = new Date(2026, 10, 2, 22, 30);
  it('ends after 30 minutes, 1 or 2 hours, the next morning at 8, or never', () => {
    expect(NOTIFICATION_PAUSES.map((p) => p.id)).toEqual(['30m', '1h', '2h', 'tomorrow', 'off']);
    expect(pauseUntil('30m', now)).toBe(now.getTime() + 30 * 60_000);
    expect(pauseUntil('1h', now)).toBe(now.getTime() + 3_600_000);
    expect(pauseUntil('2h', now)).toBe(now.getTime() + 2 * 3_600_000);
    expect(pauseUntil('tomorrow', now)).toBe(new Date(2026, 10, 3, 8).getTime());
    // Just after midnight, tomorrow is still the next day's morning.
    expect(pauseUntil('tomorrow', new Date(2026, 10, 3, 0, 15))).toBe(new Date(2026, 10, 4, 8).getTime());
    expect(pauseUntil('off', now)).toBe(DND_UNTIL_OFF);
    expect(untilTurnedOff(pauseUntil('off', now))).toBe(true);
    // It survives JSON, as preferences are saved.
    expect(JSON.parse(JSON.stringify({ at: DND_UNTIL_OFF })).at).toBe(DND_UNTIL_OFF);
    expect(Number.isFinite(new Date(DND_UNTIL_OFF).getTime())).toBe(true);
  });
  it('counts one that ended as off', () => {
    expect(isPaused(null, 5)).toBe(false);
    expect(isPaused(10, 5)).toBe(true);
    expect(isPaused(10, 10)).toBe(false);
    expect(isPaused(DND_UNTIL_OFF, now.getTime())).toBe(true);
  });
  it('adds time from its end while on, from now while off, and keeps "until you turn it off"', () => {
    const t = now.getTime();
    expect(addPauseTime(t + 10 * 60_000, 30, t)).toBe(t + 40 * 60_000);
    expect(addPauseTime(null, 30, t)).toBe(t + 30 * 60_000);
    expect(addPauseTime(t - 5_000, 60, t)).toBe(t + 60 * 60_000);
    expect(addPauseTime(DND_UNTIL_OFF, 60, t)).toBe(DND_UNTIL_OFF);
  });
  it('says how long it lasts', () => {
    const t = new Date(2026, 10, 2, 13, 0).getTime();
    expect(pauseLabel(null, t)).toBeNull();
    expect(pauseLabel(t - 1, t)).toBeNull();
    expect(pauseLabel(DND_UNTIL_OFF, t)).toBe('Until you turn it off');
    expect(pauseLabel(new Date(2026, 10, 2, 14, 30).getTime(), t)).toBe('Until 14:30');
    expect(pauseLabel(new Date(2026, 10, 3, 8, 0).getTime(), t)).toBe('Until tomorrow 08:00');
    expect(pauseLeft(t + 25 * 60_000, t)).toBe('25m');
    expect(pauseLeft(t + 70 * 60_000, t)).toBe('1h 10m');
    expect(pauseLeft(t + 120 * 60_000, t)).toBe('2h');
    expect(pauseLeft(t + 10_000, t)).toBe('1m');
    expect(pauseLeft(DND_UNTIL_OFF, t)).toBeNull();
    expect(pauseLeft(null, t)).toBeNull();
  });
  it('sums up what it held, or nothing', () => {
    expect(heldSummary({})).toBeNull();
    expect(heldSummary({ finished: 3, needsYou: 1 })).toBe('While Do not disturb was on: 3 finished, 1 needs you.');
    expect(heldSummary({ needsYou: 2, failed: 1, other: 1 })).toBe('While Do not disturb was on: 2 need you, 1 failed, 1 other notification.');
  });
  it('reads a custom end: a time of day or a length', () => {
    const at = new Date(2026, 10, 2, 13, 0);
    const t = at.getTime();
    expect(parsePauseTime('14:30', at)).toBe(new Date(2026, 10, 2, 14, 30).getTime());
    expect(parsePauseTime('9pm', at)).toBe(new Date(2026, 10, 2, 21, 0).getTime());
    expect(parsePauseTime('9:15 am', at)).toBe(new Date(2026, 10, 3, 9, 15).getTime());
    expect(parsePauseTime('12am', at)).toBe(new Date(2026, 10, 3, 0, 0).getTime());
    // A time that has passed today is tomorrow's.
    expect(parsePauseTime('08:00', at)).toBe(new Date(2026, 10, 3, 8, 0).getTime());
    expect(parsePauseTime('45m', at)).toBe(t + 45 * 60_000);
    expect(parsePauseTime('90 min', at)).toBe(t + 90 * 60_000);
    expect(parsePauseTime('1.5h', at)).toBe(t + 90 * 60_000);
    expect(parsePauseTime('2 hours', at)).toBe(t + 120 * 60_000);
    for (const text of ['', '2', 'soon', '25:00', '13pm', '0m', 'for 1 hour']) expect(parsePauseTime(text, at)).toBeNull();
  });
});
