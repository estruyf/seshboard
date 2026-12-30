import { describe, expect, it } from 'vitest';
import { appManifest, manifestUrl } from './appManifest.ts';

const app = { id: 'abcdefgh1234', name: 'Coach', body: 'robot', color: 'violet' };
const icons = { icon192: 'data:image/png;base64,AA', icon512: 'data:image/png;base64,BB', maskable512: 'data:image/png;base64,CC' };
const make = (change: Partial<Parameters<typeof appManifest>[0]> = {}) => appManifest({ app, slot: 3, origin: 'https://seshboard.app', icons, fragment: null, ...change });

describe('a companion app’s manifest', () => {
  it('has the app’s name, icons and its own address as scope', () => {
    expect(make()).toMatchObject({
      id: 'https://seshboard.app/apps/3/?a=abcdefgh1234',
      name: 'Coach',
      short_name: 'Coach',
      start_url: 'https://seshboard.app/apps/3/',
      scope: 'https://seshboard.app/apps/3/',
      display: 'standalone',
    });
    expect(make().icons.map((i) => [i.sizes, i.purpose])).toEqual([['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]);
  });

  it('tells two apps apart, by place and by app', () => {
    expect(make({ slot: 4 }).scope).not.toBe(make().scope);
    expect(make({ app: { ...app, id: 'zzzzzzzz9999' } }).id).not.toBe(make().id);
  });

  it('carries the link only when asked, after the # that no server gets', () => {
    expect(new URL(make().start_url).hash).toBe('');
    const url = new URL(make({ fragment: 'a.key.secret.address.app' }).start_url);
    expect(url.hash).toBe('#a.key.secret.address.app');
    expect(url.pathname + url.search).toBe('/apps/3/');
  });

  it('is a data address, so the site never gets it', () => {
    const url = manifestUrl(make({ app: { ...app, name: 'Zoë & co #1' } }));
    expect(url.startsWith('data:application/manifest+json,')).toBe(true);
    expect(JSON.parse(decodeURIComponent(url.slice(url.indexOf(',') + 1))).name).toBe('Zoë & co #1');
  });
});
