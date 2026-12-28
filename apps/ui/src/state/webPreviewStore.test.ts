import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_OWNER, livePages, NO_TABS, ownerTabs } from '../components/webPreview/browserTabs.ts';
import { usePreferences } from './preferencesStore.ts';
import { CONFIRM_CLOSE_MS, useWebPreview } from './webPreviewStore.ts';

// The stores read the window as they load.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {} }));

const web = () => useWebPreview.getState();
const urls = (owner: string) => ownerTabs(web(), owner).map((t) => t.url);
const browser = (on: boolean) => usePreferences.setState((s) => ({ prefs: { ...s.prefs, browserEnabled: on, webPreview: true } }));

beforeEach(() => {
  browser(true);
  useWebPreview.setState({ ...NO_TABS, panels: new Set(), full: new Set(), closed: [], confirming: null });
});

describe("closing a session's last tab", () => {
  it('keeps its panel open on a New tab, at the size it had, and ⌘⇧T brings the page back in its place', () => {
    web().open('s1', 'https://a.test/');
    web().setFull('s1', true);
    web().askClose(web().active.get('s1')!);
    expect(urls('s1')).toEqual([null]);
    expect(web().panels.has('s1')).toBe(true);
    expect(web().full.has('s1')).toBe(true);
    // Closing that New tab keeps the panel too, and an empty tab is not remembered.
    web().askClose(web().active.get('s1')!);
    expect(urls('s1')).toEqual([null]);
    expect(web().panels.has('s1')).toBe(true);
    expect(web().reopenTab('s1')).toBe('s1');
    expect(urls('s1')).toEqual(['https://a.test/']);
    expect(web().reopenTab('s1')).toBeNull();
  });

  it('still asks twice for a pinned tab', () => {
    vi.useFakeTimers();
    try {
      web().open('s1', 'https://a.test/');
      const id = web().active.get('s1')!;
      web().pin(id);
      web().askClose(id);
      expect(urls('s1')).toEqual(['https://a.test/']);
      vi.advanceTimersByTime(CONFIRM_CLOSE_MS);
      web().askClose(id);
      expect(urls('s1')).toEqual(['https://a.test/']);
      web().askClose(id);
      expect(urls('s1')).toEqual([null]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes with the panel's ×, and leaves nothing behind in a hidden panel", () => {
    web().open('s1', 'https://a.test/');
    web().closeTab(web().active.get('s1')!);
    web().close('s1');
    expect(web().panels.has('s1')).toBe(false);
    expect(urls('s1')).toEqual([]);
    // A page that closes itself while its panel is hidden: no New tab nobody asked for.
    web().open('s1', 'https://a.test/');
    const id = web().active.get('s1')!;
    web().hide('s1');
    web().closeTab(id);
    web().closeTab(id);
    expect(urls('s1')).toEqual([]);
    expect(web().panels.has('s1')).toBe(false);
  });

  it('leaves the Browser view without a tab, and closes the web preview with the browser off', () => {
    web().closeTab(web().openTab(BROWSER_OWNER, 'https://a.test/'));
    expect(urls(BROWSER_OWNER)).toEqual([]);
    browser(false);
    web().open('s1', 'http://localhost:3000/');
    web().closeTab(web().active.get('s1')!);
    expect(urls('s1')).toEqual([]);
    expect(web().panels.has('s1')).toBe(false);
  });
});

describe('wakeTab', () => {
  it('gives a dropped tab its page back, with your tab in front and the panel closed', () => {
    vi.useFakeTimers();
    try {
      const agents = web().openTab('s1', 'https://agent.test/');
      for (let n = 0; n < 8; n++) {
        vi.advanceTimersByTime(1);
        web().openTab('s1', `https://yours.test/${n}`);
      }
      const yours = web().active.get('s1')!;
      expect(livePages(web())).not.toContain(agents);
      vi.advanceTimersByTime(1);
      web().wakeTab(agents);
      expect(livePages(web())[0]).toBe(agents);
      expect(web().active.get('s1')).toBe(yours);
      expect(web().panels.has('s1')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
