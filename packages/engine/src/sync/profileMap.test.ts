import { describe, expect, it } from 'vitest';
import { deviceProfileRef, oldProfileRef, sharedProfileRef } from '@seshboard/protocol';
import { accountTag, profileIn, profileOfEntry, profileOut, profileWriter, settleMatches, shownFolder, withProfile, type DeviceProfile, type LocalProfile, type MapView } from './profileMap.ts';

const local = (profileId: string, name: string, shared: string | null | undefined = name): LocalProfile => ({ profileId, tool: 'claude', name, shared });
/** A profile nobody matched yet. */
const open = (profileId: string, name: string): LocalProfile => ({ profileId, tool: 'claude', name, shared: undefined });
const entry = (profileId: string, shared: string | null): DeviceProfile => ({ tool: 'claude', profileId, localName: 'x', folder: '~/.claude', shared, account: null });
const PERSONAL = sharedProfileRef('claude', 'personal');
const WORK = sharedProfileRef('claude', 'work');

/** The user's own setup: on the Mac ~/.claude is Personal; on the work computer ~/.claude is the work account. */
const mac = (others: MapView['others'] = []): MapView => ({ deviceId: 'mac', local: [local('default', 'Personal'), local('w1', 'Work')], others, past: {} });
const office = (others: MapView['others'] = [], shared: string | null | undefined = 'Work'): MapView => ({ deviceId: 'office', local: [local('default', 'Personal', shared)], others, past: {} });
const macRecord = { id: 'mac', profiles: [entry('default', 'Personal'), entry('w1', 'Work')] };

describe('profiles in synced items', () => {
  it('a profile goes out as the shared one, and comes in as this device’s own, whatever its folder', () => {
    expect(profileOut('w1', mac())).toBe(WORK);
    expect(profileIn(WORK, office(), null)).toBe('default');
    expect(profileOut('default', office())).toBe(WORK);
    expect(profileIn(WORK, mac(), null)).toBe('w1');
  });

  it('without a match the reference stays, and goes back out as it came', () => {
    const here = profileIn(PERSONAL, office(), null);
    expect(here).toBe(PERSONAL);
    expect(profileOut(here, office())).toBe(PERSONAL);
  });

  it('a profile that doesn’t sync names its device, and only that device knows it', () => {
    const out = profileOut('default', office([], null));
    expect(out).toBe(deviceProfileRef('office', 'default'));
    expect(profileIn(out, office([], null), null)).toBe('default');
    expect(profileIn(out, mac(), null)).toBe(out);
  });

  it('an old id goes by the device that wrote it: its map when it has one, else it waits and goes out unchanged', () => {
    // `default` from the Mac is its Personal, never this computer's own built-in profile.
    expect(profileIn('default', office([macRecord]), 'mac')).toBe(PERSONAL);
    expect(profileIn('w1', office([macRecord]), 'mac')).toBe('default');
    // The Mac still has an older Seshboard.
    const waits = profileIn('default', office([{ id: 'mac', profiles: null }]), 'mac');
    expect(waits).toBe(oldProfileRef('mac', 'default'));
    expect(profileOut(waits, office())).toBe('default');
    // Once the Mac has the map, the same reference is settled.
    expect(profileIn(waits, office([macRecord]), null)).toBe(PERSONAL);
    // This device's own.
    expect(profileIn('default', office([macRecord]), 'office')).toBe('default');
  });

  it('an old default nobody can place is only taken when it means the same everywhere', () => {
    expect(profileIn('default', mac([{ id: 'b', profiles: [entry('default', 'personal')] }]), null)).toBe('default');
    expect(profileIn('default', mac([{ id: 'b', profiles: [entry('default', 'Work')] }]), null)).toBe(oldProfileRef(null, 'default'));
    expect(profileIn('default', mac([{ id: 'b', profiles: null }]), null)).toBe(oldProfileRef(null, 'default'));
  });

  it('a profile removed here still goes out as what it stood for', () => {
    const view: MapView = { ...mac(), past: { gone: WORK } };
    expect(profileOut('gone', view)).toBe(WORK);
    expect(profileIn('gone', view, 'mac')).toBe('w1');
  });

  it('finds and replaces the profile in each kind of entry', () => {
    expect(profileOfEntry('schedule', { draft: { profileId: 'a' } })).toBe('a');
    expect(profileOfEntry('later', { profileId: null })).toBeNull();
    expect(profileOfEntry('preferences', { helperModel: null })).toBeNull();
    expect(profileOfEntry('pipeline', { profileId: 'a' })).toBeNull();
    expect(withProfile('trigger', { name: 't', draft: { model: 'opus', profileId: 'a' } }, () => 'b')).toEqual({ name: 't', draft: { model: 'opus', profileId: 'b' } });
    const same = { draft: { profileId: 'a' } };
    expect(withProfile('schedule', same, (id) => id)).toBe(same);
  });

  it('the writer of a profile is the one who first gave the item this one', () => {
    const v = (version: string, deviceId: string, profile: string | null, parent?: string) => ({ version, deviceId, profile, ...(parent ? { parent } : {}) });
    expect(profileWriter('default', [v('3', 'b', 'default', '2'), v('2', 'a', 'default', '1'), v('1', 'c', 'x')], false)).toBe('a');
    expect(profileWriter('default', [v('1', 'a', 'default')], false)).toBe('a');
    // Older versions are gone: not known.
    expect(profileWriter('default', [v('9', 'b', 'default', '8')], false)).toBeNull();
  });
});

