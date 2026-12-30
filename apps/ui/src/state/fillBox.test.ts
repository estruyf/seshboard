import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextItem } from '@seshboard/protocol/client';
import { useCompanions } from './companionsStore.ts';
import { useDrafts } from './draftsStore.ts';
import { fillBox } from './fillBox.ts';
import { openCompanionTarget } from './openCompanionTarget.ts';
import { usePopouts } from './popoutsStore.ts';

// The stores read the window as they load.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {}, location: { search: '' } }));

const chip: ContextItem = { kind: 'text', source: 'selection', label: 'Post', text: 'Hello' };

describe('text and chips put in a message box', () => {
  const bridge = { browserToMessage: vi.fn(), showSession: vi.fn() };
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('window', { seshboard: bridge });
    useDrafts.setState({ drafts: {}, quote: null, focus: null });
    usePopouts.getState().setIds([]);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('go in the box here', () => {
    fillBox('s1', { text: 'Review it', items: [chip] });
    const { drafts, quote } = useDrafts.getState();
    expect(quote).toMatchObject({ key: 's1', text: 'Review it', plain: true });
    expect(drafts.s1?.context).toHaveLength(1);
    expect(bridge.browserToMessage).not.toHaveBeenCalled();
  });

  it('chips alone still give the box the focus', () => {
    fillBox('s1', { text: ' ', items: [chip] });
    expect(useDrafts.getState().quote).toBeNull();
    expect(useDrafts.getState().focus?.key).toBe('s1');
  });

  it('go together to the window a session has of its own, and nothing is written here', () => {
    usePopouts.getState().setIds(['s1']);
    fillBox('s1', { text: 'Review it', items: [chip] });
    expect(bridge.browserToMessage).toHaveBeenCalledWith({ kind: 'text', text: 'Review it', items: [chip], soft: false }, 's1');
    expect(bridge.showSession).toHaveBeenCalledWith('s1');
    const { drafts, quote, focus } = useDrafts.getState();
    expect([drafts, quote, focus]).toEqual([{}, null, null]);
  });

  it('takes pictures to the box, and to a window of its own without bringing it to the front when not asked', () => {
    const images = [{ type: 'image' as const, mediaType: 'image/png' as const, data: 'aGk=' }];
    fillBox('s1', { text: '', items: [], images }, true);
    expect(useDrafts.getState().images).toMatchObject({ key: 's1', images });
    useDrafts.setState({ images: null });
    usePopouts.getState().setIds(['s1']);
    fillBox('s1', { text: '', items: [], images }, true, false);
    expect(bridge.browserToMessage).toHaveBeenCalledWith({ kind: 'text', text: '', items: [], soft: true, images, front: false }, 's1');
    expect(bridge.showSession).not.toHaveBeenCalled();
    expect(useDrafts.getState().images).toBeNull();
    // In that window: they wait in the box, which leaves the focus where it is, as the main window does.
    usePopouts.getState().setIds([]);
    useDrafts.setState({ focus: null });
    fillBox('s1', { text: '', items: [], images }, true, false);
    expect([useDrafts.getState().images?.key, useDrafts.getState().focus]).toEqual(['s1', null]);
  });

  it('reach a companion whose chat has its own window', async () => {
    const companion = { id: 'c1', name: 'Nova', sessionId: 's1' } as ReturnType<typeof useCompanions.getState>['companions'][number];
    useCompanions.setState({ companions: [companion] });
    usePopouts.getState().setIds(['s1']);
    expect(await openCompanionTarget({ kind: 'local', companion }, 'Review it', [chip])).toBeNull();
    expect(bridge.browserToMessage).toHaveBeenCalledWith({ kind: 'text', text: 'Review it', items: [chip], soft: true }, 's1');
    expect([useDrafts.getState().drafts, useDrafts.getState().quote]).toEqual([{}, null]);
  });
});
