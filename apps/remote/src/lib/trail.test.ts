import { describe, expect, it } from 'vitest';
import { opening, placeOf } from './trail.ts';

const phone = { here: 'mac:job', under: 'list', atRoot: false, wide: false, fromDrawer: false, companionHere: false };

describe('placeOf', () => {
  it('knows a companion’s chat by its companion, on its own computer', () => {
    expect(placeOf({ kind: 'session', computer: 'mac', sessionId: 'a', companion: 'coach' })).toBe(placeOf({ kind: 'session', computer: 'mac', sessionId: 'b', companion: 'coach' }));
    expect(placeOf({ kind: 'session', computer: 'mac', sessionId: 'a', companion: 'coach' })).not.toBe(placeOf({ kind: 'session', computer: 'pc', sessionId: 'a', companion: 'coach' }));
    expect(placeOf({ kind: 'session', computer: 'mac', sessionId: 'a' })).toBe('mac:a');
    expect(placeOf({ kind: 'list' })).toBe('list');
  });
});

describe('opening', () => {
  it('puts a companion picked in the menu in the open session’s place, so back is never that session', () => {
    expect(opening({ ...phone, target: 'mac:companion:coach', fromDrawer: true })).toBe('instead');
  });

  it('keeps a companion’s chat under what you open from it, from the menu too', () => {
    const inChat = { ...phone, here: 'mac:companion:coach', companionHere: true };
    expect(opening({ ...inChat, target: 'mac:job' })).toBe('on-top');
    expect(opening({ ...inChat, target: 'mac:job', fromDrawer: true })).toBe('on-top');
  });

  it('goes back to the chat you came from, not a second one on top', () => {
    const fromChat = { ...phone, under: 'mac:companion:coach' };
    expect(opening({ ...fromChat, target: 'mac:companion:coach' })).toBe('back');
    expect(opening({ ...fromChat, target: 'mac:companion:coach', fromDrawer: true })).toBe('back');
    expect(opening({ ...fromChat, target: 'mac:companion:nova', fromDrawer: true })).toBe('instead');
  });

  it('is a step of its own from the list, also from the menu there', () => {
    expect(opening({ ...phone, here: 'list', under: undefined, atRoot: true, target: 'mac:job', fromDrawer: true })).toBe('on-top');
  });

  it('does nothing for what is on screen', () => {
    expect(opening({ ...phone, target: 'mac:job' })).toBe('stay');
  });

  it('replaces on a wide screen, but for Home', () => {
    expect(opening({ ...phone, wide: true, target: 'mac:companion:coach' })).toBe('replace');
    expect(opening({ ...phone, wide: true, here: 'home', atRoot: true, target: 'mac:companion:coach' })).toBe('on-top');
  });
});
