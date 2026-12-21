import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import type { CompanionCard, NamedCompanion, TrayState } from '@seshboard/protocol/client';
import { matches } from '../../lib/shortcuts.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { Button } from '../ui/Button.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { SectionHeader } from '../ui/SectionHeader.tsx';
import { CompanionBoard } from './CompanionBoard.tsx';
import type { CompanionOverviewValue } from './CompanionOverview.tsx';
import { GENERAL, type CompanionThreads } from './companionThreads.ts';
import { InboxJobCard, InboxRow } from './InboxJob.tsx';
import { InboxWaiting } from './InboxWaiting.tsx';
import { inboxRows, type InboxFilter } from './inboxRows.ts';

const chips = [
  { state: 'needs-you', label: 'Waiting', dot: 'bg-warn' },
  { state: 'running', label: 'Working', dot: 'bg-accent-ink' },
  { state: 'review', label: 'Review', dot: 'bg-unread' },
  { state: 'done', label: 'Done today', dot: 'bg-ok' },
] as const;

export type InboxCompanion = Pick<NamedCompanion, 'id' | 'sessionId' | 'name' | 'body' | 'color' | 'appearance' | 'suggestions'> & {
  computerId?: string;
};

interface InboxProps {
  companion: InboxCompanion;
  overview: CompanionOverviewValue;
  threads: CompanionThreads;
  board: boolean;
  onFind(): void;
  onOrder(ids: string[]): void;
  composer: ReactNode;
  cards: readonly CompanionCard[];
  approvals: readonly { at: number; node: ReactNode }[];
  active?: boolean;
}

