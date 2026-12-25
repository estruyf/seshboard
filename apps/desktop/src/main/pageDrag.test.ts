import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageDrag } from './pageDrag.ts';

const LINK = { items: [] };

describe('PageDrag', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const setup = () => {
    const sent: string[] = [];
    const drag = new PageDrag(async (method, params) => {
      const { type, x, y, enabled } = params as { type?: string; x?: number; y?: number; enabled?: boolean };
      sent.push(method === 'Input.dispatchDragEvent' ? `${type} ${x},${y}` : `catch ${enabled}`);
    });
    return { drag, sent };
  };

  it('hands what a page drags to the page itself, and drops it where the button comes up', async () => {
    const { drag, sent } = setup();
    await drag.press({ x: 1, y: 1 });
    expect(drag.move({ x: 2, y: 2 })).toBe(false);
    drag.started(LINK);
    expect(drag.move({ x: 3, y: 3 })).toBe(true);
    await drag.release({ x: 4, y: 4 });
    expect(sent).toEqual(['catch true', 'dragEnter 2,2', 'dragOver 3,3', 'dragOver 4,4', 'drop 4,4']);
    expect(drag.move({ x: 5, y: 5 })).toBe(false);
  });

  it('is only on around a press, and ends a drag that starts after it', async () => {
    const { drag, sent } = setup();
    await drag.press({ x: 1, y: 1 });
    await drag.release({ x: 2, y: 2 });
    drag.started(LINK);
    expect(sent.splice(0)).toEqual(['catch true', 'dragCancel 2,2']);
    // A double click: the second press keeps it on.
    await drag.press({ x: 2, y: 2 });
    vi.advanceTimersByTime(1_000);
    expect(sent.splice(0)).toEqual(['catch true']);
    await drag.release({ x: 2, y: 2 });
    vi.advanceTimersByTime(1_000);
    expect(sent).toEqual(['catch false']);
  });

  it('ends with the watching', async () => {
    const { drag, sent } = setup();
    drag.end();
    expect(sent).toEqual([]);
    await drag.press({ x: 1, y: 1 });
    drag.started(LINK);
    drag.end();
    expect(sent).toEqual(['catch true', 'dragEnter 1,1', 'dragCancel 1,1', 'catch false']);
  });
});
