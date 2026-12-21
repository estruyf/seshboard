import { describe, expect, it } from 'vitest';
import { dropPlace, orderCompanions, parseOrder } from './companionOrder.ts';

const c = (key: string, state: 'needs-you' | 'working' | 'idle' = 'idle', paused = false) => ({ key, state, paused });
const keys = (list: ReadonlyArray<{ key: string }>) => list.map((x) => x.key);

// The rule itself is tested in the protocol (`companionOrder.test.ts`).
describe('your own order of the companions on the phone', () => {
  it('without one, puts what needs you first and paused ones last', () => {
    expect(keys(orderCompanions([c('a:1', 'idle', true), c('a:2'), c('b:1', 'working'), c('b:2', 'needs-you')], null))).toEqual(['b:2', 'b:1', 'a:2', 'a:1']);
  });

  it('holds across computers, whatever they are doing, paused or not', () => {
    const order = ['b:1', 'a:2', 'a:1'];
    expect(keys(orderCompanions([c('a:1', 'needs-you'), c('a:2', 'working', true), c('b:1')], order))).toEqual(order);
  });

  it('puts a new one at the end, also when it needs you', () => {
    expect(keys(orderCompanions([c('a:new', 'needs-you'), c('a:1'), c('b:1')], ['b:1', 'a:1']))).toEqual(['b:1', 'a:1', 'a:new']);
  });

  it('reads what was stored, and nothing from what it can not read', () => {
    expect(parseOrder('["a:1","b:1","a:1",3]')).toEqual(['a:1', 'b:1']);
    for (const bad of [null, '', '{', '{}', '[]', '"a"', 'null']) expect(parseOrder(bad)).toBeNull();
  });

  it('drops a dragged row at the nearest place', () => {
    expect(dropPlace(0, 25, 56, 4)).toBe(0);
    expect(dropPlace(0, 30, 56, 4)).toBe(1);
    expect(dropPlace(2, -400, 56, 4)).toBe(0);
    expect(dropPlace(2, 400, 56, 4)).toBe(3);
    expect(dropPlace(2, 400, 0, 4)).toBe(2);
  });
});
