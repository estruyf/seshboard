import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { ForwardedServer } from '@seshboard/protocol/client';
import { useWebPreview } from '../../state/webPreviewStore.ts';
import type { ServerOffer } from '../webPreview/serverOffers.ts';
import { forwardPage, givesServers, type SessionThere } from './localPageThere.ts';

/** How often the list is read again while an empty tab shows it. */
const READ_MS = 5_000;

/** Shows a page in the empty tab that asked for it, unless you went on meanwhile: the tab closed, or has an address now. */
export function showInEmptyTab(tabId: string, url: string): void {
  const { tabs, active, navigate, shown, titled } = useWebPreview.getState();
  const tab = tabs.find((t) => t.id === tabId && t.url === null);
  if (!tab) return;
  // `navigate` brings its tab to the front: one you left meanwhile gets its page where it is.
  if (active.get(tab.owner) === tabId) return navigate(tabId, url);
  shown(tabId, url);
  titled(tabId, url);
}

/**
 * Answers to requests that can overlap (a read every 5 seconds over a link slower than that): `start` gives each request
 * a check that says whether its answer may land, and counts it as landed when it may. One lands unless a newer one
 * already did, or `drop` came after it started. Only the latest one started would never land on a slow link.
 */
export function newerOnly(): { start(): () => boolean; drop(): void } {
  let started = 0;
  let landed = 0;
  let dropped = 0;
  return {
    start: () => {
      const mine = ++started;
      return () => {
        if (mine <= landed || mine <= dropped) return false;
        landed = mine;
        return true;
      };
    },
    drop: () => void (dropped = started),
  };
}

/**
 * The servers list of one read loop: `read` asks again, `closed` says the ports here closed (so no read from before
 * lands, and no server has a port here any more), `stop` ends the loop and empties the list.
 */
export function serversList(ask: () => Promise<readonly ForwardedServer[]>, set: Dispatch<SetStateAction<readonly ForwardedServer[]>>): { read(): void; closed(): void; stop(): void } {
  const answers = newerOnly();
  let current = true;
  return {
    read: () => {
      // An older read that lands late would bring back ports closed since, or a server gone since.
      const fresh = answers.start();
      void ask().then(
        (servers) => current && fresh() && set(servers),
        () => current && fresh() && set([]),
      );
    },
    closed: () => {
      answers.drop();
      set((all) => all.map((server) => ({ ...server, localUrl: null })));
    },
    stop: () => {
      current = false;
      set([]);
    },
  };
}

/**
 * The offers for `servers`: a click opens one here (`forwardPage`) in the tab it was clicked in, and while they have
 * ports here, **Close the ports** closes them and then calls `closed`.
 */
export function serverOffers(servers: readonly ForwardedServer[], { client, computer, sessionId }: SessionThere, closed: () => void): ServerOffer[] {
  const closeHere =
    client && servers.some((server) => server.localUrl)
      ? async () => {
          await client.call('computers.unforward', { computerId: computer.id, sessionId });
          closed();
        }
      : null;
  return servers.map(({ url, title }) => ({
    url,
    title,
    open: async (tabId) => {
      const show = async (there: SessionThere): Promise<void> => {
        const here = await forwardPage(there, url, (allowed) => void show(allowed));
        if (here) showInEmptyTab(tabId, here);
      };
      await show({ client, computer, sessionId });
    },
    ...(closeHere ? { closeHere } : {}),
  }));
}

/**
 * The dev servers a session on another computer runs, for its browser's empty tab (#551). Read only while `shown`; a
 * click opens them on this computer (`forwardPage`), so looking at the list takes no ports here.
 */
export function useServersThere({ client, computer, sessionId }: SessionThere, shown: boolean): ServerOffer[] {
  const [servers, setServers] = useState<readonly ForwardedServer[]>([]);
  const list = useRef<ReturnType<typeof serversList> | null>(null);
  const reads = shown && client !== null && givesServers(computer);
  const { id, name, state, access, features, opensServers } = computer;
  useEffect(() => {
    if (!reads || !client) return;
    const mine = serversList(async () => (await client.call('computers.servers', { computerId: id, sessionId })).servers, setServers);
    list.current = mine;
    mine.read();
    const timer = setInterval(mine.read, READ_MS);
    return () => {
      clearInterval(timer);
      mine.stop();
      if (list.current === mine) list.current = null;
    };
  }, [client, id, sessionId, reads]);
  return useMemo(
    () =>
      serverOffers(servers, { client, computer: { id, name, state, access, features, opensServers }, sessionId }, () => list.current?.closed()),
    [servers, client, id, name, state, access, features, opensServers, sessionId],
  );
}
