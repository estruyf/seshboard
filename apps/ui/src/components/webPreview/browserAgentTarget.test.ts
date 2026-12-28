import { beforeEach, describe, expect, it, vi } from 'vitest';

const tab = (id: string) => ({ id, owner: 's1', url: `https://${id}.example/`, profileId: null });
const store = vi.hoisted(() => ({ tabs: [] as Array<{ id: string }>, front: null as string | null, live: new Set<string>(), did: [] as string[] }));

vi.mock('../../state/webPreviewStore.ts', () => ({
  previewAllowed: () => true,
  useWebPreview: {
    getState: () => ({
      tabs: store.tabs,
      active: new Map(store.front ? [['s1', store.front]] : []),
      openTab: (_owner: string, _url: string, options: object) => {
        store.tabs.push({ ...tab('agents'), ...options });
        store.live.add('agents');
        return 'agents';
      },
      open: () => store.did.push('panel opened'),
      selectTab: (id: string) => store.did.push(`${id} in front`),
      wakeTab: (id: string) => {
        store.did.push(`${id} woken`);
        store.live.add(id);
      },
    }),
  },
}));
vi.mock('../../state/browserHistory.ts', () => ({ markAgentOpen: (id: string) => store.did.push(`${id} marked in the history`) }));
vi.mock('./webPreviewPages.ts', () => ({ previewPage: (id: string) => (store.live.has(id) ? { contentsId: () => (id === 'agents' ? 7 : 1), draw: () => {}, placed: false } : null) }));

const { browserAgentTarget } = await import('./browserAgentTarget.ts');
const ask = (more: object) => browserAgentTarget({ requestId: 1, sessionId: 's1', open: null, ensure: false, ...more });

describe('watching the agent’s page', () => {
  beforeEach(() => {
    store.tabs = [tab('yours')];
    store.front = 'yours';
    store.live = new Set(['yours']);
    store.did = [];
  });

  it('never shows your own tab, and loads the agent’s again without moving anything on screen', async () => {
    // Without a tab of its own, the agent works in yours: its tools find that one, someone who watches doesn’t.
    expect(await ask({ ensure: true })).toMatchObject({ contentsId: 1 });
    expect(await ask({ watch: true, draw: 1 })).toEqual({ contentsId: null, url: null });

    await ask({ open: 'https://agents.example/', ensure: true });
    store.did = [];
    expect(await ask({ watch: true, draw: 1 })).toMatchObject({ contentsId: 7, url: 'https://agents.example/' });
    expect(store.did).toEqual(['agents woken']);
    store.did = [];
    // Dropped to save memory.
    store.live.delete('agents');
    expect(await ask({ watch: true, draw: 1 })).toMatchObject({ contentsId: 7 });
    expect(store.did).toEqual(['agents marked in the history', 'agents woken']);
    // Closed there.
    store.tabs = [tab('yours')];
    expect(await ask({ watch: true, draw: 1 })).toEqual({ contentsId: null, url: null });
  });
});
