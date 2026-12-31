import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HeldKeys } from './heldKeys.ts';

/** The window's own contents id. */
const WINDOW = 100;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const setup = () => {
  const has = { keyboard: true };
  const held = new HeldKeys(() => has.keyboard);
  const sent: string[] = [];
  const type = (page: number, key: string) => held.send(page, (to) => sent.push(`${key}>${to === WINDOW ? 'window' : to}`)) || void sent.push(key);
  return { has, held, sent, type };
};

it('keeps what is typed right after a press until the window has the keyboard back, in order', () => {
  const { has, held, sent, type } = setup();
  type(1, 'a');
  held.hold(1, WINDOW);
  type(1, 'b');
  vi.advanceTimersByTime(20);
  // Another press meanwhile.
  held.hold(1, WINDOW);
  type(1, 'c');
  type(2, 'x');
  expect(sent).toEqual(['a', 'x']);
  // At once: the next one is typed in the window.
  has.keyboard = false;
  vi.advanceTimersByTime(2);
  expect(sent).toEqual(['a', 'x', 'b>window', 'c>window']);
  // The next press takes the keyboard again.
  has.keyboard = true;
  held.hold(1, WINDOW);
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
  held.hold(1, WINDOW);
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

it('sends them before a key typed in the window, which has the keyboard again but was not looked at yet', () => {
  const { has, held, sent, type } = setup();
  held.hold(1, WINDOW);
  type(1, 'a');
  type(1, 'b');
  has.keyboard = false;
  held.first(WINDOW);
  sent.push('c');
  vi.advanceTimersByTime(10);
  expect(sent).toEqual(['a>window', 'b>window', 'c']);
  // And again at the next press.
  has.keyboard = true;
  held.hold(1, WINDOW);
  type(1, 'd');
  has.keyboard = false;
  held.first(WINDOW);
  sent.push('e');
  expect(sent.slice(3)).toEqual(['d>window', 'e']);
});

it('sends the keys of one page only, when the window hears of each on its way', () => {
  const held = new HeldKeys((page) => page === 2);
  const sent: string[] = [];
  const passed = (key: string) => () => (held.first(WINDOW), sent.push(key), void sent.push(`${key} up`));
  held.hold(1, WINDOW);
  held.hold(2, WINDOW);
  held.send(1, passed('a'));
  held.send(2, passed('b'));
  vi.advanceTimersByTime(2);
  // The other page still has the keyboard: its key waits on.
  expect(sent).toEqual(['a', 'a up']);
  vi.advanceTimersByTime(600);
  expect(sent).toEqual(['a', 'a up', 'b', 'b up']);
});

it('keeps a key the window gets while the keyboard goes back to another page, behind the ones before it', () => {
  const { has, held, sent, type } = setup();
  const between = (key: string, pages = [7]) => held.sendBetween((page) => pages.includes(page), (to) => sent.push(`${key}>${to}`)) || void sent.push(key);
  between('a');
  held.hold(1, 7);
  type(1, 'b');
  between('c');
  // Another window's key.
  between('x', []);
  expect(sent).toEqual(['a', 'x']);
  has.keyboard = false;
  held.first(7);
  type(7, 'd');
  expect(sent).toEqual(['a', 'x', 'b>7', 'c>7', 'd']);
  // It has the keyboard back: the window's keys are its own again.
  between('e');
  // As they are for someone who goes there after a press.
  has.keyboard = true;
  held.hold(1, 7);
  vi.advanceTimersByTime(2);
  has.keyboard = false;
  vi.advanceTimersByTime(2);
  has.keyboard = true;
  between('f');
  expect(sent.slice(5)).toEqual(['e', 'f']);
  // A slow computer gives it back late: the key is still that page's.
  held.hold(1, 7);
  vi.advanceTimersByTime(300);
  between('g');
  has.keyboard = false;
  vi.advanceTimersByTime(2);
  expect(sent.slice(7)).toEqual(['g>7']);
});
