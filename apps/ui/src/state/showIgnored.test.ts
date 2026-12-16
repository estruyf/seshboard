import { afterEach, describe, expect, it, vi } from 'vitest';
import { readShowIgnored, writeShowIgnored } from './showIgnored.ts';

describe('Show ignored files', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is on until it is turned off, and stays as it was left', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
    expect(readShowIgnored()).toBe(true);
    writeShowIgnored(false);
    expect(readShowIgnored()).toBe(false);
    writeShowIgnored(true);
    expect(readShowIgnored()).toBe(true);
  });

  it('is on when nothing can be remembered', () => {
    vi.stubGlobal('localStorage', undefined);
    writeShowIgnored(false);
    expect(readShowIgnored()).toBe(true);
  });
});
