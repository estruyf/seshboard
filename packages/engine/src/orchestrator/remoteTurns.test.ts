import { describe, expect, it } from 'vitest';
import { RemoteTurns } from './remoteTurns.ts';

describe('RemoteTurns', () => {
  it('says which watched sessions ended a turn, and how, from one list to the next', () => {
    const turns = new RemoteTurns();
    const all = () => true;
    expect(turns.onList('c1', [{ id: 'a', status: 'working' }, { id: 'b', status: 'working' }, { id: 'c', status: 'working' }, { id: 'd', status: 'working' }], all)).toEqual([]);
    expect(
      turns.onList(
        'c1',
        [
          { id: 'a', status: 'unread' },
          { id: 'b', status: 'error' },
          { id: 'c', status: 'needs-you' },
          { id: 'd', status: 'stopped' },
        ],
        all,
      ),
    ).toEqual([
      { sessionId: 'a', ended: 'clean' },
      { sessionId: 'b', ended: 'error' },
      { sessionId: 'c', ended: 'waiting' },
    ]);
    // Nothing changed: nothing ended.
    expect(turns.onList('c1', [{ id: 'a', status: 'unread' }], all)).toEqual([]);
  });

  it('leaves out sessions nobody watches, and keeps each computer apart', () => {
    const turns = new RemoteTurns();
    turns.onList('c1', [{ id: 'a', status: 'working' }, { id: 'b', status: 'working' }], () => true);
    turns.onList('c2', [{ id: 'a', status: 'idle' }], () => true);
    expect(turns.onList('c1', [{ id: 'a', status: 'idle' }, { id: 'b', status: 'idle' }], (id) => id === 'b')).toEqual([{ sessionId: 'b', ended: 'clean' }]);
    expect(turns.onList('c2', [{ id: 'a', status: 'idle' }], () => true)).toEqual([]);
  });
});