describe('settling the matches', () => {
  it('the first time every profile keeps the name it synced as; two with one name leave the second to you', () => {
    expect(settleMatches([open('default', 'Personal'), open('w', 'Work'), local('x', 'Old', 'Renamed')], [{ tool: 'claude', id: 'work' }], true)).toEqual({ default: 'Personal', w: 'Work' });
    expect(settleMatches([open('a', 'Work'), open('b', 'work ')], [], true)).toEqual({ a: 'Work' });
  });

  it('a profile added later is never matched by its name alone', () => {
    expect(settleMatches([open('n', 'Work')], [{ tool: 'claude', id: 'work' }], false)).toEqual({});
    expect(settleMatches([open('n', 'Client')], [{ tool: 'claude', id: 'work' }, { tool: 'codex', id: 'client' }], false)).toEqual({ n: 'Client' });
  });
});

describe('what the record says about a profile', () => {
  it('the account tag matches for one account only, and never comes from an email without encryption', () => {
    const uuid = '5b1e8a52-8c9f-4f5c-9d46-1d2f3a4b5c6d';
    const tag = accountTag('claude', { uuid, organization: 'o1', weak: 'me@example.com' }, null);
    expect(tag).toBe(accountTag('claude', { uuid, organization: 'o1', weak: 'other@example.com' }, null));
    expect(tag).not.toBe(accountTag('claude', { uuid, organization: 'o2' }, null));
    expect(tag).not.toBe(accountTag('claude', { uuid, organization: 'o1' }, Buffer.alloc(32, 1)));
    expect(accountTag('codex', { uuid: null, organization: null, weak: 'me@example.com' }, null)).toBeNull();
    const key = Buffer.alloc(32, 1);
    expect(accountTag('codex', { uuid: null, organization: null, weak: 'Me@example.com' }, key)).toBe(accountTag('codex', { uuid: null, organization: null, weak: 'me@example.com ' }, key));
  });

  it('a folder outside the home folder only shows its name', () => {
    expect(shownFolder('/Users/me/.claude-work', '/Users/me')).toBe('~/.claude-work');
    expect(shownFolder('C:\\Users\\me\\.claude', 'C:\\Users\\me')).toBe('~/.claude');
    expect(shownFolder('/Volumes/Secret client/claude', '/Users/me')).toBe('…/claude');
  });
});
