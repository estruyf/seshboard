import { describe, expect, it } from 'vitest';
import { buttonMessage, CHANNEL_SETTLE_MS, channelKeys, createFrameCoalescer, createThrottle, heldAfter, HOLD_RENEW_MS, keyMessage, releaseMessage, settleDelay, SNAPSHOT_MESSAGE, touchMessage, touchPoint } from './liveInput.ts';

describe('touchPoint', () => {
  // A 100x200 screen in a 200x200 box: bars of 50 px left and right.
  const box = { width: 200, height: 200 };
  const screen = { width: 100, height: 200 };

  it('maps a pointer on the letterboxed picture to 0..1', () => {
    expect(touchPoint(box, screen, { x: 100, y: 100 }, 'began')).toEqual({ x: 0.5, y: 0.5 });
    expect(touchPoint(box, screen, { x: 50, y: 0 }, 'began')).toEqual({ x: 0, y: 0 });
  });

  it('does not begin a touch on the bars', () => {
    expect(touchPoint(box, screen, { x: 20, y: 100 }, 'began')).toBeNull();
  });

  it('clamps a touch that has begun to the nearest edge, even outside the box', () => {
    expect(touchPoint(box, screen, { x: 20, y: 100 }, 'moved')).toEqual({ x: 0, y: 0.5 });
    expect(touchPoint(box, screen, { x: 400, y: -30 }, 'ended')).toEqual({ x: 1, y: 0 });
    expect(touchPoint(box, screen, { x: 100, y: 900 }, 'cancelled')).toEqual({ x: 0.5, y: 1 });
  });

  it('has no point before the screen has a size', () => {
    expect(touchPoint(box, { width: 0, height: 0 }, { x: 100, y: 100 }, 'moved')).toBeNull();
  });
});

describe('channel messages', () => {
  it('encodes touches as SimDeck takes them, rounded to four decimals', () => {
    expect(touchMessage({ x: 0.123456, y: 1 }, 'began')).toEqual({ type: 'touch', x: 0.1235, y: 1, phase: 'began' });
    expect(JSON.stringify(touchMessage({ x: 0.5, y: 0.25 }, 'moved'))).toBe('{"type":"touch","x":0.5,"y":0.25,"phase":"moved"}');
  });

  it('sends keys as their HID usage', () => {
    expect(keyMessage('backspace')).toEqual({ type: 'key', keyCode: 42 });
    expect(keyMessage('enter')).toEqual({ type: 'key', keyCode: 40 });
    expect(keyMessage('down')).toEqual({ type: 'key', keyCode: 81 });
  });

  it('has Home on the channel, and leaves Back and Lock to requests', () => {
    expect(buttonMessage('home')).toEqual({ type: 'home' });
    expect(buttonMessage('back')).toBeNull();
    expect(buttonMessage('lock')).toBeNull();
  });

  it('asks for a fresh frame with streamControl', () => {
    expect(JSON.stringify(SNAPSHOT_MESSAGE)).toBe('{"type":"streamControl","snapshot":true}');
  });
});

describe('createThrottle', () => {
  it('lets the first call through, then one per interval', () => {
    const ok = createThrottle();
    expect(ok(1000)).toBe(true);
    expect(ok(1001)).toBe(false);
    expect(ok(1000 + HOLD_RENEW_MS - 1)).toBe(false);
    expect(ok(1000 + HOLD_RENEW_MS)).toBe(true);
    expect(ok(1000 + HOLD_RENEW_MS + 10)).toBe(false);
  });
});

describe('createFrameCoalescer', () => {
  const make = () => {
    const sent: number[] = [];
    const frames = new Map<number, () => void>();
    let next = 1;
    const coalescer = createFrameCoalescer<number>(
      (value) => sent.push(value),
      (callback) => (frames.set(next, callback), next++),
      (handle) => frames.delete(handle),
    );
    const frame = () => {
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) callback();
    };
    return { sent, coalescer, frame, frames };
  };

  it('sends the latest value once per frame', () => {
    const { sent, coalescer, frame } = make();
    coalescer.push(1);
    coalescer.push(2);
    coalescer.push(3);
    expect(sent).toEqual([]);
    frame();
    expect(sent).toEqual([3]);
    frame();
    expect(sent).toEqual([3]);
    coalescer.push(4);
    frame();
    expect(sent).toEqual([3, 4]);
  });

  it('flushes what waits at once, and drops it', () => {
    const { sent, coalescer, frame, frames } = make();
    coalescer.push(1);
    coalescer.flush();
    expect(sent).toEqual([1]);
    expect(frames.size).toBe(0);
    coalescer.flush();
    expect(sent).toEqual([1]);
    coalescer.push(2);
    coalescer.drop();
    frame();
    expect(sent).toEqual([1]);
  });
});

describe('ordering with SimDeck', () => {
  it('keeps keys and Home off the channel on Android, where each is a slow adb call', () => {
    expect(channelKeys('ios')).toBe(true);
    expect(channelKeys('android')).toBe(false);
  });

  it('lets a REST request wait until the last channel message has run', () => {
    expect(settleDelay(1000, 1000)).toBe(CHANNEL_SETTLE_MS);
    expect(settleDelay(1000, 1060)).toBe(CHANNEL_SETTLE_MS - 60);
    expect(settleDelay(1000, 1000 + CHANNEL_SETTLE_MS + 5)).toBe(0);
    expect(settleDelay(-Infinity, 5)).toBe(0);
  });
});

describe('a touch held down', () => {
  const a = { x: 0.1, y: 0.2 };
  const b = { x: 0.3, y: 0.4 };

  it('is held from began through moves, and let go on ended or cancelled', () => {
    let held = heldAfter(null, a, 'began', true);
    expect(held).toEqual(a);
    held = heldAfter(held, b, 'moved', true);
    expect(held).toEqual(b);
    expect(heldAfter(held, b, 'ended', true)).toBeNull();
    expect(heldAfter(held, b, 'cancelled', true)).toBeNull();
  });

  it('stays as it was when the message did not go', () => {
    expect(heldAfter(a, b, 'ended', false)).toEqual(a);
    expect(heldAfter(null, a, 'began', false)).toBeNull();
  });

  it('is let go with cancelled where it last was', () => {
    expect(releaseMessage(b)).toEqual({ type: 'touch', x: 0.3, y: 0.4, phase: 'cancelled' });
    expect(releaseMessage(null)).toBeNull();
  });
});
