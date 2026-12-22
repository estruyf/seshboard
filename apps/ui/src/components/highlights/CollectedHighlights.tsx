import { RotateCcw, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { highlightFor, highlightTitle, resolveHighlights, type CollectedHighlight } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { Markdown } from '../transcript/Markdown.tsx';
import { Button } from '../ui/Button.tsx';
import { toast } from '../../state/toastStore.ts';
import { HighlightChip } from './HighlightChip.tsx';
import { collectedGroups } from './collectedGroups.ts';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Settings › Conversation › Collected: the blocks with Collects them in a list from the last 7 days, by block ("Deleted
 * this week · 5"), each with a link back to its session. Restore shows only where git can bring a file back; otherwise
 * the agent's own words on how to restore are what there is.
 */
export function CollectedHighlights() {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const settings = usePreferences((s) => s.prefs.replyHighlights);
  const blocks = useMemo(() => resolveHighlights(settings), [settings]);
  const [items, setItems] = useState<CollectedHighlight[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!client) return;
    void client.call('highlights.collected', { since: Date.now() - WEEK_MS }).then(
      ({ items: next }) => setItems(next),
      () => setItems([]),
    );
  }, [client]);
  useEffect(() => {
    load();
    return client?.on('highlights.collected', load);
  }, [client, load]);
  const groups = useMemo(() => collectedGroups(items ?? []), [items]);

  const open = (sessionId: string) => {
    useSessions.getState().closeSettings();
    useSessions.getState().select(sessionId);
  };
  const restore = async (item: CollectedHighlight, path: string) => {
    if (!client || busy) return;
    setBusy(`${item.id}:${path}`);
    try {
      const { restored } = await client.call('highlights.restore', { id: item.id, path });
      toast(`Restored ${restored}`);
      load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (items === null) return <p className="text-ui text-muted">Loading…</p>;
  if (groups.length === 0) return <p className="text-ui text-muted" data-collected-empty>Nothing collected this week. Blocks with Collects them in a list show here, such as Deleted.</p>;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" data-collected-highlights>
      {groups.map((group) => {
        const block = highlightFor(blocks, group.token) ?? { name: highlightTitle(group.token), icon: 'info' as const, colour: 'link' as const };
        return (
          <section key={group.token} className="min-w-0 rounded-lg bg-text/4 p-3" data-collected-group={group.token}>
            <h3 className="mb-2 flex items-center gap-2 text-ui font-semibold">
              <HighlightChip block={block} />
              <span>this week · {group.items.length}</span>
            </h3>
            <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
              {group.items.map((item) => (
                <li key={item.id} className="group/collected flex min-w-0 items-start gap-3 rounded-md bg-bg px-3 py-2" data-collected-item={item.id}>
                  <div className="min-w-0 flex-1 text-ui [&_.markdown]:text-ui [&_p]:my-0.5">
                    <Markdown text={item.body} />
                    <button type="button" className="mt-0.5 block max-w-full truncate text-left text-meta text-link hover:underline" onClick={() => open(item.sessionId)} data-collected-session={item.sessionId}>
                      {item.title ?? 'Open the session'}
                    </button>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    {item.restorable.map((path) => (
                      <Button
                        key={path}
                        size="sm"
                        icon={<RotateCcw size={12} aria-hidden />}
                        disabled={busy !== null}
                        aria-busy={busy === `${item.id}:${path}` || undefined}
                        onClick={() => void restore(item, path)}
                        data-tooltip={`Bring ${path} back from git, as it was before it was deleted`}
                        data-collected-restore={path}
                      >
                        {busy === `${item.id}:${path}` ? 'Restoring…' : item.restorable.length > 1 ? `Restore ${path}` : 'Restore'}
                      </Button>
                    ))}
                    <Button
                      variant="quiet"
                      size="sm"
                      iconOnly
                      icon={<X size={14} aria-hidden />}
                      onClick={() => void client?.call('highlights.forget', { id: item.id }).catch((e: Error) => toast(e.message))}
                      data-tooltip="Take off the list"
                      aria-label="Take off the list"
                      data-collected-forget={item.id}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
