import { useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import type { AgentPageAct } from '@seshboard/protocol/client';
import { holdTyping } from '../../lib/holdTyping.ts';
import { matches, modKey } from '../../lib/shortcuts.ts';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { pageKeyOf } from './pageKeys.ts';
import { PadPointer, placeIn, takeTyped } from './pagePadInput.ts';

/** How long after a shortcut the view can still go because of it. */
const LEFT_MS = 300;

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
  /** When you last pressed a shortcut of Seshboard's own here. */
  const shortcutAt = useRef(-Infinity);
  const act = useStableCallback(onAct);
  const pointer = useMemo(() => new PadPointer(act), [act]);
  const placeOf = (event: { clientX: number; clientY: number }) => placeIn(area.current!.getBoundingClientRect(), event);

  useEffect(() => {
    const el = area.current!;
    // It also comes back by itself, after a moment without a picture: never out of a field you went on in.
    const at = document.activeElement;
    if (!at || at === document.body || at.closest('[data-agent-page-panel], [data-typing-held]')) el.focus({ preventScroll: true });
    // React's own wheel listener can't stop the panel from scrolling too.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      pointer.wheel(event, placeOf(event));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      pointer.stop();
    };
  }, [pointer]);

  // Gone while you type in it, whatever the reason: taken back, cut off, or no page any more. A layout effect, as it still
  // has the focus then. Giving the page back yourself moves the focus first, and with a shortcut to another view you left it yourself.
  useLayoutEffect(() => {
    const el = area.current!;
    return () => {
      if (document.activeElement === el && performance.now() - shortcutAt.current > LEFT_MS) holdTyping('You no longer use the page. What you type goes nowhere. Esc leaves this.');
    };
  }, []);

  const onMouseDown = (event: MouseEvent) => {
    event.preventDefault();
    area.current?.focus({ preventScroll: true });
    if (event.button === 0) pointer.press(placeOf(event), event.detail);
  };
  const type = (composing: boolean) => {
    const typed = takeTyped(area.current!, composing);
    if (typed.length) pointer.flush();
    typed.forEach(act);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const back = matches(event.nativeEvent, 'agent-page.give-back');
    const key = back ? null : pageKeyOf(event);
    // Not Ctrl+Alt: on Windows that is how some characters are typed.
    if (!back && !key && modKey(event) && !(event.ctrlKey && event.altKey)) shortcutAt.current = performance.now();
    if (!back && !key) return;
    event.preventDefault();
    event.stopPropagation();
    if (back) return onGiveBack();
    pointer.flush();
    act(key!);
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
      onMouseMove={(event) => pointer.move(placeOf(event))}
      onMouseUp={(event) => event.button === 0 && pointer.release(placeOf(event), event.detail)}
      onContextMenu={(event) => event.preventDefault()}
      onDrop={(event) => event.preventDefault()}
      onKeyDown={onKeyDown}
      onInput={(event) => type((event.nativeEvent as InputEvent).isComposing)}
      onCompositionEnd={() => type(false)}
      data-agent-page-pad
    />
  );
}
