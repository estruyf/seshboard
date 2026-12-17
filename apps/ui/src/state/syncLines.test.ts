import { describe, expect, it } from 'vitest';
import type { SyncLineDevice, SyncLinesInfo, SyncLinesShared } from '@seshboard/protocol/client';
import { asksBack, backRows, copyable, firstBack, goingShared, firstJoin, joinModes, joinOptions, lineNames, modeText } from './syncLines.ts';

const PREFS = 'seshboard:preferences';
const device = (over: Partial<SyncLineDevice> & { id: string }): SyncLineDevice => ({ name: over.id, thisDevice: false, listed: true, modes: {}, own: {}, ...over });
const own = { items: 1, at: 5 };
const info = (devices: SyncLineDevice[], mode: 'shared' | 'own' | 'off' = 'shared'): SyncLinesInfo => ({
  lines: [{ key: PREFS, label: 'Preferences', count: 1, mode, suggest: null }, { key: 'memory', label: 'Personal memory', count: 3, mode, suggest: null }],
  devices,
  offer: [],
});
const change = (over: Partial<SyncLinesShared['lines'][number]> = {}, reached = true): SyncLinesShared => ({ reached, lines: [{ key: 'memory', replaced: [], removed: [], added: [], sent: [], ...over }] });
const item = (name: string) => ({ id: name, name });

describe('Shared, Own or Off', () => {
  it('says how a device syncs a line, and that an older or newer one doesn’t say', () => {
    expect(modeText(device({ id: 'a', modes: { [PREFS]: 'own' } }), PREFS)).toBe('Own');
    expect(modeText(device({ id: 'a', modes: { [PREFS]: 'group' } }), PREFS)).toBeNull();
    expect(modeText(device({ id: 'a', modes: null }), PREFS)).toBeNull();
  });

  it('offers to copy what another device uses as its own, and what this one kept from before', () => {
    const mac = device({ id: 'mac', modes: { [PREFS]: 'own', memory: 'shared' }, own: { [PREFS]: own, memory: own } });
    const gone = device({ id: 'gone', listed: false, modes: null, own: { memory: own } });
    const here = device({ id: 'here', thisDevice: true, own: { memory: own } });
    expect(copyable(info([]), mac).map((l) => l.key)).toEqual([PREFS]);
    expect(copyable(info([]), gone).map((l) => l.key)).toEqual(['memory']);
    expect(copyable(info([]), here).map((l) => l.key)).toEqual(['memory']);
    expect(copyable(info([], 'own'), here)).toEqual([]);
  });

  it('asks which version wins only for a line that goes Shared and changes something', () => {
    expect(goingShared([{ key: PREFS, mode: 'own' }, { key: 'memory', mode: 'shared' }, { key: 'claude:skills' }], { [PREFS]: 'shared', memory: 'shared', 'claude:skills': 'shared' })).toEqual([PREFS]);
    expect(asksBack(change({ added: [item('A')] }))).toBe(false);
    expect(asksBack(change({}, false))).toBe(true);
    expect(asksBack(change({ sent: [item('A')] }))).toBe(true);
    // What would leave this device or reach the others is never picked for you.
    expect(firstBack(change({ sent: [item('A')] }))).toBeNull();
    expect(firstBack(change({ replaced: [{ ...item('A'), pause: null }] }))).toBe('replace');
  });

  it('says what each choice does, by name', () => {
    const c = change({ replaced: [{ ...item('A'), pause: 'resumed' }, { ...item('B'), pause: null }], removed: [item('C')], added: [item('D')], sent: [item('E')] });
    expect(backRows(c, 'replace').map((r) => [r.title, r.names])).toEqual([
      ['2 items here take the shared version', 'A (paused here, on in the sync), B'],
      ['1 item deleted on another device leaves this one', 'C'],
      ['1 item comes here from the sync', 'D'],
      ['1 item only here leaves this device', 'E'],
    ]);
    expect(backRows(c, 'merge').at(-1)!.title).toBe('1 item only here goes to your other devices');
    expect(backRows(c, 'mine')[0]!.title).toBe('2 items here replace the shared version');
  });

  it('joining can share, keep its own, or copy another device’s own', () => {
    const mac = device({ id: 'mac', name: 'Mac', modes: { [PREFS]: 'own' }, own: { [PREFS]: own } });
    const join = info([device({ id: 'here', thisDevice: true }), mac, device({ id: 'pc' })]);
    expect(joinOptions(join).map((o) => [o.value, o.hint])).toEqual([['shared', undefined], ['own', undefined], ['copy:mac', 'Preferences']]);
    expect(joinModes(join, 'copy:mac')).toEqual({ modes: { [PREFS]: 'own', memory: 'shared' }, copy: { deviceId: 'mac', lines: [PREFS] } });
    expect(joinModes(join, 'own').modes).toEqual({ [PREFS]: 'own', memory: 'own' });
    expect(lineNames(join, [PREFS, 'memory'])).toBe('Preferences and Personal memory');
  });

  it('keeps what a device that synced before had chosen, unless you pick another', () => {
    const again = info([device({ id: 'me', thisDevice: true })], 'off');
    expect(firstJoin(info([]))).toBe('shared');
    expect(firstJoin(again)).toBe('before');
    expect(joinOptions(again)[0]!.value).toBe('before');
    expect(joinModes(again, 'before')).toEqual({ modes: { [PREFS]: 'off', memory: 'off' }, copy: null });
    expect(joinModes(again, 'shared').modes).toEqual({ [PREFS]: 'shared', memory: 'shared' });
  });
});
