import type { AgentPageAct } from '@seshboard/protocol/client';
import { throttled } from '../../lib/throttled.ts';

/** Moves and scrolls go at most this often: a picture takes longer to come back. */
const MOVE_MS = 50;
/** The most text one line to that computer takes (`AgentPageAct`). */
const TEXT_MAX = 100_000;
const SCROLL_MAX = 10_000;

export interface Place {
  x: number;
  y: number;
}

/** Where a pointer is in the picture, as a part of its width and height. Outside it (a drag that goes on), the nearest edge. */
export function placeIn(box: { left: number; top: number; width: number; height: number }, at: { clientX: number; clientY: number }): Place {
  const part = (n: number, from: number, size: number) => Math.min(1, Math.max(0, (n - from) / (size || 1)));
  return { x: part(at.clientX, box.left, box.width), y: part(at.clientY, box.top, box.height) };
}

/**
 * What was typed in the text area, which it leaves empty. Nothing while an input method is still composing, and nothing
 * of undo and redo: Chromium keeps what was typed before, also a password, and would bring it back in another field.
 */
export function takeTyped(area: { value: string }, input: { isComposing?: boolean; inputType?: string }): AgentPageAct[] {
  if (input.isComposing) return [];
  const text = input.inputType?.startsWith('history') ? '' : area.value;
  area.value = '';
  return Array.from({ length: Math.ceil(text.length / TEXT_MAX) }, (_, i) => ({ text: text.slice(i * TEXT_MAX, (i + 1) * TEXT_MAX) }));
}

/** The pointer over the picture: moves and scrolls now and then, a press and a release at once and in their order. */
export class PadPointer {
  private down = false;
  private turned = { x: 0, y: 0 };
  private over: Place = { x: 0, y: 0 };
  private readonly moves;
  private readonly scrolls;

  constructor(private readonly act: (act: AgentPageAct) => void) {
    this.moves = throttled<Place>(MOVE_MS, (place) => act({ mouse: this.down ? 'drag' : 'move', ...place, clicks: 1 }));
    this.scrolls = throttled<null>(MOVE_MS, () => this.scroll());
  }

  move(place: Place): void {
    this.moves.push(place);
  }

  wheel(delta: { deltaX: number; deltaY: number }, place: Place): void {
    this.turned.x += delta.deltaX;
    this.turned.y += delta.deltaY;
    this.over = place;
    this.scrolls.push(null);
  }

  press(place: Place, clicks: number): void {
    this.moves.cancel();
    this.flush();
    this.down = true;
    this.act({ mouse: 'down', ...place, clicks: Math.min(clicks || 1, 3) });
  }

  /** What was scrolled goes now, before a press or a key: else that lands on something else. */
  flush(): void {
    this.scrolls.cancel();
    this.scroll();
  }

  release(place: Place, clicks: number): void {
    if (!this.down) return;
    this.moves.cancel();
    this.down = false;
    this.act({ mouse: 'drag', ...place, clicks: 1 });
    this.act({ mouse: 'up', ...place, clicks: Math.min(clicks || 1, 3) });
  }

  stop(): void {
    this.moves.cancel();
    this.scrolls.cancel();
  }

  private scroll(): void {
    const { x, y } = this.turned;
    if (!x && !y) return;
    this.turned = { x: 0, y: 0 };
    const clamp = (n: number) => Math.min(SCROLL_MAX, Math.max(-SCROLL_MAX, n));
    this.act({ scroll: { x: clamp(x), y: clamp(y) }, ...this.over });
  }
}