/** A companion's inbox and the full-width board use the same counts, decisions and composer. */
export function CompanionInbox({ companion, overview, threads, board, onFind, onOrder, composer, cards, approvals, active = true }: InboxProps) {
  const [filter, setFilter] = useState<InboxFilter | null>(null);
  const [earlier, setEarlier] = useState(false);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState(false);
  const [flash, setFlash] = useState<TrayState | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const selected = overview.openJob ?? GENERAL;
  const { rows, counts, groups } = threads;
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const { visible, older, earlierCount, moreCount, order } = useMemo(() => inboxRows(rows, filter, earlier, query, more), [rows, filter, earlier, query, more]);
  const previous = useRef<string[]>([]);
  useEffect(() => {
    if (previous.current.length === order.length && order.every((id, i) => previous.current[i] === id)) return;
    previous.current = order;
    onOrder(order);
  }, [order, onOrder]);

  useEffect(() => {
    if (!active) return;
    const find = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || !matches(event, 'companion.find-job') || useSessions.getState().selectedId !== companion.sessionId) return;
      event.preventDefault();
      onFind();
      setFilter(null);
      setEarlier(true);
      setSearch(true);
      requestAnimationFrame(() => input.current?.focus());
    };
    window.addEventListener('keydown', find);
    return () => window.removeEventListener('keydown', find);
  }, [active, onFind, companion.sessionId]);
  useEffect(() => {
    if (search && !board) input.current?.focus();
  }, [search, board]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 2_000);
    return () => clearTimeout(timer);
  }, [flash]);
  const choose = (state: InboxFilter) => {
    if (!board) {
      setFilter(filter === state ? null : state);
      return;
    }
    const target = state === 'review' && !counts.review && counts['follow-up'] ? 'follow-up' : state;
    const column = root.current?.querySelector<HTMLElement>(`[data-board-column="${target}"]`);
    column?.scrollIntoView({ block: 'nearest' });
    column?.querySelector('[data-board-list]')?.scrollTo({ top: 0 });
    setFlash(target);
  };
  useEffect(() => {
    setFilter(null);
    setQuery('');
    setSearch(false);
  }, [board]);

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]:enabled'));
    const index = options.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    options[index + (event.key === 'ArrowUp' ? -1 : 1)]?.focus();
  };
  const tabStop = order.includes(selected) ? selected : order[0];
  const thread = (row: (typeof visible)[number]) => <InboxRow key={row.id} row={row} overview={overview} selected={row.id === selected} tabStop={row.id === tabStop} />;
  const jobCard = (id: string) => {
    const row = byId.get(id);
    return row && <InboxJobCard key={`job:${id}`} row={row} overview={overview} board={board} />;
  };
  const decisions = cards.filter((c) => c.state === 'open' && (c.kind === 'proposal' || c.kind === 'change'));
  const waitingCount = counts['needs-you'] + approvals.length + decisions.length + companion.suggestions.filter((s) => s.state === 'new').length;
  const hasWaiting = waitingCount > 0 || groups.later.length > 0;
  const waiting = <InboxWaiting companion={companion} overview={overview} groups={groups} cards={decisions} approvals={approvals} jobCard={jobCard} />;
  return (
    // The list is a side panel next to the open thread (`bg-sidebar`, as the sidebar is), the board the whole view.
    <div ref={root} className={`@container flex h-full min-h-0 w-full min-w-0 flex-col ${board ? 'bg-bg' : 'bg-sidebar forced-colors:border-r'}`} data-companion-inbox={companion.id}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
        <div className="flex basis-full flex-wrap items-center gap-1">
          {chips.map(({ state, label, dot }) => (
            <Button key={state} size="sm" variant="quiet" selected={!board && filter === state} aria-pressed={board ? undefined : filter === state} onClick={() => choose(state)} data-inbox-count={state === 'running' ? 'working' : state}>
              <span className={`size-1.5 rounded-full ${dot}`} aria-hidden />
              {label}
              <span className="font-semibold tabular-nums">{counts[state] + (state === 'review' ? counts['follow-up'] : 0)}</span>
            </Button>
          ))}
          {board && <span className="ml-auto text-meta text-muted">A count filters the list</span>}
        </div>
      </div>
      {board ? (
        <CompanionBoard threads={threads} waiting={waiting} waitingCount={waitingCount} flash={flash} jobCard={jobCard} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3" data-inbox-list>
          {hasWaiting && (!filter || filter === 'needs-you') && (
            <section className="mb-3">
              <SectionHeader as="h3" tone="needs-you" count={waitingCount} className="mb-1.5">Waiting on you</SectionHeader>
              {waiting}
            </section>
          )}
          <SectionHeader as="h3" action={<Button variant="quiet" size="sm" iconOnly icon={<Search size={14} />} aria-label="Find a job" shortcut="companion.find-job" onClick={() => { setSearch(!search); setQuery(''); }} data-inbox-find />}>Threads</SectionHeader>
          {search && <input ref={input} type="search" aria-label="Find a job" placeholder="Find a job" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setQuery(''); setSearch(false); } }} className={`${FIELD} my-2 h-7 w-full px-2.5 text-ui`} data-inbox-search />}
          {/* One keyboard path through today's rows and Earlier's: ↑ and ↓ cross from one list to the other. */}
          <div onKeyDown={move}>
            <div role="listbox" data-inbox-threads aria-label="Threads">
              {visible.map(thread)}
            </div>
            {!visible.length && <p className="p-2 text-ui text-muted">No matching threads.</p>}
            {/* Under the rows it adds to, its text in line with theirs; it goes once they show. */}
            {moreCount > 0 && (
              <div className="mt-1 flex items-center pl-1.5" data-inbox-footer>
                <Button variant="quiet" size="sm" onClick={() => setMore(true)} data-inbox-more>{moreCount} more today</Button>
              </div>
            )}
            {/* A section of its own: the toggle stays above the rows it opens, however many there are. */}
            {earlierCount > 0 && (
              <section className="mt-3" data-inbox-earlier-section>
                <SectionHeader as="h3" count={earlierCount} className="h-6" toggle={{ expanded: earlier, onToggle: () => setEarlier(!earlier), data: { 'data-inbox-earlier': true } }}>Earlier</SectionHeader>
                {earlier && (
                  <div role="listbox" data-inbox-threads="earlier" aria-label="Earlier threads" className="mt-1">
                    {older.map(thread)}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      )}
      {composer}
    </div>
  );
}
