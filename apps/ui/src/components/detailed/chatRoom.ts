import { COMPANION_THREAD_MIN } from '@seshboard/protocol/client';

/*
 * The room for a companion's chat, its thread and its canvas side by side. The chat never goes under its minimum: the
 * thread and the canvas give up their extra width first, then the canvas goes (it becomes a button in the header), then
 * the thread goes over the chat, with a way back. Pure, so tests import it.
 */

/** The least the chat needs, in px. */
export const CHAT_MIN = 480;
/** The least its canvas is of use at. */
export const CANVAS_MIN = 360;
export { COMPANION_THREAD_MIN as THREAD_MIN };

export interface ChatRoom {
  /** The thread is beside the chat; otherwise it takes the chat's place. */
  beside: boolean;
  /** There is room for the canvas beside them; otherwise it is a button in the header. */
  canvas: boolean;
  /** How wide the thread is beside the chat, and the canvas beside both. */
  thread: number;
  canvasWidth: number;
}

/** Half of what the chat and its thread share: never so much that the chat goes under its minimum, unless the thread would. */
const halfOf = (shared: number): number => Math.max(COMPANION_THREAD_MIN, Math.min(Math.floor(shared / 2), shared - CHAT_MIN));

/**
 * What fits. `room`: the session's body less the panels of other tools (null: not measured, everything fits).
 * `thread`, `canvas`: how wide you made them; null for none. `wantsCanvas`: you pressed the canvas's button while a
 * thread is open, so the canvas stays and the thread goes over the chat instead. `half`: the thread is as wide as the
 * chat, whatever `thread` says; where half is too little for either, the chat keeps its minimum and then the thread its own.
 */
export function chatRoom({ room, thread: side, canvas, wantsCanvas = false, half = false }: { room: number | null; thread: number | null; canvas: number | null; wantsCanvas?: boolean; half?: boolean }): ChatRoom {
  const fitsCanvas = room !== null && canvas !== null && room - CHAT_MIN >= COMPANION_THREAD_MIN + Math.min(CANVAS_MIN, canvas);
  const thread = half && side !== null && room !== null ? halfOf(room - (fitsCanvas ? canvas : 0)) : side;
  const wide = { thread: thread ?? COMPANION_THREAD_MIN, canvasWidth: canvas ?? CANVAS_MIN };
  if (room === null) return { beside: true, canvas: canvas !== null, ...wide };
  const leastCanvas = Math.min(CANVAS_MIN, wide.canvasWidth);
  const leastThread = thread === null ? 0 : Math.min(COMPANION_THREAD_MIN, thread);
  const left = room - CHAT_MIN;
  if (canvas !== null && left >= leastThread + leastCanvas) {
    // The canvas shrinks before the thread does: the thread is what you just opened.
    const threadWidth = thread === null ? wide.thread : Math.min(thread, left - leastCanvas);
    return { beside: true, canvas: true, thread: threadWidth, canvasWidth: Math.min(canvas, left - (thread === null ? 0 : threadWidth)) };
  }
  if (thread === null) return { beside: true, canvas: false, ...wide };
  // The thread in the chat's place never gets less than the chat would have.
  if (canvas !== null && wantsCanvas && left >= leastCanvas) return { beside: false, canvas: true, thread: thread, canvasWidth: Math.min(canvas, left) };
  if (left >= leastThread) return { beside: true, canvas: false, thread: Math.min(thread, left), canvasWidth: wide.canvasWidth };
  return { beside: false, canvas: false, ...wide };
}
