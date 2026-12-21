import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, sanitizePreferences } from './bridge.ts';
import { arrangeCompanionOrder, cleanCompanionOrder, inCompanionOrder, moveCompanion, withNewCompanions, withoutComputer, withPairedComputers } from './companionOrder.ts';

const c = (key: string, paused = false) => ({ key, paused });
const ordered = (listed: ReadonlyArray<{ key: string }>, order: readonly string[] | null) => inCompanionOrder(listed, order, (x) => x.key).map((x) => x.key);

describe('your own order of the companions', () => {
  it('without one, keeps them as listed', () => {
    expect(ordered([c('1'), c('2', true), c('b:1')], null)).toEqual(['1', '2', 'b:1']);
  });

  it('holds across computers, a paused one in its place too', () => {
    const order = ['b:1', '2', '1'];
    expect(ordered([c('1'), c('2', true), c('b:1')], order)).toEqual(order);
  });

  it('puts new ones at the end, as listed, and keeps them there once known', () => {
    expect(ordered([c('new'), c('1'), c('b:new'), c('b:1')], ['b:1', '1'])).toEqual(['b:1', '1', 'new', 'b:new']);
    const known = withNewCompanions(['b:1', '1'], ['1', 'b:1', 'b:new']);
    // One added later on a computer listed earlier still goes after it.
    expect(withNewCompanions(known, ['1', 'later', 'b:1', 'b:new'])).toEqual(['b:1', '1', 'b:new', 'later']);
    expect(withNewCompanions(known, ['1'])).toBe(known);
  });

  it('keeps the place of one that is gone for a while, also when you arrange the others', () => {
    const order = ['1', 'away:1', 'b:1', 'b:2'];
    expect(ordered([c('1'), c('b:1'), c('b:2')], order)).toEqual(['1', 'b:1', 'b:2']);
    const next = arrangeCompanionOrder(order, ['b:2', '1', 'b:1']);
    expect(next).toEqual(['b:2', 'away:1', '1', 'b:1']);
    expect(ordered([c('1'), c('away:1'), c('b:1'), c('b:2')], next)).toEqual(['b:2', 'away:1', '1', 'b:1']);
  });

  it('starts from what you arranged when there was none', () => {
    expect(arrangeCompanionOrder(null, ['b:1', '1'])).toEqual(['b:1', '1']);
    expect(arrangeCompanionOrder(['1'], ['b:1', '1'])).toEqual(['b:1', '1']);
  });

  it('drops a computer you forgot, and goes back to the default when nothing is left', () => {
    expect(withoutComputer(['a:1', 'ab:1', 'b:1', 'a:2'], 'a')).toEqual(['ab:1', 'b:1']);
    expect(withoutComputer(['a:1'], 'a')).toBeNull();
    expect(withoutComputer(null, 'a')).toBeNull();
    // The desktop knows who is still paired: this computer's own stay.
    expect(withPairedComputers(['1', 'a:1', 'ab:1', 'b:1'], ['ab', 'b'])).toEqual(['1', 'ab:1', 'b:1']);
    const all = ['1', 'a:1'];
    expect(withPairedComputers(all, ['a'])).toBe(all);
  });

  it('reads what was stored, and nothing from what it can not read', () => {
    expect(cleanCompanionOrder(['1', 'b:1', '1', 3, ''])).toEqual(['1', 'b:1']);
    for (const bad of [null, undefined, '', {}, [], 'a', [1]]) expect(cleanCompanionOrder(bad)).toBeNull();
  });

  it('is a preference of this computer: none by default, cleaned when saved, and [] puts the default back', () => {
    expect(DEFAULT_PREFERENCES.companionOrder).toEqual([]);
    expect(sanitizePreferences({ companionOrder: ['1', 'b:1', '1', 4] }).companionOrder).toEqual(['1', 'b:1']);
    expect(sanitizePreferences({ companionOrder: [] }).companionOrder).toEqual([]);
    expect('companionOrder' in sanitizePreferences({})).toBe(false);
  });

  it('moves one within the list', () => {
    expect(moveCompanion(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveCompanion(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c']);
    expect(moveCompanion(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(moveCompanion(['a', 'b', 'c'], 'a', 9)).toEqual(['b', 'c', 'a']);
  });
});
