import { beforeEach, describe, expect, it } from 'vitest';
import { createRpcClient, type Contract, type SessionSummary } from '@seshboard/protocol/client';
import { useSessions } from './sessionsStore.ts';

const summary = (unread: boolean, title = 'a') => ({ id: 'a', title, unread }) as SessionSummary;
const now = () => useSessions.getState().sessions.get('a')!;
/** `sessions.changed`, as the engine sends it. */
const hear = (s: SessionSummary) => useSessions.getState().applyChanged([{ upserted: [s], removed: [], complete: true }]);

/** The list a new connection starts from. */
const list = (s: SessionSummary) => useSessions.getState().applySnapshot({ sessions: [s], live: [], complete: true });

/** An engine that answers when told to. */
function engine() {
  const answers: Array<() => void> = [];
  const calls: string[] = [];
  const client = { call: (method: string) => (calls.push(method), new Promise((resolve) => answers.push(() => resolve({})))) } as never;
  return { client, calls, answer: async () => (answers.shift()!(), await Promise.resolve()) };
}

describe('markUnread', () => {
  beforeEach(() => useSessions.setState({ sessions: new Map([['a', summary(false)]]) }));

  it('stays through what the engine sent before it took the mark', async () => {
    const { client, calls, answer } = engine();
    useSessions.getState().markUnread(client, 'a', true);
    expect([now().unread, calls]).toEqual([true, ['sessions.markUnviewed']]);
    hear(summary(false, 'renamed'));
    expect(now()).toMatchObject({ unread: true, title: 'renamed' });
    hear(summary(true, 'renamed'));
    await answer();
    // Taken: from here on the engine's word counts again.
    hear(summary(false));
    expect(now().unread).toBe(false);
  });

  it('keeps the last of two marks, also once the first is taken', async () => {
    const { client, answer } = engine();
    useSessions.getState().markUnread(client, 'a', true);
    useSessions.getState().markUnread(client, 'a', false);
    hear(summary(true));
    await answer();
    hear(summary(true));
    expect(now().unread).toBe(false);
    hear(summary(false));
    await answer();
    hear(summary(true));
    expect(now().unread).toBe(true);
  });

  it('stays through a list the engine read before it took the mark', async () => {
    const { client, answer } = engine();
    useSessions.getState().markUnread(client, 'a', true);
    list(summary(false, 'renamed'));
    expect(now()).toMatchObject({ unread: true, title: 'renamed' });
    await answer();
    list(summary(false));
    expect(now().unread).toBe(false);
  });

  it('ends when its call dies with the engine: the next one never heard of it', async () => {
    const client = createRpcClient<Contract>({ send: () => {}, onMessage: () => () => {} });
    useSessions.getState().markUnread(client, 'a', true);
    client.dispose();
    await Promise.resolve();
    list(summary(false));
    expect(now().unread).toBe(false);
  });
});
