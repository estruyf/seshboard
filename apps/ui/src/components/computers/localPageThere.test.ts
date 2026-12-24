import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ForwardedServer } from '@seshboard/protocol/client';
import { useToasts } from '../../state/toastStore.ts';
import { forwardPage, openPageThere, pageHere, type SessionThere } from './localPageThere.ts';

const server = (port: number, local: number | null): ForwardedServer => ({ port, url: `http://localhost:${port}/`, title: 'dev', localUrl: local === null ? null : `http://localhost:${local}/` });

/** A session there with `servers`, once forwarded, and the requests it got. */
function there(servers: ForwardedServer[], computer: Partial<SessionThere['computer']> = {}) {
  const calls: string[] = [];
  const call = async (method: string) => {
    calls.push(method);
    return { servers: method === 'computers.forward' ? servers : servers.map((s) => ({ ...s, localUrl: null })) };
  };
  return { calls, session: { client: { call } as unknown as SessionThere['client'], computer: { id: 'mac', name: 'Studio Mac', state: 'connected', access: 'full', ...computer }, sessionId: 's1' } satisfies SessionThere };
}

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
  });

  it('opens here without a word on the same port, and says so on another one', async () => {
    const { session, calls } = there([server(3000, 3000), server(5173, 60123)]);
    expect(await forwardPage(session, 'http://localhost:3000/a')).toBe('http://localhost:3000/a');
    expect(calls).toEqual(['computers.servers', 'computers.forward']);
    expect(toasts()).toEqual([]);
    expect(await forwardPage(session, 'http://localhost:5173/')).toBe('http://localhost:60123/');
    expect(toasts()).toEqual(['Opened on port 60123 here. Port 5173 is taken on this computer. If the page asks localhost:5173 for something, this computer answers and not Studio Mac.']);
  });

  it('forwards nothing for a port no server there has, or without Full access, and says why', async () => {
    const running = there([server(3000, 3000)]);
    expect(await forwardPage(running.session, 'http://localhost:5173/')).toBeNull();
    expect(running.calls).toEqual(['computers.servers']);
    for (const computer of [{ access: 'sessions' }, { access: null }, { state: 'offline' }] as const) {
      const { session, calls } = there([server(5173, 5173)], computer);
      expect(await forwardPage(session, 'http://localhost:5173/')).toBeNull();
      expect(calls).toEqual([]);
    }
    expect(toasts()).toHaveLength(3);
    expect(toasts()[0]).toContain('give this computer Full access on Studio Mac');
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
  });
});
