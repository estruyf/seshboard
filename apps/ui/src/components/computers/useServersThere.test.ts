import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useWebPreview } from '../../state/webPreviewStore.ts';
import { NO_TABS, ownerTabs } from '../webPreview/browserTabs.ts';
import { REMOTE_FEATURE_SERVERS, type ForwardedServer } from '@seshboard/protocol/client';
import type { SessionThere } from './localPageThere.ts';
import { newerOnly, serverOffers, serversList, showInEmptyTab } from './useServersThere.ts';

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
    computer: { id: 'mac', name: 'Studio Mac', state: 'connected', access, features: [REMOTE_FEATURE_SERVERS], opensServers: true },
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

  it('lets an answer land unless a newer one did, or the ports closed after it started', () => {
    const answers = newerOnly();
    const first = answers.start();
    const second = answers.start();
    // Over a slow link the next read starts before an answer comes back: that answer still lands.
    expect(first()).toBe(true);
    expect(second()).toBe(true);
    const third = answers.start();
    const fourth = answers.start();
    expect(fourth()).toBe(true);
    expect(third()).toBe(false);
    const fifth = answers.start();
    answers.drop();
    expect(fifth()).toBe(false);
    expect(answers.start()()).toBe(true);
  });

  it('keeps the list a read loop gives, without an older answer, one from before the ports closed, or one after it stopped', async () => {
    let list: readonly ForwardedServer[] = [];
    const set = (next: readonly ForwardedServer[] | ((all: readonly ForwardedServer[]) => readonly ForwardedServer[])) => void (list = typeof next === 'function' ? next(list) : next);
    const answers: Array<(servers: ForwardedServer[] | Error) => void> = [];
    const ask = () => new Promise<readonly ForwardedServer[]>((resolve, reject) => answers.push((r) => (r instanceof Error ? reject(r) : resolve(r))));
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const loop = serversList(ask, set);
    loop.read();
    loop.read();
    answers[1]!(servers(true));
    await settle();
    expect(list).toEqual(servers(true));
    // The older one lands after: it brings back nothing.
    answers[0]!([]);
    await settle();
    expect(list).toEqual(servers(true));
    loop.read();
    loop.closed();
    expect(list.map((s) => s.localUrl)).toEqual([null]);
    answers[2]!(servers(true));
    await settle();
    expect(list.map((s) => s.localUrl)).toEqual([null]);
    // A read that fails empties the list, unless a newer one already answered.
    loop.read();
    loop.read();
    answers[4]!(servers(true));
    answers[3]!(new Error('Studio Mac took too long to answer'));
    await settle();
    expect(list).toEqual(servers(true));
    loop.read();
    answers[5]!(new Error('Studio Mac took too long to answer'));
    await settle();
    expect(list).toEqual([]);
    // Stopped: the list empties, and nothing on its way lands.
    loop.read();
    answers[6]!(servers(false));
    await settle();
    loop.read();
    loop.stop();
    expect(list).toEqual([]);
    answers[7]!(servers(true));
    await settle();
    expect(list).toEqual([]);
  });
});
