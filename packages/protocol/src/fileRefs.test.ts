import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPathResolver, fileRefFromHref, fileRefInCode, findFileRefs, watchPath } from './fileRefs.ts';

describe('findFileRefs', () => {
  const paths = (text: string) => findFileRefs(text).map(({ path, line, endLine }) => [path, line, endLine].filter((v) => v !== undefined).join('|'));

  it('finds absolute paths of any kind, on either platform, with their lines', () => {
    expect(paths('In /work/a.zwo, then (C:\\work\\b.zwo) and ~/c.md.')).toEqual(['/work/a.zwo', 'C:\\work\\b.zwo', '~/c.md']);
    expect(paths('See /work/a.ts:12, C:/work/b.ts:3-9 and /work/LICENSE#L4')).toEqual(['/work/a.ts|12', 'C:/work/b.ts|3|9', '/work/LICENSE|4']);
  });

  it('says where the path and its line are, without the full stop', () => {
    const text = 'It is in /work/a.ts:12.';
    const [found] = findFileRefs(text);
    expect(text.slice(found!.start, found!.end)).toBe('/work/a.ts:12');
  });

  it.each(['https://example.com/a/b.md', 'Run /clear', 'and/or', '1/2', 'src/a.ts', '//host/share/a.md', '\\\\host\\a.md', 'a folder /work/src/', 'http://localhost:3000/a.md'])('leaves %s', (text) => {
    expect(paths(text)).toEqual([]);
  });
});

describe('fileRefInCode', () => {
  it('takes relative and absolute paths, with a line, of any kind', () => {
    expect(fileRefInCode('coach/workouts/2026-W51-zo-rollen-z2-75min.zwo')).toEqual({ path: 'coach/workouts/2026-W51-zo-rollen-z2-75min.zwo' });
    expect(fileRefInCode('src/a.ts:12')).toEqual({ path: 'src/a.ts', line: 12 });
    expect(fileRefInCode('ride.zwo')).toEqual({ path: 'ride.zwo' });
    expect(fileRefInCode('src\\win\\a.ts:3')).toEqual({ path: 'src\\win\\a.ts', line: 3 });
    expect(fileRefInCode('C:\\work\\a.zwo')).toEqual({ path: 'C:\\work\\a.zwo' });
    // A character `parseFileRef` doesn't take, in an absolute path.
    expect(fileRefInCode('/work/a&b.md:2')).toEqual({ path: '/work/a&b.md', line: 2 });
  });

  it.each(['npm test', 'https://example.com/a.md', 'const a = 1', '1.2.3', '/clear now', 'cat /a/b.md', '', '...'])('leaves %s', (text) => {
    expect(fileRefInCode(text)).toBeNull();
  });
});

describe('fileRefFromHref', () => {
  it('takes a link to a file, not a web address or a share', () => {
    expect(fileRefFromHref('docs/plan%20b.md')).toBeNull(); // A space: not a shape a path is taken in.
    expect(fileRefFromHref('docs/plan.md#L4')).toEqual({ path: 'docs/plan.md', line: 4 });
    expect(fileRefFromHref('https://example.com/a.md')).toBeNull();
    expect(fileRefFromHref('//host/a.md')).toBeNull();
    expect(fileRefFromHref('javascript:alert(1)')).toBeNull();
  });
});

describe('watchPath', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('asks once for the paths shown together, at most a batch at a time, and again for one that isn’t there yet', async () => {
    const asked: string[][] = [];
    const there = new Set(['a.md']);
    const resolver = createPathResolver(async (paths) => (asked.push(paths), paths.map((path) => (there.has(path) ? path : null))), { batchSize: 2 });
    const found: Record<string, string | null> = {};
    const stops = ['a.md', 'b.md', 'and/or'].map((path) => watchPath(resolver, path, (answer) => void (found[path] = answer)));
    await vi.advanceTimersByTimeAsync(500);
    expect(asked).toEqual([['a.md', 'b.md'], ['and/or']]);
    expect(found).toEqual({ 'a.md': 'a.md', 'b.md': null, 'and/or': null });
    there.add('b.md');
    await vi.advanceTimersByTimeAsync(3_500);
    expect(found['b.md']).toBe('b.md');
    for (const stop of stops) stop();
    const calls = asked.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked.length).toBe(calls);
  });

  it('asks a guess again, keeps it meanwhile, and gives way to the file it stood for', async () => {
    let file = '/other/a.md';
    let calls = 0;
    const resolver = createPathResolver(async (paths) => (calls++, paths.map(() => file)), { isGuess: (path, found) => found !== `/own/${path}` });
    const found: Array<string | null> = [];
    const stop = watchPath(resolver, 'a.md', (answer) => void found.push(answer));
    await vi.advanceTimersByTimeAsync(500);
    expect(found).toEqual(['/other/a.md']);
    file = '/own/a.md';
    await vi.advanceTimersByTimeAsync(2_500);
    expect(resolver.peek('a.md')).toBe('/other/a.md');
    // A row that shows it now asks too, though an answer is known.
    const late: Array<string | null> = [];
    const stopLate = watchPath(resolver, 'a.md', (answer) => void late.push(answer));
    await vi.advanceTimersByTimeAsync(4_000);
    expect(found).toEqual(['/other/a.md', '/own/a.md']);
    expect(late).toEqual(['/own/a.md']);
    // The right file is final.
    const before = calls;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toBe(before);
    watchPath(resolver, 'a.md', () => {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toBe(before);
    stop();
    stopLate();
  });

  it('keeps a guess when it is no longer found, or asking again fails', async () => {
    const answers: Array<() => Array<string | null>> = [() => ['/other/a.md'], () => [null], () => { throw new Error('busy'); }, () => ['/own/a.md']];
    const resolver = createPathResolver(async () => answers.shift()!(), { isGuess: (path, found) => found !== `/own/${path}` });
    const found: Array<string | null> = [];
    watchPath(resolver, 'a.md', (answer) => void found.push(answer));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(found).toEqual(['/other/a.md', '/other/a.md', '/other/a.md', '/own/a.md']);
  });
});
