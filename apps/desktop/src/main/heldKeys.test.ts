import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HeldKeys, type KeysFor } from './heldKeys.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const setup = () => {
  const has = { keyboard: true };
  const held = new HeldKeys(() => has.keyboard);
  const sent: string[] = [];
  const type = (page: number, key: string) => held.send(page, (to: KeysFor) => sent.push(`${key}>${to ?? 'window'}`)) || void sent.push(key);
  return { has, held, sent, type };
};

it('keeps what is typed right after a press until the window has the keyboard back, in order', () => {
  const { has, held, sent, type } = setup();
  type(1, 'a');
  held.hold(1, null);
  type(1, 'b');
  vi.advanceTimersByTime(20);
  // Another press meanwhile.
  held.hold(1, null);
  type(1, 'c');
  type(2, 'x');
  expect(sent).toEqual(['a', 'x']);
  // At once: the next one is typed in the window.
  has.keyboard = false;
  vi.advanceTimersByTime(2);
  expect(sent).toEqual(['a', 'x', 'b>window', 'c>window']);
  // The next press takes the keyboard again.
  has.keyboard = true;
  held.hold(1, null);
  type(1, 'd');
  vi.advanceTimersByTime(20);
  expect(sent.at(-1)).toBe('c>window');
  has.keyboard = false;
  vi.advanceTimersByTime(2);
  expect(sent.at(-1)).toBe('d>window');
  expect(vi.getTimerCount()).toBe(0);
});

it('sends them to the page that had the keyboard, also when it never gets it back, and only for as long as the window looks', () => {
  const { held, sent, type } = setup();
  held.hold(1, 7);
  type(1, 'a');
  vi.advanceTimersByTime(400);
  held.hold(1, 7);
  vi.advanceTimersByTime(400);
  expect(sent).toEqual([]);
  vi.advanceTimersByTime(110);
  expect(sent).toEqual(['a>7']);
  type(1, 'b');
  expect(sent).toEqual(['a>7', 'b']);
});

it('leaves the page its keys once someone clicks in it', () => {
  const { held, sent, type } = setup();
  held.hold(1, null);
  type(1, 'a');
  held.drop(1);
  type(1, 'b');
  expect(sent).toEqual(['a>window', 'b']);
  vi.advanceTimersByTime(10);
  expect(vi.getTimerCount()).toBe(0);
});

it('sends them before the next key, when that one reaches the other page first', () => {
  const { held, sent, type } = setup();
  held.hold(1, 7);
  type(1, 'a');
  held.first(8);
  expect(sent).toEqual([]);
  held.first(7);
  type(7, 'b');
  vi.advanceTimersByTime(600);
  expect(sent).toEqual(['a>7', 'b']);
});
