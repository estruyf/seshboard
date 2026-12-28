import { describe, expect, it } from 'vitest';
import { pageEvents } from './pageInput.ts';

const VIEW = { width: 800, height: 600 };

describe('pageEvents', () => {
  it('puts a part of the picture on the page’s own pixels, the far edge included', () => {
    expect(pageEvents({ mouse: 'down', x: 0.5, y: 0.25, clicks: 2 }, VIEW)).toEqual([
      { type: 'mouseMove', x: 400, y: 150 },
      { type: 'mouseDown', x: 400, y: 150, button: 'left', clickCount: 2 },
    ]);
    expect(pageEvents({ mouse: 'up', x: 1, y: 1, clicks: 1 }, VIEW)).toEqual([{ type: 'mouseUp', x: 799, y: 599, button: 'left', clickCount: 1 }]);
  });

  it('drags with the button down, and scrolls the way the wheel turned', () => {
    expect(pageEvents({ mouse: 'drag', x: 0, y: 0, clicks: 1 }, VIEW)).toEqual([{ type: 'mouseMove', x: 0, y: 0, button: 'left', modifiers: ['leftbuttondown'] }]);
    expect(pageEvents({ scroll: { x: 5, y: 120 }, x: 0, y: 0 }, VIEW)).toEqual([{ type: 'mouseWheel', x: 0, y: 0, deltaX: -5, deltaY: -120, canScroll: true }]);
  });

  it('presses named keys, with Shift too, and leaves text and Select all to the page', () => {
    expect(pageEvents({ key: 'Tab', shift: true }, VIEW)).toEqual([{ type: 'keyDown', keyCode: 'Tab', modifiers: ['shift'] }, { type: 'keyUp', keyCode: 'Tab', modifiers: ['shift'] }]);
    expect(pageEvents({ key: 'SelectAll', shift: false }, VIEW)).toEqual([]);
    expect(pageEvents({ text: 'hello' }, VIEW)).toEqual([]);
  });
});
