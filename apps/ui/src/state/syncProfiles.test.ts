import { describe, expect, it } from 'vitest';
import type { SyncProfilesInfo } from '@seshboard/protocol/client';
import { firstPicks, matchOptions, otherAccount, picksToNames, profileTable, targetOf, usesLines } from './syncProfiles.ts';

const profile = (profileId: string, name: string, sharedId: string | null, account: string | null = null, open = false) => ({ profileId, tool: 'claude' as const, name, folder: `~/.claude-${name.toLowerCase()}`, sharedId, open, account });
const device = (id: string, thisDevice: boolean, profiles: ReturnType<typeof profile>[], reports = true) => ({ id, name: id, thisDevice, lastSyncedAt: 0, reports, profiles });
const shared = (id: string, name: string) => ({ tool: 'claude' as const, id, name, items: 3 });

/** The office: one folder, called Personal, with the work account. */
const office = (over: Partial<SyncProfilesInfo> = {}): SyncProfilesInfo => ({
  shared: [shared('personal', 'Personal'), shared('work', 'Work')],
  devices: [device('Office', true, [profile('default', 'Personal', null, 'job@x', true)]), device('Mac', false, [profile('', 'Personal', 'personal', 'Another account'), profile('', 'Day job', 'work', 'job@x')]), device('Old', false, [], false)],
  suggestions: [{ profileId: 'default', sharedId: 'work', name: 'Work', why: 'account', device: 'Mac' }],
  accounts: [],
  ...over,
});

describe('the table of profiles', () => {
  it('has a row per shared profile, a cell per device, and this device’s without a match apart', () => {
    const { rows, loose } = profileTable(office());
    expect(rows.map((r) => [r.shared.name, r.cells.map((c) => c.map((p) => p.name))])).toEqual([
      ['Personal', [[], ['Personal'], []]],
      ['Work', [[], ['Day job'], []]],
    ]);
    expect(loose.map((p) => p.name)).toEqual(['Personal']);
  });

  it('offers the shared profiles of the tool, off where another profile here has one', () => {
    const info = office({ devices: [device('Mac', true, [profile('a', 'Personal', 'personal'), profile('b', 'Job', null)])] });
    expect(matchOptions(info, info.devices[0]!.profiles[1]!).map((o) => [o.value, o.disabled ?? false, o.hint])).toEqual([
      ['shared:personal', true, 'Personal here'],
      ['shared:work', false, undefined],
      ['new', false, undefined],
      ['none', false, undefined],
    ]);
  });

  it('says when a shared profile is another account elsewhere', () => {
    const info = office();
    const mine = info.devices[0]!.profiles[0]!;
    expect(otherAccount(info, mine, 'personal')).toBe('Signed in to another account than Personal on Mac');
    expect(otherAccount(info, mine, 'work')).toBeNull();
    expect(otherAccount(info, { ...mine, account: null }, 'personal')).toBeNull();
  });
});

describe('joining', () => {
  it('picks by account before name, and never the name of another account', () => {
    expect(firstPicks(office())).toEqual({ default: { pick: 'shared:work', name: 'Personal' } });
    const none = office({ suggestions: [] });
    expect(firstPicks(none)).toEqual({ default: { pick: '', name: 'Personal' } });
    expect(picksToNames(none, firstPicks(none)).problem).toBe('Pick what Personal is.');
  });

  it('keeps what was picked before, and starts a new shared profile for a name the sync doesn’t have', () => {
    const info = office({ suggestions: [], devices: [device('Office', true, [profile('a', 'Job', 'work'), profile('b', 'Side', null, null, true), profile('c', 'Gone', null)])] });
    const picks = firstPicks(info);
    expect(picks).toEqual({ a: { pick: 'shared:work', name: 'Job' }, b: { pick: 'new', name: 'Side' }, c: { pick: 'none', name: 'Gone' } });
    expect(picksToNames(info, picks)).toEqual({ names: { a: 'Work', b: 'Side', c: null }, problem: null });
    expect(picksToNames(info, { ...picks, b: { pick: 'shared:work', name: '' } }).problem).toBe('Job and Side can’t both be Work.');
    expect(picksToNames(info, { ...picks, b: { pick: 'new', name: 'personal ' } }).problem).toBe('Personal is a shared profile already. Pick it from the list.');
    expect(picksToNames(info, { ...picks, b: { pick: 'new', name: ' ' } }).problem).toBe('Name the new shared profile for Side.');
  });
});

describe('a new match', () => {
  it('says what it does to the schedules and triggers', () => {
    expect(usesLines({ follow: ['A'], stay: ['B'], arrive: ['C', 'D', 'E', 'F'] }, 'Personal', 'Personal', 'Work')).toEqual([
      'Keep running with Personal: A.',
      'Set up on another device with Personal, so they wait here until it is matched: B.',
      'Waited for Work, and run with Personal from now on: C, D, E and 1 more.',
    ]);
    expect(usesLines({ follow: [], stay: [], arrive: [] }, 'P', null, null)).toEqual([]);
  });

  it('is a target the engine takes', () => {
    expect(targetOf(office(), 'claude', 'shared:work', '')).toEqual({ kind: 'shared', name: 'Work' });
    expect(targetOf(office(), 'claude', 'new', '  Mine ')).toEqual({ kind: 'new', name: 'Mine' });
    expect(targetOf(office(), 'claude', 'new', ' ')).toBeNull();
    expect(targetOf(office(), 'claude', 'none', '')).toEqual({ kind: 'none' });
    expect(targetOf(office(), 'codex', 'shared:work', '')).toBeNull();
  });
});
