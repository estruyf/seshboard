import { describe, expect, it } from 'vitest';
import { followOwner } from './followOwner.ts';

describe('followOwner', () => {
  it('has the new owner in place before the tabs move, and ignores another session', () => {
    const owner = { current: 'old' };
    const seen: string[] = [];
    followOwner(owner, 'other', 'x', () => seen.push('moved'));
    expect(seen).toEqual([]);
    followOwner(owner, 'old', 'new', (from, to) => seen.push(`${from}>${to} while owner is ${owner.current}`));
    expect(seen).toEqual(['old>new while owner is new']);
  });
});
