import { describe, expect, it } from 'vitest';
import { followReplySwipe, SWIPE_MOST } from './replySwipe.ts';

/** A message with a finger on it. `at` is ms after the finger came down. */
function message({ busy = false, selecting = () => false }: { busy?: boolean; selecting?: () => boolean } = {}) {
  const el = new EventTarget();
  const dragged: number[] = [];
  let replies = 0;
  const off = followReplySwipe(el, { busy: () => busy, selecting, onDrag: (dx) => dragged.push(dx), onReply: () => replies++ });
  /** Whether the browser may still scroll with it. */
  const send = (type: string, points: [number, number][], { at = 0, cancelable = true, target }: { at?: number; cancelable?: boolean; /** What the finger is on, when it is not the message itself. */ target?: EventTarget } = {}) => {
    const event = new Event(type, { cancelable });
    Object.defineProperty(event, 'timeStamp', { value: 1_000 + at });
    if (target) Object.defineProperty(event, 'target', { value: target });
    Object.assign(event, { touches: points.map(([clientX, clientY], identifier) => ({ clientX, clientY, identifier })) });
    return el.dispatchEvent(event);
  };
  return { el, off, dragged, replies: () => replies, send, down: (x = 100, y = 300) => send('touchstart', [[x, y]]), move: (x: number, y: number, options = {}) => send('touchmove', [[x, y]], options), up: () => send('touchend', []) };
}

describe('a swipe on a message to reply', () => {
  it('replies past the threshold and lets go of the message', () => {
    const m = message();
    m.down();
    m.move(130, 302);
    m.move(170, 304);
    m.up();
    expect(m.dragged).toEqual([30, 70, 0]);
    expect(m.replies()).toBe(1);
  });

  it('keeps every move from the browser once the finger goes right, however it slants after', () => {
    const m = message();
    m.down();
    expect(m.move(104, 302)).toBe(true);
    expect(m.move(112, 306)).toBe(false);
    expect(m.move(150, 345)).toBe(false);
    expect(m.move(175, 390)).toBe(false);
    m.up();
    expect(m.replies()).toBe(1);
  });

  it('goes on through a pointercancel once it is a swipe', () => {
    const m = message();
    m.down();
    m.move(120, 306);
    m.el.dispatchEvent(new Event('pointercancel'));
    m.move(180, 320);
    m.up();
    expect(m.dragged).toEqual([20, SWIPE_MOST, 0]);
    expect(m.replies()).toBe(1);
  });

  it('leaves a finger that starts up or down to the scroll until it lifts', () => {
    const m = message();
    m.down();
    expect(m.move(104, 312)).toBe(true);
    expect(m.move(190, 314)).toBe(true);
    m.up();
    expect(m.dragged).toEqual([]);
    expect(m.replies()).toBe(0);
  });

  it('does not reply when it goes back, stops short or the phone takes the finger', () => {
    const m = message();
    m.down();
    m.move(180, 300);
    m.move(130, 300);
    m.up();
    m.down();
    m.move(140, 300);
    m.up();
    m.down();
    m.move(180, 300);
    m.send('touchcancel', []);
    m.up();
    expect(m.replies()).toBe(0);
    expect(m.dragged.at(-1)).toBe(0);
  });

  it('stays out of the way of a scroll that still glides, a long press, selected text, code, the edge and two fingers', () => {
    const gliding = message();
    gliding.down();
    gliding.move(120, 300, { cancelable: false });
    gliding.move(180, 300, { cancelable: false });
    gliding.up();
    const pressed = message();
    pressed.down();
    expect(pressed.move(180, 300, { at: 600 })).toBe(true);
    pressed.up();
    const selected = message({ selecting: () => true });
    selected.down();
    expect(selected.move(180, 300)).toBe(true);
    selected.up();
    const code = message({ busy: true });
    code.down();
    expect(code.move(180, 300)).toBe(true);
    code.up();
    const edge = message();
    edge.down(10);
    expect(edge.move(90, 300)).toBe(true);
    edge.up();
    const pinch = message();
    pinch.down();
    pinch.move(180, 300);
    pinch.send('touchstart', [[180, 300], [250, 300]]);
    pinch.up();
    expect([gliding, pressed, selected, code, edge, pinch].map((m) => m.replies())).toEqual([0, 0, 0, 0, 0, 0]);
    expect(pinch.dragged).toEqual([80, 0]);
  });

  it('takes a finger over as soon as the browser lets it', () => {
    const m = message();
    m.down();
    m.move(115, 306, { cancelable: false });
    expect(m.move(130, 312)).toBe(false);
    m.move(170, 320);
    m.up();
    expect(m.dragged).toEqual([30, 70, 0]);
    expect(m.replies()).toBe(1);
  });

  /** A finger on a picture in the message, which hears what is sent to it. `listeners`: how many it has now. */
  function onPicture() {
    const m = message();
    const picture = new EventTarget();
    const heard = new Set<unknown>();
    const { addEventListener, removeEventListener } = picture;
    picture.addEventListener = (type, listener) => (heard.add(listener), addEventListener.call(picture, type, listener));
    picture.removeEventListener = (type, listener) => (heard.delete(listener), removeEventListener.call(picture, type, listener));
    const down = () => m.send('touchstart', [[100, 300]], { target: picture });
    return { ...m, down, listeners: () => heard.size, lift: (type = 'touchend') => picture.dispatchEvent(Object.assign(new Event(type), { touches: [] })) };
  }

  it('ends when what is under the finger left the page, so its lift never reaches the message', () => {
    const m = onPicture();
    m.down();
    m.move(180, 300);
    m.lift();
    expect(m.dragged).toEqual([80, 0]);
    expect(m.replies()).toBe(1);
    m.down();
    m.move(180, 300);
    m.lift('touchcancel');
    expect(m.dragged).toEqual([80, 0, 80, 0]);
    expect(m.replies()).toBe(1);
  });

  it('replies once to a lift that reaches the message too', () => {
    const m = onPicture();
    m.down();
    m.move(180, 300);
    m.lift();
    m.up();
    expect(m.dragged).toEqual([80, 0]);
    expect(m.replies()).toBe(1);
  });

  it('leaves nothing listening under the finger once the touch is over', () => {
    const m = onPicture();
    m.down();
    expect(m.listeners()).toBe(2);
    m.lift();
    expect(m.listeners()).toBe(0);
    m.down();
    m.move(104, 312);
    m.lift();
    expect(m.listeners()).toBe(0);
    m.down();
    m.send('touchstart', [[100, 300], [250, 300]]);
    expect(m.listeners()).toBe(0);
    m.down();
    m.off();
    expect(m.listeners()).toBe(0);
  });

  it('stays a swipe back past where it started, until the finger lifts', () => {
    const m = message();
    m.down();
    m.move(180, 300);
    m.move(60, 300);
    expect(m.dragged).toEqual([80, 1]);
    m.up();
    expect(m.dragged).toEqual([80, 1, 0]);
    expect(m.replies()).toBe(0);
  });

  it('stops listening', () => {
    const m = message();
    m.off();
    m.down();
    expect(m.move(180, 300)).toBe(true);
    m.up();
    expect(m.replies()).toBe(0);
  });
});
