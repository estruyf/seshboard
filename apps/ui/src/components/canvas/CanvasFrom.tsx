import { createContext, useContext } from 'react';
import type { CanvasIconInfo, CanvasMessageView } from '@seshboard/protocol/client';
import { CanvasIcon } from './CanvasIcon.tsx';

/** The canvas a message came from, where the conversation can show it: its icon now, and what a click does. */
export interface CanvasOrigin {
  icon: CanvasIconInfo | null;
  open: (() => void) | null;
}

/** How a conversation finds the canvas of a message; null (or no answer) shows the name alone. */
export const CanvasOriginContext = createContext<((message: CanvasMessageView) => CanvasOrigin | null) | null>(null);

/**
 * Over a message a canvas sent (`host.send`): its icon and name, which open the canvas. In the bubble's own colour, so it
 * reads on the accent too.
 */
export function CanvasFrom({ message, className = '' }: { message: CanvasMessageView; className?: string }) {
  const origin = useContext(CanvasOriginContext)?.(message) ?? null;
  const label = (
    <>
      <span className="flex size-3.5 shrink-0 items-center justify-center"><CanvasIcon name={message.name} icon={origin?.icon ?? null} size={13} /></span>
      <span className="min-w-0 truncate">
        <span className="sr-only">From the canvas </span>
        {message.name}
      </span>
    </>
  );
  const line = `flex w-fit max-w-full min-w-0 items-center gap-1.5 text-ui font-semibold ${className}`;
  if (!origin?.open) return <p className={line} data-canvas-from={message.canvas}>{label}</p>;
  return (
    <button type="button" className={`${line} rounded hover:underline`} onClick={origin.open} data-tooltip={`Open ${message.name}`} data-canvas-from={message.canvas} data-canvas-from-open>
      {label}
    </button>
  );
}
