import { afterEach, describe, expect, it, vi } from 'vitest';
import { REMOTE_FEATURE_SERVERS, type ForwardedServer } from '@seshboard/protocol/client';
import { useToasts } from '../../state/toastStore.ts';
import { forwardPage, givesServers, openPageThere, otherPortReason, pageHere, type SessionThere } from './localPageThere.ts';

const server = (port: number, local: number | null): ForwardedServer => ({ port, url: `http://localhost:${port}/`, title: 'dev', localUrl: local === null ? null : `http://localhost:${local}/` });

/**
 * A session there with `servers`, once forwarded, and the requests it got. `forwarded` is what the forward answers
 * when it differs (a server stopped in between); `answer` replaces the answer of every request (a delay, an error).
 */
function there(servers: ForwardedServer[], computer: Partial<SessionThere['computer']> = {}, { forwarded = servers, answer }: { forwarded?: ForwardedServer[]; answer?: (method: string) => Promise<unknown> } = {}) {
  const calls: string[] = [];
  const call = async (method: string) => {
    calls.push(method);
    if (answer) return answer(method);
    return { servers: method === 'computers.forward' ? forwarded : servers.map((s) => ({ ...s, localUrl: null })) };
  };
  return { calls, session: { client: { call } as unknown as SessionThere['client'], computer: { id: 'mac', name: 'Studio Mac', state: 'connected', access: 'full', features: [REMOTE_FEATURE_SERVERS], opensServers: true, ...computer }, sessionId: 's1' } satisfies SessionThere };
}

/** Not called in a test whose computer is allowed already. */
const again = vi.fn();
const toasts = () => useToasts.getState().toasts.map((t) => `${t.message}. ${t.body ?? ''}`);
afterEach(() => useToasts.setState({ toasts: [] }));

