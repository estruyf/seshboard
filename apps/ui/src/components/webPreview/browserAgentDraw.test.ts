import { beforeEach, describe, expect, it, vi } from 'vitest';

const window = vi.hoisted(() => ({ live: true, placed: false, did: [] as string[] }));

vi.mock('../../state/webPreviewStore.ts', () => ({
  previewAllowed: () => true,
  useWebPreview: {
    getState: () => ({
      tabs: [{ id: 't1', owner: 's1', url: 'https://a.example/', profileId: null }],
      active: new Map([['s1', 't1']]),
      open: () => window.did.push('panel opened'),
      selectTab: () => {
        window.did.push('in front');
        window.live = true;
      },
      wakeTab: () => {
        window.did.push('woken');
        window.live = true;
      },
    }),
  },
}));
vi.mock('../../state/browserHistory.ts', () => ({ markAgentOpen: () => {} }));
vi.mock('./webPreviewPages.ts', () => ({ previewPage: () => (window.live ? { contentsId: () => 7, draw: (ms: number) => window.did.push(`drawn ${ms}`), placed: window.placed } : undefined) }));

const { browserAgentTarget } = await import('./browserAgentTarget.ts');
const ask = (more: object) => browserAgentTarget({ requestId: 1, sessionId: 's1', open: null, ensure: true, ...more });

describe('a page drawn for its picture', () => {
  beforeEach(() => {
    window.live = true;
    window.placed = false;
    window.did = [];
  });

  it('is drawn without the panel or its tab in front, also when it was dropped to save memory', async () => {
    expect(await ask({ draw: 12_000 })).toMatchObject({ contentsId: 7, onScreen: false });
    expect(window.did).toEqual(['woken', 'drawn 12000']);
    window.live = false;
    window.did = [];
    expect(await ask({ draw: 12_000 })).toMatchObject({ contentsId: 7 });
    expect(window.did).toEqual(['woken', 'drawn 12000']);
  });

  it('says when it is over its slot', async () => {
    window.placed = true;
    expect(await ask({ draw: 12_000 })).toMatchObject({ onScreen: true });
  });

  it('is out of the window again before a tool acts on it, and stays for one that only reads', async () => {
    await ask({ acts: true });
    expect(window.did).toEqual(['drawn 0']);
    window.did = [];
    await ask({});
    expect(window.did).toEqual([]);
  });

  it('still comes in front for the other tools when it was dropped', async () => {
    window.live = false;
    expect(await ask({})).toMatchObject({ contentsId: 7 });
    expect(window.did).toEqual(['in front', 'panel opened']);
  });
});
