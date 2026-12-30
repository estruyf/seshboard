import { describe, expect, it } from 'vitest';
import { REMOTE_APPS_PATH } from '@seshboard/protocol/remote-client';
import { APP_SLOTS, APPS_PATH, parsePlaces, placeFor, siteOf, slotOf } from './appSite.ts';

describe('the addresses of companions’ apps', () => {
  it('reads the place from the address, and takes no other', () => {
    expect(slotOf('/apps/1/')).toBe(1);
    expect(slotOf(`/apps/${APP_SLOTS}/index.html`)).toBe(APP_SLOTS);
    for (const path of ['/apps/', '/apps/0/', `/apps/${APP_SLOTS + 1}/`, '/apps/1', '/apps/01/', '/apps/1/x', '/remote/', '/x/apps/1/']) expect(slotOf(path)).toBeNull();
    expect(APPS_PATH).toBe(REMOTE_APPS_PATH);
  });

  it('keeps an app in its place and gives another the first free one', () => {
    expect(placeFor({}, 'a')).toBe(1);
    expect(placeFor({ 1: 'a', 3: 'c' }, 'c')).toBe(3);
    expect(placeFor({ 1: 'a', 3: 'c' }, 'b')).toBe(2);
    expect(placeFor(Object.fromEntries(Array.from({ length: APP_SLOTS }, (_, i) => [i + 1, `x${i}`])), 'b')).toBeNull();
  });

  it('leaves out what it can’t read', () => {
    expect(parsePlaces('{"1":"a","99":"b","2":3}')).toEqual({ 1: 'a' });
    expect(parsePlaces('nonsense')).toEqual({});
    expect(parsePlaces(null)).toEqual({});
  });

  it('gives every app its own scope and store, none inside another', () => {
    const sites = [siteOf('/remote/', '/remote/'), ...Array.from({ length: APP_SLOTS }, (_, i) => siteOf(`/apps/${i + 1}/`, '/remote/'))];
    expect(sites[0]).toEqual({ base: '/remote/', worker: '/remote/sw.js', store: 'switchboard-remote' });
    expect(new Set(sites.map((s) => s.store)).size).toBe(sites.length);
    for (const a of sites) for (const b of sites) if (a !== b) expect(a.base.startsWith(b.base)).toBe(false);
  });
});
