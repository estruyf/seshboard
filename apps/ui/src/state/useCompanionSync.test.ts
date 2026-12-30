import { beforeEach, expect, it, vi } from 'vitest';
import { useDrafts } from './draftsStore.ts';
import { usePopouts } from './popoutsStore.ts';
import { takeContext } from './useCompanionSync.ts';

// The stores read the window as they load.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {}, location: { search: '' } }));

const bridge = { browserToMessage: vi.fn(), showSession: vi.fn(), focusWindow: vi.fn() };
const context = { target: { kind: 'session' as const, sessionId: 's1' }, items: [{ kind: 'text' as const, source: 'selection' as const, label: 'Post', text: 'Hello' }], images: undefined };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('window', { seshboard: bridge });
  useDrafts.setState({ drafts: {}, focus: null });
  usePopouts.getState().setIds([]);
});

it('goes to the window a session has of its own, which comes to the front only when asked', () => {
  usePopouts.getState().setIds(['s1']);
  takeContext({ ...context, reveal: false });
  expect(bridge.browserToMessage).toHaveBeenCalledWith(expect.objectContaining({ items: context.items, front: false }), 's1');
  expect([useDrafts.getState().drafts, bridge.showSession.mock.calls, bridge.focusWindow.mock.calls]).toEqual([{}, [], []]);
  takeContext({ ...context, reveal: true });
  expect(bridge.showSession).toHaveBeenCalledWith('s1');
  expect(bridge.focusWindow).not.toHaveBeenCalled();
});

it('waits in the box here without the focus when it isn’t shown', () => {
  takeContext({ ...context, reveal: false });
  expect(useDrafts.getState().drafts.s1?.context).toHaveLength(1);
  expect([useDrafts.getState().focus, bridge.browserToMessage.mock.calls, bridge.focusWindow.mock.calls]).toEqual([null, [], []]);
});
