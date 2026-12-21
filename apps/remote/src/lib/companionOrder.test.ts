import { describe, expect, it } from 'vitest';
import { arrange, dropPlace, moveTo, orderCompanions, parseOrder, withNew, withoutComputer } from './companionOrder.ts';

const c = (key: string, state: 'needs-you' | 'working' | 'idle' = 'idle', paused = false) => ({ key, state, paused });
const keys = (list: ReadonlyArray<{ key: string }>) => list.map((x) => x.key);

describe('your own order of the companions', () => {
  it('without one, puts what needs you first and paused ones last', () => {
    expect(keys(orderCompanions([c('a:1', 'idle', true), c('a:2'), c('b:1', 'working'), c('b:2', 'needs-you')], null))).toEqual(['b:2', 'b:1', 'a:2', 'a:1']);
  });

  it('holds across computers, whatever they are doing', () => {
    const order = ['b:1', 'a:2', 'a:1'];
    expect(keys(orderCompanions([c('a:1'), c('a:2'), c('b:1')], order))).toEqual(order);
    expect(keys(orderCompanions([c('a:1', 'needs-you'), c('a:2', 'working'), c('b:1')], order))).toEqual(order);
  });

  it('keeps a paused one in its place', () => {
    expect(keys(orderCompanions([c('a:1'), c('a:2', 'idle', true), c('a:3')], ['a:2', 'a:3', 'a:1']))).toEqual(['a:2', 'a:3', 'a:1']);
  });

  it('puts new ones at the end, as listed, and keeps them there once known', () => {
    expect(keys(orderCompanions([c('a:new', 'needs-you'), c('a:1'), c('b:new'), c('b:1')], ['b:1', 'a:1']))).toEqual(['b:1', 'a:1', 'a:new', 'b:new']);
    const known = withNew(['b:1', 'a:1'], ['a:1', 'b:1', 'b:new']);
    // One added later on a computer listed earlier still goes after it.
    expect(withNew(known, ['a:1', 'a:later', 'b:1', 'b:new'])).toEqual(['b:1', 'a:1', 'b:new', 'a:later']);
    expect(withNew(known, ['a:1'])).toBe(known);
  });

  it('keeps the place of one that is gone for a while, also when you arrange the others', () => {
    const order = ['a:1', 'away:1', 'b:1', 'b:2'];
    expect(keys(orderCompanions([c('a:1'), c('b:1'), c('b:2')], order))).toEqual(['a:1', 'b:1', 'b:2']);
    const next = arrange(order, ['b:2', 'a:1', 'b:1']);
    expect(next).toEqual(['b:2', 'away:1', 'a:1', 'b:1']);
    expect(keys(orderCompanions([c('a:1'), c('away:1'), c('b:1'), c('b:2')], next))).toEqual(['b:2', 'away:1', 'a:1', 'b:1']);
  });

  it('starts from what you arranged when there was none', () => {
    expect(arrange(null, ['b:1', 'a:1'])).toEqual(['b:1', 'a:1']);
    expect(arrange(['a:1'], ['b:1', 'a:1'])).toEqual(['b:1', 'a:1']);
  });

  it('drops a computer you forgot, and goes back to the default when nothing is left', () => {
    expect(withoutComputer(['a:1', 'ab:1', 'b:1', 'a:2'], 'a')).toEqual(['ab:1', 'b:1']);
    expect(withoutComputer(['a:1'], 'a')).toBeNull();
    expect(withoutComputer(null, 'a')).toBeNull();
  });

  it('reads what was stored, and nothing from what it can not read', () => {
    expect(parseOrder('["a:1","b:1","a:1",3]')).toEqual(['a:1', 'b:1']);
    for (const bad of [null, '', '{', '{}', '[]', '"a"', 'null']) expect(parseOrder(bad)).toBeNull();
  });

  it('moves one within the list', () => {
    expect(moveTo(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveTo(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c']);
    expect(moveTo(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(moveTo(['a', 'b', 'c'], 'a', 9)).toEqual(['b', 'c', 'a']);
  });

  it('drops a dragged row at the nearest place', () => {
    expect(dropPlace(0, 25, 56, 4)).toBe(0);
    expect(dropPlace(0, 30, 56, 4)).toBe(1);
    expect(dropPlace(2, -400, 56, 4)).toBe(0);
    expect(dropPlace(2, 400, 56, 4)).toBe(3);
    expect(dropPlace(2, 400, 0, 4)).toBe(2);
  });
});
