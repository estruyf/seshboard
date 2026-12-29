import { describe, expect, it } from 'vitest';
import { isAtEnd, scrolledUp, stillUnderFinger } from './followEnd.ts';

const at = (scrollTop: number, scrollHeight = 2_000) => ({ scrollTop, scrollHeight, clientHeight: 500 });

describe('following the end of a conversation', () => {
  it('is at the end within a line or two of it, and past it', () => {
    expect([1_500, 1_421, 1_520].map((top) => isAtEnd(at(top)))).toEqual([true, true, true]);
    expect(isAtEnd(at(1_420))).toBe(false);
  });

  it('keeps following when the content grew under it', () => {
    expect(scrolledUp(at(1_500, 2_400), 1_500)).toBe(false);
  });

  it('knows a scroll up before its event came', () => {
    expect(scrolledUp(at(300, 2_400), 1_500)).toBe(true);
  });

  it('is not fooled by content that shrank, which moves you up to the new end', () => {
    expect(scrolledUp(at(1_000, 1_500), 1_500)).toBe(false);
  });
});

describe('a list under a finger', () => {
  function list() {
    const el = new EventTarget();
    let lifts = 0;
    const finger = stillUnderFinger(el, () => lifts++);
    const send = (type: string, touches: number) => el.dispatchEvent(Object.assign(new Event(type), { touches: Array(touches).fill({}) }));
    return { finger, send, lifts: () => lifts };
  }

  it('waits until the finger lifts, and then does once what was asked meanwhile', () => {
    const l = list();
    expect(l.finger.waits()).toBe(false);
    l.send('touchstart', 1);
    expect([l.finger.waits(), l.finger.waits()]).toEqual([true, true]);
    expect(l.lifts()).toBe(0);
    l.send('touchend', 0);
    expect(l.lifts()).toBe(1);
    expect(l.finger.waits()).toBe(false);
  });

  it('does nothing on a lift when nothing was asked', () => {
    const l = list();
    l.finger.waits();
    l.send('touchstart', 1);
    l.send('touchend', 0);
    expect(l.lifts()).toBe(0);
  });

  it('goes on when the phone takes the finger', () => {
    const l = list();
    l.send('touchstart', 1);
    l.finger.waits();
    l.send('touchcancel', 0);
    expect(l.lifts()).toBe(1);
    expect(l.finger.waits()).toBe(false);
  });

  it('lets go when the message under the finger left the page: its end no longer reaches the list', () => {
    const el = new EventTarget();
    const row = new EventTarget();
    const finger = stillUnderFinger(el, () => {});
    const start = Object.assign(new Event('touchstart'), { touches: [{}] });
    Object.defineProperty(start, 'target', { value: row });
    el.dispatchEvent(start);
    expect(finger.waits()).toBe(true);
    row.dispatchEvent(new Event('touchend'));
    expect(finger.waits()).toBe(false);
  });

  it('waits for nothing once stopped', () => {
    const l = list();
    l.send('touchstart', 1);
    l.finger.waits();
    l.finger.stop();
    l.send('touchend', 0);
    l.send('touchstart', 1);
    expect(l.finger.waits()).toBe(false);
    expect(l.lifts()).toBe(0);
  });
});
