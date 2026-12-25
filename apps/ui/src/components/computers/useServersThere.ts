import { useEffect, useMemo, useState } from 'react';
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
 * The dev servers a session on another computer runs, for its browser's empty tab (#551). Read only while `shown`; a
 * click opens them on this computer (`forwardPage`), so looking at the list takes no ports here.
 */
export function useServersThere({ client, computer, sessionId }: SessionThere, shown: boolean): ServerOffer[] {
  const [servers, setServers] = useState<readonly ForwardedServer[]>([]);
  const reads = shown && client !== null && givesServers(computer);
  const { id, name, state, access, features } = computer;
  useEffect(() => {
    if (!reads || !client) return;
    let current = true;
    const read = () =>
      void client.call('computers.servers', { computerId: id, sessionId }).then(
        (r) => current && setServers(r.servers),
        () => current && setServers([]),
      );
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
      servers.map(({ url, title, localUrl }) => ({
        url,
        title,
        open: async (tabId) => {
          const here = await forwardPage({ client, computer: { id, name, state, access, features }, sessionId }, url);
          if (here) showInEmptyTab(tabId, here);
        },
        ...(localUrl && client
          ? {
              closeHere: async () => {
                await client.call('computers.unforward', { computerId: id, sessionId });
                setServers((all) => all.map((server) => ({ ...server, localUrl: null })));
              },
            }
          : {}),
      })),
    [servers, client, id, name, state, access, features, sessionId],
  );
}
