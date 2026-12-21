import { useRef, type MouseEvent, type PointerEvent } from 'react';
import { isTap, type TapStart } from '../lib/tap.ts';

/** What does something of its own on a tap. */
const OWN_ACTION = 'a,button,input,textarea,select,summary,label,img,iframe,[role=button]';

const selecting = () => window.getSelection()?.isCollapsed === false;

/** A single tap with a finger on what a message says (`within`), and on nothing there with an action of its own. The handlers go on the element around it. */
export function useMessageTap(within: string, onTap: ((event: MouseEvent<HTMLElement>) => void) | null) {
  const start = useRef<TapStart | null>(null);
  return {
    // Before anything stops it, and before the phone drops the selection.
    onPointerDownCapture: (event: PointerEvent<HTMLElement>) => {
      start.current = event.isPrimary ? { x: event.clientX, y: event.clientY, at: event.timeStamp, mouse: event.pointerType === 'mouse', busy: selecting() || document.querySelector('[role=menu]') !== null } : null;
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      const from = start.current;
      start.current = null;
      const target = event.target as Element;
      if (!onTap || !target.closest(within) || target.closest(OWN_ACTION)) return;
      if (isTap(from, { x: event.clientX, y: event.clientY, at: event.timeStamp, selected: selecting() })) onTap(event);
    },
  };
}
