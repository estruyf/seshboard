import { describe, expect, it } from 'vitest';
import { activeSectionOf, companionStatusLine, dayWord, instructionsLine } from './companionSettingsLayout.ts';

describe('activeSectionOf', () => {
  it('fills the last section whose top passed the line under the index', () => {
    expect(activeSectionOf([0, 400, 900, 1400], 50, false)).toBe(0);
    expect(activeSectionOf([0, 400, 900, 1400], 420, false)).toBe(1);
    expect(activeSectionOf([0, 400, 900, 1400], 1000, false)).toBe(2);
  });
  it('fills the last one at the end of the page, even when it never reaches the line', () => {
    expect(activeSectionOf([0, 400, 900, 1400], 1000, true)).toBe(3);
  });
  it('fills the first before any section reached the line, and none without sections', () => {
    expect(activeSectionOf([120, 400], 50, false)).toBe(0);
    expect(activeSectionOf([], 50, false)).toBe(-1);
  });
});

describe('companionStatusLine', () => {
  it('reads state, jobs, mode and the next brief', () => {
    expect(companionStatusLine({ state: 'working', paused: false, jobs: 3, mode: 'Proactive', next: 'next brief tomorrow 08:30' })).toBe('Working · 3 jobs · Proactive · next brief tomorrow 08:30');
  });
  it('says Paused first and leaves out what it lacks', () => {
    expect(companionStatusLine({ state: 'working', paused: true, jobs: 1 })).toBe('Paused · 1 job');
    expect(companionStatusLine({ state: 'idle', paused: false, jobs: 0, mode: 'On demand' })).toBe('Asleep · On demand');
  });
});

describe('instructionsLine', () => {
  it('counts characters and says when they changed', () => {
    expect(instructionsLine('x'.repeat(1240), 5, () => 'Monday')).toBe('1,240 characters · updated Monday');
    expect(instructionsLine('  ', null, () => 'never')).toBe('No instructions yet');
    expect(instructionsLine('abc', null, () => 'never')).toBe('3 characters');
  });
});

describe('dayWord', () => {
  it('says today, yesterday, a weekday, then a date', () => {
    const now = new Date(2026, 11, 11, 12).getTime();
    expect(dayWord(now - 3_600_000, now)).toBe('today');
    expect(dayWord(new Date(2026, 11, 10, 9).getTime(), now)).toBe('yesterday');
    expect(dayWord(new Date(2026, 11, 7, 9).getTime(), now)).toBe('Monday');
    expect(dayWord(new Date(2026, 10, 3, 9).getTime(), now)).toBe('3 Nov');
  });
});
