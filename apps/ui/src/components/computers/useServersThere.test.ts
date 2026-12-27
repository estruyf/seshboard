import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useWebPreview } from '../../state/webPreviewStore.ts';
import { NO_TABS, ownerTabs } from '../webPreview/browserTabs.ts';
import { REMOTE_FEATURE_SERVERS, type ForwardedServer } from '@seshboard/protocol/client';
import type { SessionThere } from './localPageThere.ts';
import { latestOnly, serverOffers, showInEmptyTab } from './useServersThere.ts';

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

describe('the servers of a session on another computer, offered in an empty tab', () => {
  const servers = (local: boolean): ForwardedServer[] => [{ port: 3000, url: 'http://localhost:3000/', title: 'npm run dev', localUrl: local ? 'http://localhost:61000/' : null }];
  const session = (calls: string[], access: SessionThere['computer']['access'] = 'full'): SessionThere => ({
    client: { call: async (method: string) => (calls.push(method), method === 'computers.unforward' ? {} : { servers: servers(true) }) } as unknown as SessionThere['client'],
    computer: { id: 'mac', name: 'Studio Mac', state: 'connected', access, features: [REMOTE_FEATURE_SERVERS] },
    sessionId: 's1',
  });

  it('offers to close the ports only while they have some here, and says so once they closed', async () => {
    const calls: string[] = [];
    expect(serverOffers(servers(false), session(calls), () => {})[0]!.closeHere).toBeUndefined();
    expect(serverOffers(servers(true), { ...session(calls), client: null }, () => {})[0]!.closeHere).toBeUndefined();
    const closed = vi.fn();
    await serverOffers(servers(true), session(calls), closed)[0]!.closeHere!();
    expect(calls).toEqual(['computers.unforward']);
    expect(closed).toHaveBeenCalledOnce();
  });

  it('opens a server in its tab once it has a port here, and leaves the tab alone when it can’t', async () => {
    web().open(OWNER);
    const tab = web().active.get(OWNER)!;
    const refused: string[] = [];
    await serverOffers(servers(false), session(refused, 'sessions'), () => {})[0]!.open!(tab);
    expect(refused).toEqual([]);
    expect(urls()).toEqual([null]);
    const calls: string[] = [];
    await serverOffers(servers(false), session(calls), () => {})[0]!.open!(tab);
    expect(calls).toEqual(['computers.servers', 'computers.forward']);
    expect(urls()).toEqual(['http://localhost:61000/']);
  });

  it('lets only the latest answer land, and none that was on its way when the ports closed', () => {
    const answers = latestOnly();
    const first = answers.start();
    const second = answers.start();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
    answers.drop();
    expect(second()).toBe(false);
    expect(answers.start()()).toBe(true);
  });
});
