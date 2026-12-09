import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, RAIL_COMPANION_SLOT, sanitizePreferences } from './bridge.ts';
import { pinToRail, unpinFromRail } from './companions.ts';
import { isRemotePinKey, railPinKeys, reconcileRemotePins, remotePinKey, remotePinsFor, remotePinSlot, sanitizeRemoteRailPins, splitPinKeys, type RemotePinComputer, type RemoteRailPin } from './railRemoteCompanions.ts';

const pin = (computerId: string, id: string, extra: Partial<RemoteRailPin> = {}): RemoteRailPin => ({ computerId, id, name: `C ${id}`, computerName: `pc ${computerId}`, appearance: 'face', body: 'blob', color: 'violet', ...extra });

describe('remote rail pins', () => {
  it('keys a pin by its computer and its companion, so two computers’ companions never collide', () => {
    const a = pin('pc-a', 'c-1');
    const b = pin('pc-b', 'c-1');
    expect(remotePinKey(a)).toBe('pc-a:c-1');
    expect(remotePinKey(a)).not.toBe(remotePinKey(b));
    expect(remotePinSlot(b)).toBe('@pc-b:c-1');
    expect(isRemotePinKey('pc-b:c-1')).toBe(true);
    expect(isRemotePinKey('c-1')).toBe(false);
    // Both forms are places the rail keeps in its order.
    expect(RAIL_COMPANION_SLOT.test('@c-1')).toBe(true);
    expect(RAIL_COMPANION_SLOT.test('@pc-b:c-1')).toBe(true);
    expect(RAIL_COMPANION_SLOT.test('@pc-b:c-1:x')).toBe(false);
  });

  it('persists through the preferences: sanitized, each once, three at most, a bad look made safe', () => {
    expect(DEFAULT_PREFERENCES.navRailRemoteCompanions).toEqual([]);
    const raw = [pin('pc-a', 'c-1'), pin('pc-a', 'c-1', { name: 'Dup' }), { computerId: 'bad id!', id: 'c', name: 'x' }, { computerId: 'pc-b', id: 'c-2', name: 'Innie', body: 'teapot', color: 'plaid' }, pin('pc-c', 'c-3'), pin('pc-d', 'c-4')];
    const kept = sanitizeRemoteRailPins(raw);
    expect(kept.map(remotePinKey)).toEqual(['pc-a:c-1', 'pc-b:c-2', 'pc-c:c-3']);
    expect(kept[1]).toEqual({ computerId: 'pc-b', id: 'c-2', name: 'Innie', computerName: '', appearance: 'initial', body: 'blob', color: 'violet' });
    expect(sanitizeRemoteRailPins('nope')).toEqual([]);
    // Through a save and a restart: what main writes and reads back.
    const saved = JSON.parse(JSON.stringify(sanitizePreferences({ navRailRemoteCompanions: [pin('pc-a', 'c-1')], navRailOrder: ['home', 'sessions', '@pc-a:c-1', '@local-1'] })));
    const back = sanitizePreferences(saved);
    expect(back.navRailRemoteCompanions).toEqual([pin('pc-a', 'c-1')]);
    expect(back.navRailOrder?.filter((slot) => slot.startsWith('@'))).toEqual(['@pc-a:c-1', '@local-1']);
  });

  it('shares the limit of three with this computer’s pins, and replaces across them', () => {
    const remote = [pin('pc-a', 'c-1')];
    const keys = railPinKeys(['l-1', 'l-2'], remote);
    expect(keys).toEqual(['l-1', 'l-2', 'pc-a:c-1']);
    expect(pinToRail(keys, 'pc-b:c-9')).toBeNull();
    // A remote companion takes a local one's place: the local list shrinks, the remote one grows.
    const next = pinToRail(keys, 'pc-b:c-9', 'l-1')!;
    expect(splitPinKeys(next)).toEqual({ local: ['l-2'], remote: ['pc-b:c-9', 'pc-a:c-1'] });
    expect(remotePinsFor(next, remote, pin('pc-b', 'c-9')).map(remotePinKey)).toEqual(['pc-b:c-9', 'pc-a:c-1']);
    // A local one takes a remote one's place.
    const back = pinToRail(keys, 'l-3', 'pc-a:c-1')!;
    expect(splitPinKeys(back)).toEqual({ local: ['l-1', 'l-2', 'l-3'], remote: [] });
    expect(remotePinsFor(back, remote)).toEqual([]);
    // Unpin by key.
    expect(remotePinsFor(unpinFromRail(keys, 'pc-a:c-1'), remote)).toEqual([]);
  });

  it('drops a companion removed on its computer, or a computer no longer paired, and keeps an offline one', () => {
    const pins = [pin('pc-a', 'c-1'), pin('pc-a', 'c-2'), pin('pc-b', 'c-3'), pin('pc-gone', 'c-4')];
    const computers: RemotePinComputer[] = [
      { id: 'pc-a', name: 'involv-elio', connected: true, companions: [{ id: 'c-1', name: 'Innie', color: 'teal' }] },
      { id: 'pc-b', name: 'mystic', connected: false, companions: [] },
    ];
    const next = reconcileRemotePins(pins, computers);
    expect(next.map(remotePinKey)).toEqual(['pc-a:c-1', 'pc-b:c-3']);
    // A new name and look follow; the offline computer's pin stays as it was.
    expect(next[0]).toMatchObject({ name: 'Innie', computerName: 'involv-elio', color: 'teal', appearance: 'face' });
    expect(next[1]).toBe(pins[2]);
  });

  it('changes nothing before the computers are known, or while a list hasn’t come', () => {
    const pins = [pin('pc-a', 'c-1')];
    expect(reconcileRemotePins(pins, undefined)).toBe(pins);
    expect(reconcileRemotePins(pins, [{ id: 'pc-a', name: 'pc pc-a', connected: true }])).toBe(pins);
    expect(reconcileRemotePins(pins, [{ id: 'pc-a', name: 'pc pc-a', connected: true, companions: [{ id: 'c-1', name: 'C c-1', appearance: 'face', body: 'blob', color: 'violet' }] }])).toBe(pins);
  });
});
