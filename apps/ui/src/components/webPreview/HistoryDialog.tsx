import { Bot, Globe, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { shortUrl, type BrowserVisit } from '@seshboard/protocol/client';
import { clearVisits, listVisits, removeVisit } from '../../state/browserHistory.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { toast } from '../../state/toastStore.ts';
import { useWebPreview } from '../../state/webPreviewStore.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Notice } from '../ui/Notice.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { BROWSER_OWNER } from './browserTabs.ts';
import { groupByDay, historyRows, visitPlace, type HistoryDay } from './historyList.ts';

type Scope = 'session' | 'all';

const DAY_ROW = 32;
const VISIT_ROW = 44;

/** What the dialog asks before it clears: a day's visits, or all of them (of the session, in its list). */
type Clearing = { kind: 'day'; day: HistoryDay } | { kind: 'all' };

/**
 * History (the page menu, ⌘Y): the pages the browser opened, by day, newest first, with a search on title and
 * address. In a session's browser it starts on that session's visits, with All for every one; in the Browser view it
 * lists all, a session's visits labelled with their project and session. A click opens the page in the tab.
 */
export function HistoryDialog({ tabId, onClose }: { tabId: string; onClose(): void }) {
  const tab = useWebPreview((s) => s.tabs.find((t) => t.id === tabId));
  const sessionId = tab && tab.owner !== BROWSER_OWNER ? tab.owner : null;
  const [scope, setScope] = useState<Scope>(sessionId ? 'session' : 'all');
  const [query, setQuery] = useState('');
  const [visits, setVisits] = useState<BrowserVisit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clearing, setClearing] = useState<Clearing | null>(null);
  const [version, setVersion] = useState(0);
  const filterSession = scope === 'session' ? sessionId : null;
  const field = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      listVisits(query, filterSession).then(
        (list) => current && (setVisits(list), setError(null)),
        (e: unknown) => current && setError(e instanceof Error ? e.message : String(e)),
      );
    }, query ? 150 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, filterSession, version]);

  const titles = useSessions((s) => s.sessions);
  const live = useSessions((s) => s.live);
  const sessionTitle = useCallback((id: string) => titles.get(id)?.title ?? live.get(id)?.name ?? null, [titles, live]);
  const days = useMemo(() => groupByDay(visits ?? [], Date.now()), [visits]);
  const rows = useMemo(() => historyRows(days), [days]);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (rows[i]!.kind === 'day' ? DAY_ROW : VISIT_ROW),
    getItemKey: (i) => {
      const row = rows[i]!;
      return row.kind === 'day' ? `day-${row.day.key}` : `visit-${row.visit.id}`;
    },
    overscan: 12,
  });

  const openVisit = (visit: BrowserVisit) => {
    if (!tab) return;
    useWebPreview.getState().navigate(tab.id, visit.url);
    onClose();
  };
  const remove = async (visit: BrowserVisit) => {
    try {
      await removeVisit(visit.id);
      setVisits((list) => list?.filter((v) => v.id !== visit.id) ?? null);
    } catch {
      toast("Couldn't remove the page from history", { tone: 'error' });
    }
  };
  const confirmClear = async () => {
    if (!clearing) return;
    const removed = await clearVisits(clearing.kind === 'day' ? { from: clearing.day.from, to: clearing.day.to } : null, filterSession);
    toast(removed === 1 ? '1 page cleared from history' : `${removed} pages cleared from history`, { icon: 'browser' });
    setVersion((v) => v + 1);
  };

  const empty = visits !== null && visits.length === 0;
  const allLabel = filterSession ? 'Clear this session’s history…' : 'Clear all history…';
  return (
    <>
      <Dialog
        title="History"
        width="md"
        placement="top"
        flush
        initialFocus={field}
        onClose={onClose}
        footerStart={
          <Button variant="danger" size="sm" icon={<Trash2 size={12} aria-hidden />} disabled={empty || visits === null} onClick={() => setClearing({ kind: 'all' })} data-browser-history-clear-all="">
            {allLabel}
          </Button>
        }
        footer={<Button onClick={onClose}>Close</Button>}
        data-browser-history-dialog={filterSession ?? 'all'}
      >
        <div className="flex items-center gap-2 px-4 pt-1 pb-2">
          <input
            ref={field}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              const first = rows.find((r) => r.kind === 'visit');
              if (e.key === 'Enter' && first?.kind === 'visit') openVisit(first.visit);
            }}
            placeholder="Search history"
            aria-label="Search history"
            spellCheck={false}
            className={`${FIELD} h-7 min-w-0 flex-1 bg-card px-2.5 text-ui`}
            data-browser-history-search=""
          />
          {sessionId && (
            <SegmentedControl<Scope>
              mode="radio"
              size="md"
              label="Whose history"
              value={scope}
              onChange={setScope}
              segments={[
                { value: 'session', label: 'This session', data: { 'data-browser-history-scope': 'session' } },
                { value: 'all', label: 'All', data: { 'data-browser-history-scope': 'all' } },
              ]}
            />
          )}
        </div>
        {error && (
          <Notice inline tone="error" className="mx-4 mb-2 px-3 py-1.5 text-meta">
            Couldn't load the history. {error}
          </Notice>
        )}
        <div ref={scroller} className="h-[min(60vh,520px)] overflow-y-auto px-2 pb-2" data-browser-history-list="">
          {empty && (
            <p className="px-3 py-8 text-center text-ui text-muted" data-browser-history-empty="">
              {query ? 'No pages match.' : filterSession ? 'This session’s browser has no history yet.' : 'No history yet.'}
            </p>
          )}
          <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index]!;
              return (
                <div key={item.key} className="absolute inset-x-0" style={{ top: item.start, height: item.size }}>
                  {row.kind === 'day' ? (
                    <div className="flex h-full items-end justify-between gap-2 px-2 pb-1" data-browser-history-day={row.day.key}>
                      <h3 className="text-meta font-semibold text-muted">{row.day.label}</h3>
                      <Button variant="quiet" size="sm" onClick={() => setClearing({ kind: 'day', day: row.day })} data-browser-history-clear-day={row.day.key}>
                        Clear day
                      </Button>
                    </div>
                  ) : (
                    <VisitRow visit={row.visit} place={visitPlace(row.visit, sessionTitle, filterSession !== null)} onOpen={openVisit} onRemove={remove} />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </Dialog>
      {clearing && (
        <ConfirmDialog
          title={clearing.kind === 'day' ? `Clear the history of ${/^(Today|Yesterday)$/.test(clearing.day.label) ? clearing.day.label.toLowerCase() : clearing.day.label}?` : filterSession ? 'Clear this session’s history?' : 'Clear all history?'}
          danger
          confirmLabel="Clear"
          body={
            clearing.kind === 'day'
              ? `Seshboard forgets the ${clearing.day.visits.length === 1 ? 'page' : `${clearing.day.visits.length} pages`} you opened that day${filterSession ? ' in this session' : ''}.`
              : filterSession
                ? 'Seshboard forgets every page this session’s browser opened.'
                : 'Seshboard forgets every page the browser opened, and the address bar stops suggesting them. Logins and site data stay.'
          }
          data={{ 'data-browser-history-confirm': clearing.kind }}
          onConfirm={confirmClear}
          onClose={() => setClearing(null)}
        />
      )}
    </>
  );
}

const timeOf = (time: number) => new Date(time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

function VisitRow({ visit, place, onOpen, onRemove }: { visit: BrowserVisit; place: string | null; onOpen(visit: BrowserVisit): void; onRemove(visit: BrowserVisit): void }) {
  return (
    <div className="group relative flex h-full items-center rounded-md hover:bg-border/45" data-browser-history-visit={visit.id}>
      <button type="button" onClick={() => onOpen(visit)} className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-md pr-9 pl-2 text-left" aria-label={`Open ${visit.title || shortUrl(visit.url)}`}>
        {visit.favicon ? <img src={visit.favicon} alt="" className="size-4 shrink-0 rounded-sm" /> : <Globe size={14} aria-hidden className="shrink-0 text-faint" />}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-ui text-text">{visit.title || shortUrl(visit.url)}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted">
            <span className="truncate font-mono">{shortUrl(visit.url)}</span>
            {place && <span className="shrink-0 truncate text-faint" data-browser-history-place="">· {place}</span>}
            {visit.byAgent && (
              <span className="flex shrink-0 items-center gap-0.5 text-faint" data-browser-history-agent="">
                · <Bot size={11} aria-hidden /> Agent
              </span>
            )}
          </span>
        </span>
        <span className="shrink-0 text-meta text-muted tabular-nums">{timeOf(visit.visitedAt)}</span>
      </button>
      <Button
        variant="quiet"
        size="sm"
        iconOnly
        icon={<X size={12} aria-hidden />}
        aria-label="Remove from history"
        data-tooltip="Remove from history"
        onClick={() => onRemove(visit)}
        className="absolute right-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
        data-browser-history-remove={visit.id}
      />
    </div>
  );
}
