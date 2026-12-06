import { describe, expect, it } from 'vitest';
import { MAX_PAGES, sentenceCount, whatsNewOnRequest, whatsNewOnStart, type Highlight, type Release } from './whatsNew.ts';

const page = (title: string): Highlight => ({ title, text: 'One.', image: 'home' });
const releases: Release[] = [
  { version: '1.6.0', highlights: [page('Six')] },
  { version: '1.7.0-beta.1', highlights: [page('Beta')] },
  { version: '1.7.0', highlights: [page('Seven a'), page('Seven b')] },
  { version: '1.8.0', highlights: [page('Eight')] },
];
const welcome = [page('Welcome')];
const start = (over: Partial<Parameters<typeof whatsNewOnStart>[0]>) => whatsNewOnStart({ version: '1.7.0', dev: false, seen: null, welcomeShown: true, releases, welcome, ...over });
const titles = (view: ReturnType<typeof whatsNewOnStart>) => view?.highlights.map((h) => h.title);

describe('whatsNewOnStart', () => {
  it('welcomes a new install, and shows nothing in a development build', () => {
    expect(start({ welcomeShown: false })).toEqual({ kind: 'welcome', version: '1.7.0', highlights: welcome });
    expect(start({ dev: true, welcomeShown: false })).toBeNull();
  });

  it('shows this version’s highlights after the first update, and what is new since the last one seen after that', () => {
    expect(start({})).toMatchObject({ kind: 'release', version: '1.7.0' });
    expect(titles(start({}))).toEqual(['Seven a', 'Seven b']);
    expect(titles(start({ version: '1.8.0', seen: '1.6.0' }))).toEqual(['Eight', 'Seven a', 'Seven b']);
    expect(start({ seen: '1.7.0' })).toBeNull();
    expect(start({ version: '1.7.1', seen: '1.7.0' })).toBeNull();
  });

  it('shows nothing on a beta, and a beta’s highlights never', () => {
    expect(start({ version: '1.7.0-beta.1' })).toBeNull();
    expect(titles(start({ seen: '1.6.0' }))).toEqual(['Seven a', 'Seven b']);
  });

  it('keeps to a few pages after skipping many releases', () => {
    const many = Array.from({ length: 5 }, (_, i): Release => ({ version: `2.${i}.0`, highlights: [page(`a${i}`), page(`b${i}`)] }));
    expect(start({ version: '2.4.0', seen: '1.0.0', releases: many })?.highlights).toHaveLength(MAX_PAGES);
  });
});

describe('whatsNewOnRequest', () => {
  it('shows the newest release up to this version, else the welcome tour', () => {
    expect(whatsNewOnRequest('1.7.5', releases, welcome)).toMatchObject({ kind: 'release', version: '1.7.0' });
    expect(whatsNewOnRequest('1.0.0', releases, welcome)).toMatchObject({ kind: 'welcome' });
  });
});

describe('sentenceCount', () => {
  it('counts sentences', () => {
    expect(sentenceCount('One. Two! Three?')).toBe(3);
    expect(sentenceCount('Version 1.6 is out.')).toBe(1);
  });
});
