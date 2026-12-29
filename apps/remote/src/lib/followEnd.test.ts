import { describe, expect, it } from 'vitest';
import { isAtEnd, isAtEndSince, scrolledUp, stillUnderFinger } from './followEnd.ts';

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

describe('at the end, since a finger landed there', () => {
  const landed = 1_500;

  it('is what came in under the finger, also after a small move up or down', () => {
    expect(isAtEndSince(at(1_494, 2_100), landed)).toBe(true);
    expect(isAtEndSince(at(1_510, 2_100), landed)).toBe(true);
  });

  it('is not a scroll up on purpose', () => {
    expect(isAtEndSince(at(1_420), landed)).toBe(false);
    expect(isAtEndSince(at(1_400, 2_100), landed)).toBe(false);
  });

  it('is the end it has now too, once you scroll down to it', () => {
    expect(isAtEndSince(at(2_400, 3_000), landed)).toBe(true);
  });

  it('is a view that got smaller, as when the keyboard comes up, but not a scroll up in it', () => {
    expect(isAtEndSince({ ...at(1_500), clientHeight: 200 }, landed)).toBe(true);
    expect(isAtEndSince({ ...at(1_400), clientHeight: 200 }, landed)).toBe(false);
  });

  it('is only the end it has now without a finger', () => {
    expect(isAtEndSince(at(1_500, 2_100), null)).toBe(false);
    expect(isAtEndSince(at(1_600, 2_100), null)).toBe(true);
  });
});

describe('a list under a finger', () => {
  /** A list at its end. `lifts`: what each lift said about being at the end. */
  function list({ following = true } = {}) {
    const el = Object.assign(new EventTarget(), at(1_500));
    const lifts: boolean[] = [];
    const waiting: boolean[] = [];
    const finger = stillUnderFinger(el, () => following, (atEnd) => {
      lifts.push(atEnd);
      waiting.push(finger.waits());
    });
    /** `on`: what the event is about, the list itself or a message in it. `same`: the fingers still on that. */
    const send = (type: string, touches: number, { on = el as EventTarget, same = 0 } = {}) => {
      const event = Object.assign(new Event(type), { touches: Array(touches).fill({}), targetTouches: Array(same).fill({}) });
      Object.defineProperty(event, 'target', { value: on });
      el.dispatchEvent(event);
    };
    return { el, finger, send, lifts, waiting };
  }

  it('waits until the finger lifts, and then does once what was asked meanwhile', () => {
    const l = list();
    expect(l.finger.waits()).toBe(false);
    l.send('touchstart', 1);
    expect([l.finger.waits(), l.finger.waits()]).toEqual([true, true]);
    expect(l.lifts).toEqual([]);
    l.send('touchend', 0);
    expect(l.lifts).toEqual([true]);
    // What was put off asks again: it may go now.
    expect(l.waiting).toEqual([false]);
  });

  it('does nothing on a lift when nothing was asked', () => {
    const l = list();
    l.finger.waits();
    l.send('touchstart', 1);
    l.send('touchend', 0);
    expect(l.lifts).toEqual([]);
  });

  it('goes on when the phone takes the finger', () => {
    const l = list();
    l.send('touchstart', 1);
    l.finger.waits();
    l.send('touchcancel', 0);
    expect(l.lifts).toEqual([true]);
    expect(l.finger.waits()).toBe(false);
  });

  /** A finger that moves the list by `up`, gets `more` under it, moves by `then` and lifts: at the end after it? */
  const follows = (up: number, more: number, then: number, options = {}) => {
    const l = list(options);
    l.send('touchstart', 1);
    l.el.scrollTop -= up;
    l.el.scrollHeight += more;
    l.finger.waits();
    l.el.scrollTop -= then;
    const during = l.finger.atEnd();
    l.send('touchend', 0);
    expect(l.lifts).toEqual([during]);
    return during;
  };

  it('still follows what came in after a finger that hardly moved', () => {
    expect(follows(5, 100, 1)).toBe(true);
    expect(follows(0, 100, -10)).toBe(true);
  });

  it('stops following after a scroll up on purpose, and does not start for one who reads further up', () => {
    expect(follows(90, 100, 0)).toBe(false);
    expect(follows(5, 100, 80)).toBe(false);
    expect(follows(0, 100, 0, { following: false })).toBe(false);
  });

  it('judges by the end it has now once the finger lifted', () => {
    const l = list();
    l.send('touchstart', 1);
    l.send('touchend', 0);
    l.el.scrollHeight += 100;
    expect(l.finger.atEnd()).toBe(false);
  });

  it('holds until the first finger lifts, whatever a second one does', () => {
    const l = list();
    l.send('touchstart', 1);
    l.finger.waits();
    l.send('touchstart', 2, { same: 2 });
    l.send('touchend', 1, { same: 1 });
    expect(l.finger.waits()).toBe(true);
    // On something inside what the first one is on.
    l.send('touchend', 1, { on: new EventTarget() });
    expect(l.finger.waits()).toBe(true);
    // One that is still down elsewhere doesn't keep it.
    l.send('touchend', 1);
    expect(l.finger.waits()).toBe(false);
    expect(l.lifts).toEqual([true]);
  });

  it('lets go when the message under the finger left the page: its end no longer reaches the list', () => {
    const l = list();
    const row = new EventTarget();
    l.send('touchstart', 1, { on: row });
    expect(l.finger.waits()).toBe(true);
    row.dispatchEvent(Object.assign(new Event('touchend'), { targetTouches: [] }));
    expect(l.finger.waits()).toBe(false);
  });

  it('waits for nothing once stopped', () => {
    const l = list();
    l.send('touchstart', 1);
    l.finger.waits();
    l.finger.stop();
    l.send('touchend', 0);
    l.send('touchstart', 1);
    expect(l.finger.waits()).toBe(false);
    expect(l.lifts).toEqual([]);
  });
});
