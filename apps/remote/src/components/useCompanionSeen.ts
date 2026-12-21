import { useEffect, useRef, useState } from 'react';
import { REMOTE_FEATURE_COMPANION_SEEN } from '@seshboard/protocol/remote-client';
import type { Client } from './Connected.tsx';

/** What you have seen of a companion's chat, by its keys (`lib/detailedChat.ts`), as times. */
export type Seen = Readonly<Record<string, number>>;

/**
 * What you have seen of a companion's chat and its threads: the computer's own, shared with its windows, or this phone's
 * from a computer without it. Null until it is known.
 */
export function useCompanionSeen(client: Client, features: readonly string[], companion: { id: string; key: string } | null): { seen: Seen | null; markSeen(upTo: Seen): void } {
  const shared = features.includes(REMOTE_FEATURE_COMPANION_SEEN);
  const id = companion?.id ?? null;
  const stored = companion ? `seshboard.companionSeen.${companion.key}` : null;
  const [seen, setSeen] = useState<Seen | null>(null);
  const current = useRef(seen);
  current.current = seen;
  useEffect(() => {
    setSeen(null);
    if (id === null) return;
    if (shared) {
      if (!client) return;
      let live = true;
      void client.call('companion.seen', { id }).then((r) => live && setSeen(r.seen), () => live && setSeen({}));
      const off = client.on('companion.seen', (event) => event.id === id && setSeen(event.seen));
      return () => {
        live = false;
        off();
      };
    }
    try {
      setSeen(JSON.parse((stored && localStorage.getItem(stored)) || '{}') as Seen);
    } catch {
      // Storage off: start from nothing.
      setSeen({});
    }
  }, [id, stored, shared, client]);
  return {
    seen,
    markSeen(upTo) {
      const before = current.current ?? {};
      const news = Object.entries(upTo).filter(([key, at]) => at > (before[key] ?? -1));
      if (!news.length || id === null) return;
      const next = { ...before, ...Object.fromEntries(news) };
      current.current = next;
      setSeen(next);
      if (shared) return void client?.call('companion.markSeen', { id, seen: Object.fromEntries(news) }).catch(() => {});
      try {
        if (stored) localStorage.setItem(stored, JSON.stringify(next));
      } catch {
        // Storage off: seen for now only.
      }
    },
  };
}
