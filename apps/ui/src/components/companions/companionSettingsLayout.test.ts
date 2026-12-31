import { describe, expect, it } from 'vitest';
import { defaultWork } from '@seshboard/protocol/client';
import { activeSectionOf, companionStatusLine, dayWord, instructionsLine, offLine, SETTINGS_SECTIONS } from './companionSettingsLayout.ts';

describe('activeSectionOf', () => {
  it('fills the last section whose top passed the line under the index', () => {
    expect(activeSectionOf([0, 400, 900, 1400], 50, false)).toBe(0);
    expect(activeSectionOf([0, 400, 900, 1400], 420, false)).toBe(1);
    expect(activeSectionOf([0, 400, 900, 1400], 1000, false)).toBe(2);
  });
  it('fills the last one at the end of the page, even when it never reaches the line', () => {
    expect(activeSectionOf([0, 400, 900, 1400], 1000, true)).toBe(3);
  });
  it('keeps the pill you clicked at the end of the page, while its section can’t reach the line', () => {
    expect(activeSectionOf([0, 400, 900, 1400], 450, true, 2)).toBe(2);
    expect(activeSectionOf([0, 400, 900, 1400], 450, true, 3)).toBe(3);
    // One scrolled past, or none clicked: the last one.
    expect(activeSectionOf([0, 400, 900, 1400], 1000, true, 0)).toBe(3);
    expect(activeSectionOf([0, 400, 900, 1400], 450, false, 3)).toBe(1);
  });
  it('fills the first before any section reached the line, and none without sections', () => {
    expect(activeSectionOf([120, 400], 50, false)).toBe(0);
    expect(activeSectionOf([], 50, false)).toBe(-1);
  });
});

describe('the sections', () => {
  it('puts Limits after Duties, apart from How it works', () => {
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual(['who', 'where', 'may', 'how', 'duties', 'limits']);
  });
});

describe('offLine', () => {
  const { events } = defaultWork();
  it('says what On demand leaves off, and what turns it on', () => {
    const none = Object.fromEntries(Object.entries(events).map(([k, v]) => [k, { ...v, on: false }])) as typeof events;
    const { brief } = defaultWork();
    expect(offLine({ brief, events: none })).toBe('The brief and events are off. Check in or Proactive turns them on: a brief weekdays at 08:30 and no events.');
    const [first] = Object.keys(none) as Array<keyof typeof none>;
    expect(offLine({ brief, events: { ...none, [first!]: { ...none[first!], on: true } } })).toContain('and 1 event.');
  });
});

describe('companionStatusLine', () => {
  it('reads state, jobs, mode and the next brief', () => {
    expect(companionStatusLine({ state: 'working', paused: false, jobs: 3, mode: 'Proactive', next: 'next brief tomorrow 08:30' })).toBe('Working · 3 jobs · Proactive · next brief tomorrow 08:30');
  });
  it('says Paused first and leaves out what it lacks', () => {
    expect(companionStatusLine({ state: 'working', paused: true, jobs: 1 })).toBe('Paused · 1 job');
    expect(companionStatusLine({ state: 'idle', paused: false, jobs: 0, mode: 'On demand' })).toBe('Idle · On demand');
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
