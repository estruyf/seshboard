import { beforeEach, describe, expect, it, vi } from 'vitest';

// The stores read the window as they load.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {} }));
vi.mock('../../state/browserHistory.ts', async (original) => ({ ...(await original<object>()), markAgentOpen: () => {} }));
vi.mock('./webPreviewPages.ts', () => ({ previewPage: () => ({ contentsId: () => 1, draw: () => {}, placed: true }) }));

const { usePreferences } = await import('../../state/preferencesStore.ts');
const { useWebPreview } = await import('../../state/webPreviewStore.ts');
const { NO_TABS, ownerTabs } = await import('./browserTabs.ts');
const { browserAgentTarget, moveAgentTabs } = await import('./browserAgentTarget.ts');

const web = () => useWebPreview.getState();
const ask = (sessionId: string, more: object) => browserAgentTarget({ requestId: 1, sessionId, open: null, ensure: false, ...more });

describe('the agent’s tab, in the real tabs', () => {
  beforeEach(() => {
    usePreferences.setState((s) => ({ prefs: { ...s.prefs, browserEnabled: true, webPreview: true } }));
    useWebPreview.setState({ ...NO_TABS, panels: new Set(), full: new Set(), closed: [], confirming: null });
  });

  it('is never a tab of yours that is on the address it opens', async () => {
    const yours = web().openTab('s1', 'http://localhost:5173/');
    await ask('s1', { open: 'http://localhost:5173/' });
    expect(ownerTabs(web(), 's1')).toHaveLength(2);
    web().navigate(yours, 'https://portal.example/account');
    expect(await ask('s1', { watch: true })).toMatchObject({ url: 'http://localhost:5173/' });
    // It keeps to that tab.
    await ask('s1', { open: 'http://localhost:5173/about' });
    expect(ownerTabs(web(), 's1').map((t) => t.url)).toEqual(['https://portal.example/account', 'http://localhost:5173/about']);
  });

  it('goes with the session when that goes on under another id', async () => {
    await ask('s2', { open: 'http://localhost:3000/' });
    web().moveOwner('s2', 's3');
    moveAgentTabs('s2', 's3');
    expect(await ask('s3', { watch: true })).toMatchObject({ url: 'http://localhost:3000/' });
    expect(await ask('s2', { watch: true })).toEqual({ contentsId: null, url: null });
    await ask('s3', { open: 'http://localhost:3000/next' });
    expect(ownerTabs(web(), 's3')).toHaveLength(1);
  });
});
