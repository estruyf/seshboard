import { describe, expect, it } from 'vitest';
import { searchFollowing } from './popoutsStore.ts';

describe('searchFollowing', () => {
  it('names the new session in a pop-out or a browser window, and leaves other windows alone', () => {
    expect(searchFollowing('?popout=a', 'a', 'b')).toBe('?popout=b');
    expect(searchFollowing('?browserpopout=a&x=1', 'a', 'b')).toBe('?browserpopout=b&x=1');
    expect(searchFollowing('?popout=other', 'a', 'b')).toBeNull();
    expect(searchFollowing('', 'a', 'b')).toBeNull();
  });
});
