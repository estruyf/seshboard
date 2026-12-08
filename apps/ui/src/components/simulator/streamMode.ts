/*
 * Whether the panel shows SimDeck's live video or still pictures. Pictures when the live view isn't wanted (SimDeck
 * isn't running, the window can't be seen, no engine). Wanted, it connects; the first frame makes it live. A stream
 * that fails (the offer refused, the connection or the channel lost, no frame for a while) connects once more by
 * itself, then waits for Retry with still pictures meanwhile. Pure, with tests.
 */

export type StreamMode = 'pictures' | 'connecting' | 'live' | 'failed';

export interface StreamState {
  mode: StreamMode;
  /** Counts the attempts to connect: each one is a new peer connection, and events of an older one are dropped. */
  connection: number;
  /** Automatic retries left before the panel waits for Retry. */
  retries: number;
  /** When the stream went live, to tell a stream that ran a good while from one that keeps failing. */
  liveSince: number | null;
  /** Why the last stream failed, while it waits for Retry. */
  error: string | null;
}

export type StreamEvent =
  | { type: 'want'; want: boolean }
  | { type: 'live'; connection: number; at: number }
  | { type: 'failed'; connection: number; error: string; at: number }
  | { type: 'retry' };

/** How many times a failed stream connects again by itself. */
export const AUTO_RETRIES = 1;
/** A stream that was live this long earns its automatic retry back: one hiccup an hour shouldn't need a click. */
export const STEADY_MS = 30_000;

export const INITIAL_STREAM: StreamState = { mode: 'pictures', connection: 0, retries: AUTO_RETRIES, liveSince: null, error: null };

const connect = (state: StreamState, retries: number): StreamState => ({ mode: 'connecting', connection: state.connection + 1, retries, liveSince: null, error: null });

export function streamStep(state: StreamState, event: StreamEvent): StreamState {
  switch (event.type) {
    case 'want':
      if (!event.want) return state.mode === 'pictures' ? state : { ...state, mode: 'pictures', liveSince: null, error: null };
      // Shown again, or SimDeck started: a fresh start with its retry. A stream waiting for Retry keeps waiting.
      return state.mode === 'pictures' ? connect(state, AUTO_RETRIES) : state;
    case 'live':
      if (event.connection !== state.connection || state.mode !== 'connecting') return state;
      return { ...state, mode: 'live', liveSince: event.at };
    case 'failed': {
      if (event.connection !== state.connection || (state.mode !== 'connecting' && state.mode !== 'live')) return state;
      const steady = state.mode === 'live' && state.liveSince !== null && event.at - state.liveSince >= STEADY_MS;
      const retries = steady ? AUTO_RETRIES : state.retries;
      if (retries > 0) return connect(state, retries - 1);
      return { ...state, mode: 'failed', liveSince: null, error: event.error };
    }
    case 'retry':
      return state.mode === 'failed' ? connect(state, AUTO_RETRIES) : state;
  }
}

/** The connection the panel should have open, or 0 for none. Connecting and live share one, so going live keeps it. */
export const openConnection = (state: StreamState): number => (state.mode === 'connecting' || state.mode === 'live' ? state.connection : 0);

/** How long a new stream may take to show its first frame after SimDeck's answer. */
export const FIRST_FRAME_MS = 10_000;
/** No frame this long: ask SimDeck for one (a still screen sends none). */
export const NUDGE_MS = 2000;
/** No frame this long, even after asking: the stream has stalled. */
export const STALL_MS = 5000;

export type FrameCheck = 'wait' | 'nudge' | 'stalled';

/**
 * What the watchdog does now: nothing, ask for a fresh frame, or give up on the stream. `answeredAt` is when SimDeck
 * answered, `lastFrameAt` the latest frame (null before the first), `nudgedAt` the latest ask for one.
 */
export function frameCheck(now: number, answeredAt: number, lastFrameAt: number | null, nudgedAt: number | null): FrameCheck {
  if (lastFrameAt === null) return now - answeredAt >= FIRST_FRAME_MS ? 'stalled' : 'wait';
  const age = now - lastFrameAt;
  if (age >= STALL_MS) return 'stalled';
  if (age >= NUDGE_MS && (nudgedAt === null || nudgedAt < lastFrameAt || now - nudgedAt >= NUDGE_MS)) return 'nudge';
  return 'wait';
}
