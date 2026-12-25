import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useWebPreview } from '../../state/webPreviewStore.ts';
import { NO_TABS, ownerTabs } from '../webPreview/browserTabs.ts';
import { showInEmptyTab } from './useServersThere.ts';

// The stores read the window as they load.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => {} }));

const OWNER = 'remote:mac:s1';
const web = () => useWebPreview.getState();
const urls = () => ownerTabs(web(), OWNER).map((t) => t.url);

beforeEach(() => {
  usePreferences.setState((s) => ({ prefs: { ...s.prefs, browserEnabled: true, webPreview: true } }));
  useWebPreview.setState({ ...NO_TABS, panels: new Set(), full: new Set(), closed: [], confirming: null });
});

describe('a server from another computer opened in an empty tab', () => {
  it('shows there, but never over a page you typed meanwhile or in a tab you closed', () => {
    web().open(OWNER);
    const tab = web().active.get(OWNER)!;
    showInEmptyTab('gone', 'http://localhost:3000/');
    expect(urls()).toEqual([null]);
    showInEmptyTab(tab, 'http://localhost:3000/');
    expect(urls()).toEqual(['http://localhost:3000/']);
    showInEmptyTab(tab, 'http://localhost:4000/');
    expect(urls()).toEqual(['http://localhost:3000/']);
  });

  it('loads behind the tab you went to meanwhile', () => {
    web().open(OWNER);
    const tab = web().active.get(OWNER)!;
    const other = web().openTab(OWNER, 'http://localhost:5000/');
    showInEmptyTab(tab, 'http://localhost:3000/');
    expect(urls().sort()).toEqual(['http://localhost:3000/', 'http://localhost:5000/']);
    expect(web().tabs.find((t) => t.id === tab)!.title).toBe('http://localhost:3000/');
    expect(web().active.get(OWNER)).toBe(other);
  });
});
