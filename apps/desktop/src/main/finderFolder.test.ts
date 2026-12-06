import { describe, expect, it } from 'vitest';
import { FINDER_BUNDLE_ID, frontFinderFolder, parseFinderFolder, parseFrontApp } from './finderFolder.ts';

describe('parseFrontApp', () => {
  it('reads the bundle id', () => {
    expect(parseFrontApp('"CFBundleIdentifier"="com.apple.finder"\n')).toBe('com.apple.finder');
  });
  it('is null for anything else', () => {
    expect(parseFrontApp('')).toBeNull();
  });
});

describe('parseFinderFolder', () => {
  it('takes the window folder', () => {
    expect(parseFinderFolder('win:/Users/me/Developer/app/\n')).toBe('/Users/me/Developer/app');
  });
  it('prefers one selected folder', () => {
    expect(parseFinderFolder('sel:/Users/me/Developer/app/\nwin:/Users/me/Developer/\n')).toBe('/Users/me/Developer/app');
  });
  it('ignores a selected file', () => {
    expect(parseFinderFolder('sel:/Users/me/notes.txt\nwin:/Users/me/\n')).toBe('/Users/me');
  });
  it('ignores several selected folders', () => {
    expect(parseFinderFolder('sel:/a/\nsel:/b/\nwin:/c/\n')).toBe('/c');
  });
  it('keeps the root', () => {
    expect(parseFinderFolder('win:/\n')).toBe('/');
  });
  it('is null without a folder', () => {
    expect(parseFinderFolder('')).toBeNull();
    expect(parseFinderFolder('sel:/a.txt\n')).toBeNull();
  });
});

describe('frontFinderFolder', () => {
  const front = (id: string) => `"CFBundleIdentifier"="${id}"`;

  it('asks Finder only when Finder is in front', async () => {
    const calls: string[] = [];
    const folder = await frontFinderFolder(async (file) => {
      calls.push(file);
      return front('com.microsoft.VSCode');
    });
    expect(folder).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('returns the folder Finder shows', async () => {
    const folder = await frontFinderFolder(async (file) => (file === '/usr/bin/osascript' ? 'win:/Users/me/app/\n' : front(FINDER_BUNDLE_ID)));
    expect(folder).toBe('/Users/me/app');
  });

  it('is null when Finder refuses', async () => {
    const folder = await frontFinderFolder(async (file) => (file === '/usr/bin/osascript' ? null : front(FINDER_BUNDLE_ID)));
    expect(folder).toBeNull();
  });
});
