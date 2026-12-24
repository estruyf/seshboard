import { useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import type { AgentPageAct } from '@seshboard/protocol/client';
import { holdTyping } from '../../lib/holdTyping.ts';
import { matches } from '../../lib/shortcuts.ts';
import { throttled } from '../../lib/throttled.ts';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { pageKeyOf } from './pageKeys.ts';

/** Moves and scrolls go at most this often: a picture takes longer to come back. */
const MOVE_MS = 50;
/** The most text one line to that computer takes (`AgentPageAct`). */
const TEXT_MAX = 100_000;
const SCROLL_MAX = 10_000;

interface AgentPagePadProps {
  label: string;
  onAct(act: AgentPageAct): void;
  onGiveBack(): void;
}

/**
 * Over the picture of a page on another computer you took over: what you do here happens there. A text area nobody sees,
 * so an input method, dictation and pasting work as in any field.
 */
export function AgentPagePad({ label, onAct, onGiveBack }: AgentPagePadProps) {
  const area = useRef<HTMLTextAreaElement>(null);
  const act = useStableCallback(onAct);
  const down = useRef(false);
  const moves = useMemo(() => throttled<AgentPageAct>(MOVE_MS, act), [act]);
  const placeOf = (event: { clientX: number; clientY: number }) => {
    const box = area.current!.getBoundingClientRect();
    const part = (at: number, from: number, size: number) => Math.min(1, Math.max(0, (at - from) / (size || 1)));
    return { x: part(event.clientX, box.left, box.width), y: part(event.clientY, box.top, box.height) };
  };

  useEffect(() => {
    const el = area.current!;
    el.focus({ preventScroll: true });
    const turned = { x: 0, y: 0 };
    const clamp = (n: number) => Math.min(SCROLL_MAX, Math.max(-SCROLL_MAX, n));
    const scrolls = throttled<{ x: number; y: number }>(MOVE_MS, (place) => {
      act({ scroll: { x: clamp(turned.x), y: clamp(turned.y) }, ...place });
      turned.x = turned.y = 0;
    });
    // React's own wheel listener can't stop the panel from scrolling too.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      turned.x += event.deltaX;
      turned.y += event.deltaY;
      scrolls.push(placeOf(event));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      scrolls.cancel();
      moves.cancel();
    };
  }, [act, moves]);

  // Gone while you type in it, whatever the reason: taken back, cut off, or no page any more. A layout effect, as it still
  // has the focus then. Giving the page back yourself moves the focus first.
  useLayoutEffect(() => {
    const el = area.current!;
    return () => {
      if (document.activeElement === el) holdTyping('You no longer use the page. What you type goes nowhere. Esc leaves this.');
    };
  }, []);

  const onMouseDown = (event: MouseEvent) => {
    event.preventDefault();
    area.current?.focus({ preventScroll: true });
    if (event.button !== 0) return;
    moves.cancel();
    down.current = true;
    act({ mouse: 'down', ...placeOf(event), clicks: Math.min(event.detail || 1, 3) });
  };
  const onMouseUp = (event: MouseEvent) => {
    if (event.button !== 0 || !down.current) return;
    moves.cancel();
    down.current = false;
    const place = placeOf(event);
    act({ mouse: 'drag', ...place, clicks: 1 });
    act({ mouse: 'up', ...place, clicks: Math.min(event.detail || 1, 3) });
  };
  const type = () => {
    const el = area.current!;
    const text = el.value;
    el.value = '';
    for (let i = 0; i < text.length; i += TEXT_MAX) act({ text: text.slice(i, i + TEXT_MAX) });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const back = matches(event.nativeEvent, 'agent-page.give-back');
    const key = back ? null : pageKeyOf(event);
    if (!back && !key) return;
    event.preventDefault();
    event.stopPropagation();
    if (back) onGiveBack();
    else act(key!);
  };

  return (
    <textarea
      ref={area}
      aria-label={label}
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      className="absolute inset-0 size-full cursor-default resize-none opacity-0"
      onPointerDown={(event) => event.button === 0 && event.currentTarget.setPointerCapture(event.pointerId)}
      onMouseDown={onMouseDown}
      onMouseMove={(event) => moves.push({ mouse: down.current ? 'drag' : 'move', ...placeOf(event), clicks: 1 })}
      onMouseUp={onMouseUp}
      onContextMenu={(event) => event.preventDefault()}
      onDrop={(event) => event.preventDefault()}
      onKeyDown={onKeyDown}
      onInput={(event) => !(event.nativeEvent as InputEvent).isComposing && type()}
      onCompositionEnd={type}
      data-agent-page-pad
    />
  );
}
