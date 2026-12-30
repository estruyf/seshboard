import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openJobAtQuestion, openJobThread } from './companionNavigation.ts';
import { useCompanionThread } from './companionThreadStore.ts';
import { usePopouts } from './popoutsStore.ts';
import { useSessions } from './sessionsStore.ts';

// The stores read the window as they load.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {}, location: { search: '' } }));

describe("a companion's thread, opened from elsewhere", () => {
  const bridge = { openThread: vi.fn(), showSession: vi.fn() };
  const want = vi.fn();
  const select = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('window', { seshboard: bridge });
    useCompanionThread.setState({ want });
    useSessions.setState({ select });
    usePopouts.getState().setIds([]);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('opens here when the chat is in this window', () => {
    openJobAtQuestion('chat', 'job');
    expect(select).toHaveBeenCalledWith('chat');
    expect(want).toHaveBeenCalledWith('chat', 'job', true);
    expect(bridge.openThread).not.toHaveBeenCalled();
  });

  it('opens in the window the chat is in, and leaves this one alone', () => {
    usePopouts.getState().setIds(['chat']);
    openJobThread('chat', 'job');
    expect(bridge.openThread).toHaveBeenCalledWith({ chat: 'chat', job: 'job', ask: false });
    expect(select).not.toHaveBeenCalled();
    expect(want).not.toHaveBeenCalled();
  });
});
