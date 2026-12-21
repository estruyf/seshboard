import { beforeEach, describe, expect, it } from 'vitest';
import { useCompanionThread } from './companionThreadStore.ts';

const state = () => useCompanionThread.getState();

describe('the thread open in a companion chat', () => {
  beforeEach(() => useCompanionThread.setState({ open: {}, wanted: {}, session: {}, full: {}, askFocus: {}, waiting: {} }));

  it('is the message it hangs off, one per chat', () => {
    state().setThread('chat', 'u1');
    state().setThread('other', 'u9');
    expect(state().open).toEqual({ chat: 'u1', other: 'u9' });
    state().setThread('chat', null);
    expect(state().open).toEqual({ other: 'u9' });
  });

  it('another thread leaves the session you looked at, and closing it leaves full size', () => {
    state().setThread('chat', 'u1');
    state().setSession('chat', 'job-1');
    state().setFull('chat', true);
    state().setThread('chat', 'u2');
    expect(state().session.chat).toBeUndefined();
    expect(state().full.chat).toBe(true);
    state().setThread('chat', null);
    expect(state().full.chat).toBeUndefined();
  });

  it('asks for a session’s thread, at its question when it waits, until the chat found it', () => {
    state().want('chat', 'job-1', true);
    expect(state().wanted.chat).toEqual({ job: 'job-1', ask: true });
    expect(state().open.chat).toBeUndefined();
    state().settle('chat');
    expect(state().wanted.chat).toBeUndefined();
  });

  it('forgets the question to focus once its card has it', () => {
    state().focusAsk('chat', 'job-1');
    expect(state().askFocus.chat).toBe('job-1');
    state().clearAskFocus('chat');
    expect(state().askFocus.chat).toBeUndefined();
  });

  it('draws nothing again when nothing changes', () => {
    state().setThread('chat', 'u1');
    const before = state().open;
    state().setThread('chat', 'u1');
    expect(state().open).toBe(before);
  });
});