describe('A localhost link of a session on another computer', () => {
  it('keeps its host, path and query on the port its server has here', () => {
    const servers = [server(3000, 3000), server(5173, 60123), server(80, 8080), server(4000, null)];
    expect(pageHere('http://127.0.0.1:5173/docs?a=1#top', servers)).toBe('http://127.0.0.1:60123/docs?a=1#top');
    expect(pageHere('http://localhost:3000/', servers)).toBe('http://localhost:3000/');
    expect(pageHere('http://localhost/', servers)).toBe('http://localhost:8080/');
    expect(pageHere('http://localhost:4000/', servers)).toBeNull();
    expect(pageHere('http://localhost:9/', servers)).toBeNull();
    // https without a port is 443.
    expect(pageHere('https://localhost/app', [server(443, 6001), server(80, 6002)])).toBe('https://localhost:6001/app');
  });

  it('opens here without a word on the same port, and says so on another one', async () => {
    const { session, calls } = there([server(3000, 3000), server(5173, 60123)]);
    expect(await forwardPage(session, 'http://localhost:3000/a', again)).toBe('http://localhost:3000/a');
    expect(calls).toEqual(['computers.servers', 'computers.forward']);
    expect(toasts()).toEqual([]);
    expect(await forwardPage(session, 'http://localhost:5173/', again)).toBe('http://localhost:60123/');
    expect(toasts()).toEqual(['Opened on port 60123 here. Port 5173 is taken on this computer. If the page asks localhost:5173 for something, this computer answers and not Studio Mac.']);
    useToasts.setState({ toasts: [] });
    const low = there([server(80, 6001)]);
    expect(await forwardPage(low.session, 'http://localhost/', again)).toBe('http://localhost:6001/');
    expect(toasts()).toEqual(['Opened on port 6001 here. Port 80 stays free here for this computer’s own services. If the page asks localhost:80 for something, this computer answers and not Studio Mac.']);
  });

  it('forwards nothing for a port no server there has, or without Full access, and says why', async () => {
    const running = there([server(3000, 3000)]);
    expect(await forwardPage(running.session, 'http://localhost:5173/', again)).toBeNull();
    expect(running.calls).toEqual(['computers.servers']);
    expect(toasts().at(-1)).toContain('No dev server on port 5173 is running in this session.');
    const why: Array<[Partial<SessionThere['computer']>, string]> = [
      [{ access: 'sessions' }, 'give this computer Full access on Studio Mac'],
      [{ access: null }, 'Studio Mac has just connected.'],
      [{ access: null, features: [] }, 'Update Seshboard on Studio Mac'],
      [{ state: 'offline', features: [] }, 'once Studio Mac is connected'],
      [{ state: 'offline' }, 'once Studio Mac is connected'],
    ];
    for (const [computer, says] of why) {
      const { session, calls } = there([server(5173, 5173)], computer);
      expect(await forwardPage(session, 'http://localhost:5173/', again)).toBeNull();
      expect(calls).toEqual([]);
      expect(toasts().at(-1)).toContain(says);
    }
  });

  it('asks once per computer before anything of it opens here, and opens the page on Allow', async () => {
    const { session, calls } = there([server(5173, 5173)], { opensServers: false });
    const show = vi.fn();
    openPageThere(session, 'http://localhost:5173/a', show);
    await vi.waitFor(() => expect(useToasts.getState().toasts).toHaveLength(1));
    // A second click asks again in place of the first question, and nothing opened: not even this computer's own address.
    await vi.waitFor(() => {
      openPageThere(session, 'http://localhost:5173/a', show);
      expect(calls.length).toBeGreaterThan(1);
    });
    await new Promise((resolve) => setTimeout(resolve));
    expect(toasts()).toEqual([expect.stringContaining('Open dev servers from Studio Mac on this computer?')]);
    expect(show).not.toHaveBeenCalled();
    expect(new Set(calls)).toEqual(new Set(['computers.servers']));
    calls.length = 0;
    useToasts.getState().toasts[0]!.actions![0]!.onSelect();
    await vi.waitFor(() => expect(show.mock.calls).toEqual([['http://localhost:5173/a']]));
    expect(calls).toEqual(['computers.update', 'computers.servers', 'computers.forward']);
  });

  it('says that Seshboard reconnects while this window has no engine, and asks nothing', async () => {
    const { session } = there([server(5173, 5173)]);
    expect(await forwardPage({ ...session, client: null }, 'http://localhost:5173/', again)).toBeNull();
    expect(toasts()).toEqual(['This page is on Studio Mac. Seshboard is reconnecting. Try again in a moment.']);
  });

  it('says no server runs when it stopped between the list and the forward', async () => {
    const { session, calls } = there([server(5173, null)], {}, { forwarded: [] });
    expect(await forwardPage(session, 'http://localhost:5173/', again)).toBeNull();
    expect(calls).toEqual(['computers.servers', 'computers.forward']);
    expect(toasts()).toEqual(['This page is on Studio Mac. No dev server on port 5173 is running in this session.']);
  });

  it('says why when a request fails', async () => {
    const { session } = there([], {}, { answer: () => Promise.reject(new Error('Studio Mac took too long to answer')) });
    expect(await forwardPage(session, 'http://localhost:5173/', again)).toBeNull();
    expect(toasts()).toEqual(['This page is on Studio Mac. Studio Mac took too long to answer']);
  });

  it('says it is opening when that takes a while, and takes that away after', async () => {
    let answer = () => {};
    const servers = [server(5173, 5173)];
    const { session, calls } = there(servers, {}, { answer: (method) => new Promise((resolve) => (answer = () => resolve({ servers: method === 'computers.forward' ? servers : [server(5173, null)] }))) });
    const page = forwardPage(session, 'http://localhost:5173/', again);
    await vi.waitFor(() => expect(toasts()).toEqual(['Opening the page from Studio Mac…. ']), { timeout: 2_000 });
    answer();
    await vi.waitFor(() => expect(calls).toEqual(['computers.servers', 'computers.forward']));
    expect(toasts()).toEqual(['Opening the page from Studio Mac…. ']);
    answer();
    expect(await page).toBe('http://localhost:5173/');
    expect(toasts()).toEqual([]);
  });

  it('says why a server on a port of the system or a well-known service got another port, and that a taken one did', () => {
    expect(otherPortReason(80)).toBe('Port 80 stays free here for this computer’s own services.');
    expect(otherPortReason(5173)).toBe('Port 5173 is taken on this computer.');
  });

  it('reads the servers only from a computer that is connected, gives Full access and is new enough', () => {
    const { session } = there([]);
    expect(givesServers(session.computer)).toBe(true);
    expect(givesServers({ ...session.computer, state: 'offline' })).toBe(false);
    expect(givesServers({ ...session.computer, access: 'sessions' })).toBe(false);
    expect(givesServers({ ...session.computer, features: [] })).toBe(false);
  });

  it('says that the port could not open here when the server does run', async () => {
    const { session } = there([server(5173, null)]);
    expect(await forwardPage(session, 'http://localhost:5173/', again)).toBeNull();
    expect(toasts()).toEqual(['This page is on Studio Mac. Its dev server on port 5173 is running, but no port could be opened for it on this computer.']);
  });

  it('leaves other links alone, and shows the address as it was when it can’t open', async () => {
    const show = vi.fn();
    const { session } = there([], { access: 'sessions' });
    expect(openPageThere(session, 'https://example.com/', show)).toBe(false);
    expect(openPageThere(session, 'http://localhost:5173/', show)).toBe(true);
    // A second click while the first is on its way.
    expect(openPageThere(session, 'http://localhost:5173/', show)).toBe(true);
    await vi.waitFor(() => expect(show).toHaveBeenCalled());
    expect(show.mock.calls).toEqual([['http://localhost:5173/']]);
    // Once that one is done, the link opens again, and the same link of another session never waited with it.
    expect(openPageThere(session, 'http://localhost:5173/', show)).toBe(true);
    expect(openPageThere({ ...session, sessionId: 's2' }, 'http://localhost:5173/', show)).toBe(true);
    expect(openPageThere({ ...session, computer: { ...session.computer, id: 'pc' } }, 'http://localhost:5173/', show)).toBe(true);
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(4));
  });
});
