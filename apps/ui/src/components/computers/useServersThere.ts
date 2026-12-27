import { useEffect, useMemo, useRef, useState } from 'react';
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
 * Answers to requests that can overlap (a read every 5 seconds over a slow link): `start` gives each request a check that
 * says whether its answer may still land, which only the latest one started may. `drop` turns away every answer on its way.
 */
export function latestOnly(): { start(): () => boolean; drop(): void } {
  let last = 0;
  return {
    start: () => {
      const mine = ++last;
      return () => mine === last;
    },
    drop: () => void last++,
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
      const here = await forwardPage({ client, computer, sessionId }, url);
      if (here) showInEmptyTab(tabId, here);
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
  const answers = useRef(latestOnly());
  const reads = shown && client !== null && givesServers(computer);
  const { id, name, state, access, features } = computer;
  useEffect(() => {
    if (!reads || !client) return;
    let current = true;
    const read = () => {
      // An older read that lands late would bring back ports closed since, or a server gone since.
      const fresh = answers.current.start();
      void client.call('computers.servers', { computerId: id, sessionId }).then(
        (r) => current && fresh() && setServers(r.servers),
        () => current && fresh() && setServers([]),
      );
    };
    read();
    const timer = setInterval(read, READ_MS);
    return () => {
      current = false;
      clearInterval(timer);
      setServers([]);
    };
  }, [client, id, sessionId, reads]);
  return useMemo(
    () =>
      serverOffers(servers, { client, computer: { id, name, state, access, features }, sessionId }, () => {
        answers.current.drop();
        setServers((all) => all.map((server) => ({ ...server, localUrl: null })));
      }),
    [servers, client, id, name, state, access, features, sessionId],
  );
}
