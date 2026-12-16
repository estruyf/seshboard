import { describe, expect, it } from 'vitest';
import { holdGroups } from './holdOrder.ts';

const row = (id: string, title = id) => ({ id, title });
const ids = (groups: ReturnType<typeof holdGroups<{ id: string; title: string }>>) => groups.map((g) => [g.group, g.sessions.map((s) => s.id)]);

describe('holdGroups', () => {
  const shown = [
    { group: 'review' as const, sessions: [row('a'), row('b')] },
    { group: 'open' as const, sessions: [row('c')] },
  ];

  it('keeps a row in the group and place it has, with its new content', () => {
    // b was marked read: it moves to Open on the computer, but stays put under the finger.
    const next = [{ group: 'review' as const, sessions: [row('a')] }, { group: 'open' as const, sessions: [row('b', 'new title'), row('c')] }];
    const held = holdGroups(shown, next);
    expect(ids(held)).toEqual([['review', ['a', 'b']], ['open', ['c']]]);
    expect(held[0]!.sessions[1]!.title).toBe('new title');
  });

  it('drops rows the computer no longer lists, and a group that empties', () => {
    expect(ids(holdGroups(shown, [{ group: 'open' as const, sessions: [row('c')] }]))).toEqual([['open', ['c']]]);
  });

  it('puts a new row at the top of its group, creating the group in order', () => {
    const next = [{ group: 'needs-you' as const, sessions: [row('n')] }, { group: 'review' as const, sessions: [row('x'), row('a'), row('b')] }, { group: 'open' as const, sessions: [row('c')] }];
    expect(ids(holdGroups(shown, next))).toEqual([['needs-you', ['n']], ['review', ['x', 'a', 'b']], ['open', ['c']]]);
  });

  it('is the new list when nothing moved', () => {
    expect(holdGroups(shown, shown)).toEqual(shown);
  });
});
