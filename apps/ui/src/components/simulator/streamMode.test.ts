import { describe, expect, it } from 'vitest';
import { FIRST_FRAME_MS, frameCheck, INITIAL_STREAM, NUDGE_MS, openConnection, STALL_MS, STEADY_MS, streamStep, type StreamEvent, type StreamState } from './streamMode.ts';

const run = (events: StreamEvent[], from: StreamState = INITIAL_STREAM) => events.reduce(streamStep, from);

describe('streamStep', () => {
  it('keeps to pictures while the live view is not wanted', () => {
    expect(run([{ type: 'want', want: false }])).toBe(INITIAL_STREAM);
    expect(openConnection(INITIAL_STREAM)).toBe(0);
  });

  it('connects when wanted, and goes live on the first frame on the same connection', () => {
    const connecting = run([{ type: 'want', want: true }]);
    expect(connecting.mode).toBe('connecting');
    expect(openConnection(connecting)).toBe(1);
    const live = streamStep(connecting, { type: 'live', connection: 1, at: 100 });
    expect(live.mode).toBe('live');
    expect(openConnection(live)).toBe(1);
  });

  it('drops events of an older connection', () => {
    const s = run([{ type: 'want', want: true }, { type: 'failed', connection: 1, error: 'x', at: 0 }]);
    expect(s.connection).toBe(2);
    expect(streamStep(s, { type: 'live', connection: 1, at: 1 })).toBe(s);
    expect(streamStep(s, { type: 'failed', connection: 1, error: 'old', at: 1 })).toBe(s);
  });

  it('retries once by itself, then waits for Retry', () => {
    const once = run([{ type: 'want', want: true }, { type: 'failed', connection: 1, error: 'refused', at: 0 }]);
    expect(once.mode).toBe('connecting');
    expect(once.connection).toBe(2);
    const failed = streamStep(once, { type: 'failed', connection: 2, error: 'refused again', at: 10 });
    expect(failed).toMatchObject({ mode: 'failed', error: 'refused again' });
    expect(openConnection(failed)).toBe(0);
    // Wanted again while it waits (the store sent the same state): it keeps waiting.
    expect(streamStep(failed, { type: 'want', want: true })).toBe(failed);
    const retried = streamStep(failed, { type: 'retry' });
    expect(retried).toMatchObject({ mode: 'connecting', connection: 3, error: null });
    // Retry brings the automatic retry back.
    expect(streamStep(retried, { type: 'failed', connection: 3, error: 'x', at: 20 }).mode).toBe('connecting');
  });

  it('counts a stall after going live against the same retry', () => {
    const s = run([
      { type: 'want', want: true },
      { type: 'live', connection: 1, at: 0 },
      { type: 'failed', connection: 1, error: 'stalled', at: 1000 },
      { type: 'live', connection: 2, at: 1100 },
      { type: 'failed', connection: 2, error: 'stalled', at: 2000 },
    ]);
    expect(s.mode).toBe('failed');
  });

  it('gives a stream that ran a good while its retry back', () => {
    const s = run([
      { type: 'want', want: true },
      { type: 'failed', connection: 1, error: 'x', at: 0 },
      { type: 'live', connection: 2, at: 100 },
      { type: 'failed', connection: 2, error: 'hiccup', at: 100 + STEADY_MS },
    ]);
    expect(s).toMatchObject({ mode: 'connecting', connection: 3 });
  });

  it('closes when not wanted any more, and starts fresh when wanted again', () => {
    const failed = run([
      { type: 'want', want: true },
      { type: 'failed', connection: 1, error: 'x', at: 0 },
      { type: 'failed', connection: 2, error: 'x', at: 0 },
    ]);
    const hidden = streamStep(failed, { type: 'want', want: false });
    expect(hidden).toMatchObject({ mode: 'pictures', error: null });
    const shown = streamStep(hidden, { type: 'want', want: true });
    expect(shown).toMatchObject({ mode: 'connecting', connection: 3 });
    expect(streamStep(shown, { type: 'failed', connection: 3, error: 'x', at: 0 }).mode).toBe('connecting');
  });

  it('ignores Retry unless it waits for one', () => {
    const live = run([{ type: 'want', want: true }, { type: 'live', connection: 1, at: 0 }]);
    expect(streamStep(live, { type: 'retry' })).toBe(live);
    expect(streamStep(INITIAL_STREAM, { type: 'retry' })).toBe(INITIAL_STREAM);
  });
});

describe('frameCheck', () => {
  it('waits for the first frame, then gives up', () => {
    expect(frameCheck(1000, 1000, null, null)).toBe('wait');
    expect(frameCheck(1000 + FIRST_FRAME_MS - 1, 1000, null, null)).toBe('wait');
    expect(frameCheck(1000 + FIRST_FRAME_MS, 1000, null, null)).toBe('stalled');
  });

  it('asks for a frame on a still screen, once per while', () => {
    expect(frameCheck(NUDGE_MS - 1, 0, 0, null)).toBe('wait');
    expect(frameCheck(NUDGE_MS, 0, 0, null)).toBe('nudge');
    expect(frameCheck(NUDGE_MS + 500, 0, 0, NUDGE_MS)).toBe('wait');
    // A frame came after the ask: the next still stretch gets its own.
    expect(frameCheck(NUDGE_MS + 3000, 0, 3000, NUDGE_MS)).toBe('nudge');
  });

  it('calls a stream with no frame for a while, even after asking, stalled', () => {
    expect(frameCheck(STALL_MS - 1, 0, 0, STALL_MS - 100)).toBe('wait');
    // An ask that went unanswered is asked again.
    expect(frameCheck(STALL_MS - 1, 0, 0, NUDGE_MS)).toBe('nudge');
    expect(frameCheck(STALL_MS, 0, 0, NUDGE_MS)).toBe('stalled');
  });
});
