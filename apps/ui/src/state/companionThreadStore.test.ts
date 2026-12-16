import { beforeEach, describe, expect, it } from 'vitest';
import { useCompanionThread } from './companionThreadStore.ts';

describe('opening a thread at its question', () => {
  beforeEach(() => useCompanionThread.setState({ open: {}, askFocus: {} }));

  it('opens the job thread and marks its question card for focus (Needs you, Waiting for you, a chip, Answer)', () => {
    useCompanionThread.getState().openAtQuestion('chat', 'job-1');
    expect(useCompanionThread.getState().open.chat).toBe('job-1');
    expect(useCompanionThread.getState().askFocus.chat).toBe('job-1');
  });

  it('forgets the mark once the card has focus, and leaves the thread open', () => {
    useCompanionThread.getState().openAtQuestion('chat', 'job-1');
    useCompanionThread.getState().clearAskFocus('chat');
    expect(useCompanionThread.getState().askFocus.chat).toBeUndefined();
    expect(useCompanionThread.getState().open.chat).toBe('job-1');
  });

  it('a plain open does not focus a question', () => {
    useCompanionThread.getState().setThread('chat', 'job-2');
    expect(useCompanionThread.getState().askFocus.chat).toBeUndefined();
  });
});
