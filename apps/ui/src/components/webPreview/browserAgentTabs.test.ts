import { beforeEach, describe, expect, it, vi } from 'vitest';

// The stores read the window as they load.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {}, location: { search: '' } }));
vi.mock('../../state/browserHistory.ts', async (original) => ({ ...(await original<object>()), markAgentOpen: () => {} }));
vi.mock('./webPreviewPages.ts', () => ({ previewPage: () => ({ contentsId: () => 1, draw: () => {}, placed: true }) }));

const { usePreferences } = await import('../../state/preferencesStore.ts');
const { useWebPreview } = await import('../../state/webPreviewStore.ts');
const { NO_TABS, ownerTabs } = await import('./browserTabs.ts');
const { parseHandoff } = await import('./browserHandoff.ts');
const { browserAgentTarget } = await import('./browserAgentTarget.ts');
const { moveSessionState } = await import('../../state/sessionMoved.ts');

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

  it('is never what you get for an address you open yourself, or reopen', async () => {
    await ask('s1', { open: 'http://localhost:5173/' });
    const yours = web().openTab('s1', 'http://localhost:5173/');
    web().navigate(yours, 'https://mail.example/inbox');
    expect(await ask('s1', { watch: true })).toMatchObject({ url: 'http://localhost:5173/' });
    // Yours is still found again.
    expect(web().openTab('s1', 'https://mail.example/inbox')).toBe(yours);
    web().navigate(yours, 'http://localhost:5173/');
    web().closeTab(yours);
    web().reopenTab('s1');
    web().navigate(web().active.get('s1')!, 'https://mail.example/inbox');
    expect(await ask('s1', { watch: true })).toMatchObject({ url: 'http://localhost:5173/' });
  });

  it('is yours once it was in a window of its own or in another browser profile, until the agent opens one again', async () => {
    await ask('s1', { open: 'http://localhost:5173/' });
    web().adopt('s1', parseHandoff(JSON.parse(JSON.stringify(web().takeOut('s1'))), 's1')!, true);
    expect(ownerTabs(web(), 's1')).toHaveLength(1);
    expect(await ask('s1', { watch: true })).toEqual({ contentsId: null, url: null });
    await ask('s1', { open: 'http://localhost:5173/next' });
    expect(await ask('s1', { watch: true })).toMatchObject({ url: 'http://localhost:5173/next' });
    expect(ownerTabs(web(), 's1').map((t) => t.url)).toEqual(['http://localhost:5173/', 'http://localhost:5173/next']);

    const switched = web().switchProfile(web().active.get('s1')!, 'work');
    expect(web().tabs.find((t) => t.id === switched)?.agent).toBe(false);
    expect(await ask('s1', { watch: true })).toEqual({ contentsId: null, url: null });
  });

  it('gets its page back for someone who watches, behind your tab', async () => {
    await ask('s1', { open: 'http://localhost:5173/' });
    const agents = web().active.get('s1')!;
    const yours = web().openTab('s1', 'https://portal.example/');
    useWebPreview.setState({ tabs: web().tabs.map((t) => (t.id === agents ? { ...t, lastShownAt: 0 } : t)) });
    web().wakeTab(agents);
    expect(web().tabs.find((t) => t.id === agents)!.lastShownAt).toBeGreaterThan(0);
    expect(web().active.get('s1')).toBe(yours);
  });

  it('goes with the session when that goes on under another id', async () => {
    await ask('s2', { open: 'http://localhost:3000/' });
    moveSessionState('s2', 's3');
    expect(await ask('s3', { watch: true })).toMatchObject({ url: 'http://localhost:3000/' });
    expect(await ask('s2', { watch: true })).toEqual({ contentsId: null, url: null });
    await ask('s3', { open: 'http://localhost:3000/next' });
    expect(ownerTabs(web(), 's3')).toHaveLength(1);
  });
});
