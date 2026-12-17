import { describe, expect, it } from 'vitest';
import type { CompanionRelay, QueuedMessage } from '@seshboard/protocol/client';
import { sessionUpNext } from '../composer/upNext.ts';
import { queuedFromThread } from './jobThread.ts';

const JOB = 'job-1';
const queued = (id: string, text: string, createdAt: number): QueuedMessage => ({ id, text, attachments: [], createdAt });
const relay = (id: string, text: string, at: number, over: Partial<CompanionRelay> = {}): CompanionRelay => ({ id, companionId: 'nova', chatSessionId: 'chat', sessionId: JOB, title: 'Fix it', text, quoteKey: '', excerpt: '', at, ...over });

/** What the thread shows: the session's queue, and which of it came from the thread. */
const threadView = (host: { queue: QueuedMessage[]; queueHold: null | 'saved' } | null, kept: QueuedMessage[] | undefined, relays: CompanionRelay[]) => {
  const { queue, hold } = sessionUpNext(host, kept);
  return { ids: queue.map((m) => m.id), hold, fromThread: [...queuedFromThread(queue, relays, JOB)] };
};

describe("a job thread's Up next", () => {
  it('shows the whole queue: from the thread and from the session view, in order, only the thread’s labelled', () => {
    const queue = [queued('a', 'Keep the test small.', 1_000), queued('b', 'Also run lint.', 2_000), queued('c', 'And the docs.', 3_000)];
    const relays = [relay('r1', 'Keep the test small.', 1_010), relay('r2', 'And the docs.', 3_010)];
    expect(threadView({ queue, queueHold: null }, undefined, relays)).toEqual({ ids: ['a', 'b', 'c'], hold: null, fromThread: ['a', 'c'] });
  });

  it('shows what the engine kept for a session that is not running, held as saved', () => {
    expect(threadView(null, [queued('a', 'Later.', 1)], [])).toEqual({ ids: ['a'], hold: 'saved', fromThread: [] });
    expect(threadView(null, undefined, [])).toEqual({ ids: [], hold: null, fromThread: [] });
  });

  it('labels each relay once, even when the session view queued the same words', () => {
    const queue = [queued('a', 'Go on.', 1_000), queued('b', 'Go on.', 2_000)];
    expect(threadView({ queue, queueHold: null }, undefined, [relay('r1', 'Go on.', 1_005)]).fromThread).toEqual(['a']);
  });

  it('does not label a reply from the overview, another job’s relay, or a message queued long before the relay', () => {
    const queue = [queued('a', 'Fine.', 1_000), queued('b', 'Other.', 1_000), queued('c', 'Old.', 1_000)];
    const relays = [relay('r1', 'Fine.', 1_010, { quoteKey: 'msg-1' }), relay('r2', 'Other.', 1_010, { sessionId: 'job-2' }), relay('r3', 'Old.', 60_000)];
    expect(threadView({ queue, queueHold: null }, undefined, relays).fromThread).toEqual([]);
  });

  it('follows the queue as you remove one, send one now and the session takes the rest', () => {
    const relays = [relay('r1', 'One.', 1_010), relay('r2', 'Two.', 2_010)];
    let queue = [queued('a', 'One.', 1_000), queued('b', 'Two.', 2_000), queued('c', 'From the session view.', 3_000)];
    // Remove: the engine's queue loses it, and so does the thread.
    queue = queue.filter((m) => m.id !== 'a');
    expect(threadView({ queue, queueHold: null }, undefined, relays)).toEqual({ ids: ['b', 'c'], hold: null, fromThread: ['b'] });
    // Send now: it leaves the queue (it is in the transcript now); the rest keep waiting.
    queue = queue.filter((m) => m.id !== 'c');
    expect(threadView({ queue, queueHold: null }, undefined, relays)).toEqual({ ids: ['b'], hold: null, fromThread: ['b'] });
    // The session goes idle and takes the last one: the list is empty and draws nothing.
    expect(threadView({ queue: [], queueHold: null }, undefined, relays)).toEqual({ ids: [], hold: null, fromThread: [] });
  });
});
