import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDrafts } from '../../state/draftsStore.ts';
import { usePopouts } from '../../state/popoutsStore.ts';
import { fillBox } from './fillBox.ts';

describe('what a canvas puts in a message box', () => {
  beforeEach(() => {
    useDrafts.setState({ drafts: {}, quote: null, focus: null });
    usePopouts.getState().setIds([]);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('asks the box here to add the text', () => {
    fillBox('s1', { text: 'Review it', items: [] });
    expect(useDrafts.getState().quote).toMatchObject({ key: 's1', text: 'Review it', plain: true });
    expect(useDrafts.getState().drafts.s1).toBeUndefined();
  });

  it('sends the text to the window a session has of its own, and shows that window', () => {
    const bridge = { browserToMessage: vi.fn(), showSession: vi.fn() };
    vi.stubGlobal('window', { seshboard: bridge });
    usePopouts.getState().setIds(['s1']);
    fillBox('s1', { text: 'Review it', items: [{ kind: 'text', source: 'selection', label: 'Post', text: 'Hello' }] });
    expect(bridge.browserToMessage).toHaveBeenCalledWith({ kind: 'text', text: 'Review it' }, 's1');
    expect(bridge.showSession).toHaveBeenCalledWith('s1');
    const { drafts, quote, focus } = useDrafts.getState();
    expect(drafts.s1?.context).toHaveLength(1);
    // Nothing waits for a box that is not in this window.
    expect([quote, focus]).toEqual([null, null]);
  });
});
