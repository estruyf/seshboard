import { describe, expect, it } from 'vitest';
import { keyOf, rekey } from './rekey.ts';

describe('rekey', () => {
  it('moves an entry to the new key, and says when there was none', () => {
    const map = new Map([['a', 1], ['b', 2]]);
    expect(rekey(map, 'a', 'c')).toBe(true);
    expect([...map]).toEqual([['b', 2], ['c', 1]]);
    expect(rekey(map, 'a', 'd')).toBe(false);
    expect(rekey(map, 'b', 'b')).toBe(false);
  });

  it('finds the key a value is under now', () => {
    const one = {};
    const map = new Map<string, object>([['a', one]]);
    rekey(map, 'a', 'b');
    expect(keyOf(map, one)).toBe('b');
    expect(keyOf(map, {})).toBeUndefined();
  });
});
