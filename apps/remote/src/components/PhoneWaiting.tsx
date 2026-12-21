import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Clock } from 'lucide-react';
import { laneColor, laterCount, laterTime, type AskedHere, type WaitingItem } from '@seshboard/protocol/remote-client';
import { cardRowKey } from '../lib/detailedChat.ts';
import { age } from '../lib/groups.ts';
import { PhoneCompanionCard } from './CompanionCards.tsx';
import { BoxFace, useDark } from './CompanionParts.tsx';
import { LaterButton, LaterSheet } from './PhoneLater.tsx';
import { PhoneQuestion } from './PhoneQuestion.tsx';
import { PhoneRowView } from './PhoneRows.tsx';
import { jobLine, JobReview, JobState, PromptCard, SessionNames } from './PhoneSessions.tsx';
import { Sheet } from './Sheet.tsx';
import { useReading, type RowParts } from './TranscriptRow.tsx';
import { Button } from './ui.tsx';
import { useDetailedChat, type PhoneDetailed } from './usePhoneDetailed.ts';

/** The question as the message it was asked with holds it, and that message's row. */
function askedOf(chat: PhoneDetailed, id: string): { key: string; asked: AskedHere } | null {
  for (const [key, list] of chat.chat.asked) {
    const one = list.find((a) => a.open?.id === id);
    if (one) return { key, asked: one };
  }
  return null;
}

/**
 * Waiting on you (board 23): what needs your call, then what needs your look, then what you handled today. The first
 * call is open, so a companion with one question is one tap away from its answer.
 */
export function PhoneWaiting({ parts, compact, onRefresh, computer }: { parts: RowParts; compact: boolean; onRefresh(): void; computer: string | undefined }) {
  const chat = useDetailedChat();
  const { waiting, wanted } = chat;
  /** The open row: yours to choose, else the first that needs your call. */
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set(['handled']));
  const root = useRef<HTMLDivElement>(null);
  const reading = useReading(parts);
  const handled = chat.companion.handled ?? [];
  const opened = picked === undefined ? (waiting.call[0]?.key ?? null) : picked;

  // Overview or the line over the box asked for one item.
  useEffect(() => {
    if (wanted === null) return;
    chat.tookWanted();
    setPicked(wanted);
    setFolded(new Set(['handled']));
    requestAnimationFrame(() => root.current?.querySelector(`[data-remote-waiting-item="${CSS.escape(wanted)}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [wanted]);

  const section = (id: 'call' | 'look' | 'handled', title: string, count: number, tone: string, children: ReactNode) =>
    count > 0 && (
      <section data-remote-waiting-section={id}>
        <h2>
          <button
            type="button"
            aria-expanded={!folded.has(id)}
            onClick={() => {
              const next = new Set(folded);
              if (!next.delete(id)) next.add(id);
              setFolded(next);
            }}
            className={`flex min-h-10 w-full items-center gap-1.5 rounded-lg px-1 text-left text-meta font-semibold tracking-wide uppercase active:bg-selected pointer-fine:min-h-7 ${tone}`}
            data-remote-waiting-fold={id}
          >
            {title}
            <span className="font-normal text-faint tabular-nums">{count}</span>
            <ChevronRight className={`size-3.5 text-faint transition-transform motion-reduce:transition-none ${folded.has(id) ? '' : 'rotate-90'}`} aria-hidden />
          </button>
        </h2>
        {!folded.has(id) && <ul className="flex flex-col gap-1.5">{children}</ul>}
      </section>
    );
  const rows = (items: readonly WaitingItem[]) =>
    items.map((item) => (
      <WaitingRow key={item.key} item={item} open={opened === item.key} onToggle={() => setPicked(opened === item.key ? null : item.key)}>
        <WaitingBody item={item} parts={parts} compact={compact} onRead={reading.read} onRefresh={onRefresh} computer={computer} />
      </WaitingRow>
    ));
  return (
    <div ref={root} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2 sm:px-6" data-remote-waiting>
      <SessionNames>
        <div className="safe-bottom mx-auto flex w-full max-w-3xl flex-col gap-2">
          <LaterList />
          {!waiting.call.length && !waiting.look.length && (
            <p className="py-8 text-center text-ui text-muted" data-remote-waiting-empty>
              Nothing waits on you.
            </p>
          )}
          {section('call', 'Needs your call', waiting.call.length, 'text-warn', rows(waiting.call))}
          {section('look', 'Needs your look', waiting.look.length, 'text-unread', rows(waiting.look))}
          {section(
            'handled',
            'Handled',
            handled.length,
            'text-faint',
            handled.map((question) => {
              const asked = [...chat.chat.asked.values()].flat().find((one) => one.editable === question.id);
              return (
                <li key={question.id} className="rounded-xl border border-border bg-card px-3.5 py-2" data-remote-waiting-handled={question.id}>
                  <p className="text-ui font-medium [overflow-wrap:anywhere]">{question.question}</p>
                  {asked ? <PhoneQuestion asked={asked} /> : <p className="text-ui text-muted">{question.answer === null ? 'Dismissed' : `You chose ${question.answer}`}</p>}
                </li>
              );
            }),
          )}
        </div>
      </SessionNames>
      {reading.sheet}
    </div>
  );
}

/** One thing that waits: the round box resolves it, its line opens it, and what it wants is under its title. */
function WaitingRow({ item, open, onToggle, children }: { item: WaitingItem; open: boolean; onToggle(): void; children: ReactNode }) {
  const chat = useDetailedChat();
  const dark = useDark();
  const job = item.job ? chat.jobs.get(item.job) : undefined;
  const source = job?.title ?? chat.companion.name;
  const jump = () => {
    if (item.kind === 'question') return chat.jump(askedOf(chat, item.id)?.key ?? item.id);
    if (item.job) return chat.openJobThread(item.job);
    chat.jump(cardRowKey(item.id));
  };
  // A suggestion and a request of the chat itself have no message to go to.
  const message = item.kind === 'question' ? Boolean(askedOf(chat, item.id)?.key) : item.kind === 'card' || (item.job !== null && chat.chat.asks.rootOf.has(item.job));
  return (
    <li className="min-w-0 rounded-xl border border-border bg-card" data-remote-waiting-item={item.key} data-remote-waiting-kind={item.kind} data-remote-waiting-open={open || undefined}>
      <div className="flex min-w-0 items-center">
        <button type="button" role="checkbox" aria-checked={false} disabled={!chat.client} aria-label={`Resolve without answering: ${item.title}`} title="Resolve without answering" onClick={() => chat.dismiss(item)} className="flex size-12 shrink-0 items-center justify-center disabled:opacity-50" data-remote-waiting-resolve={item.key}>
          <span aria-hidden className="size-5 rounded-full border border-faint bg-bg" />
        </button>
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-14 min-w-0 flex-1 items-center gap-2 py-1.5 pr-3 text-left" data-remote-waiting-row={item.key}>
          <span className="min-w-0 flex-1">
            <span className={`block text-ui font-semibold ${open && item.kind !== 'question' ? '[overflow-wrap:anywhere]' : 'truncate'}`}>{item.title}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted">
              {job ? <span aria-hidden className="h-3 w-[3px] shrink-0 rounded-full" style={{ background: laneColor(job.lane, dark) }} /> : <BoxFace companion={chat.companion} state="done" size={16} />}
              {source !== item.title && <span className="min-w-0 truncate">{source}</span>}
              <span className={`flex shrink-0 items-center gap-1 ${item.kind === 'look' ? 'text-unread' : item.kind === 'suggestion' ? '' : 'font-semibold text-warn'}`}>
                {item.until != null && <Clock className="size-3" aria-hidden data-remote-waiting-back />}
                {item.want}
              </span>
              {item.kind !== 'suggestion' && <span className="shrink-0 text-faint tabular-nums">{age(item.at, chat.now)}</span>}
            </span>
          </span>
          <ChevronRight className={`size-4 shrink-0 text-faint transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} aria-hidden />
        </button>
      </div>
      {open && (
        <div className="flex min-w-0 flex-col gap-2 px-3 pb-2" data-remote-waiting-body={item.key}>
          {children}
          <div className="flex items-center">
            {message && (
              <Button variant="quiet" size="md" className="px-3!" onClick={jump} data-remote-waiting-jump={item.key}>
                {item.job && item.kind !== 'question' ? 'Show in thread' : 'Show message'}
              </Button>
            )}
            {item.kind !== 'question' && chat.putOff && <LaterButton title={item.title} timed disabled={!chat.client} hook={item.key} onPick={(until) => void chat.putOff!(item, until)} />}
          </div>
        </div>
      )}
    </li>
  );
}

/** What an open row shows: the message it came from and its answers, as they are where it was asked. */
function WaitingBody({ item, parts, compact, onRead, onRefresh, computer }: { item: WaitingItem; parts: RowParts; compact: boolean; onRead(key: string): void; onRefresh(): void; computer: string | undefined }) {
  const chat = useDetailedChat();
  const job = item.job ? chat.jobs.get(item.job) : undefined;
  if (item.kind === 'question') {
    const found = askedOf(chat, item.id);
    const row = found?.key ? chat.chat.rootRow(found.key) : null;
    return (
      <>
        {row?.kind === 'item' && row.item.kind === 'text' && <PhoneRowView row={row} parts={parts} compact={compact} onRead={onRead} />}
        {found && <PhoneQuestion asked={found.asked} />}
      </>
    );
  }
  if (item.kind === 'suggestion') {
    const suggestion = chat.companion.suggestions?.find((s) => s.id === item.id);
    const button = (action: 'start' | 'not-now' | 'never', label: string, variant: 'primary' | 'secondary' | 'quiet') => (
      <Button size="md" variant={variant} disabled={!chat.client} onClick={() => void chat.suggestion(item.id, action)} {...{ [`data-remote-suggestion-${action}`]: '' }}>
        {label}
      </Button>
    );
    return suggestion ? (
      <div className="flex flex-wrap items-center gap-2" data-remote-suggestion={item.id}>
        {suggestion.project && <p className="w-full text-meta text-muted">{suggestion.project}</p>}
        {button('start', 'Start', 'primary')}
        {button('not-now', 'Not now', 'secondary')}
        {button('never', 'Never', 'quiet')}
      </div>
    ) : null;
  }
  if (item.kind === 'look')
    return job ? (
      <>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2">
          <JobState job={job} />
          <p className="min-w-0 text-ui [overflow-wrap:anywhere]">{jobLine(job)}</p>
        </div>
        <JobReview job={job} />
      </>
    ) : null;
  if (item.kind === 'card') {
    const card = chat.cards.find((c) => c.id === item.id);
    return card && chat.client ? <PhoneCompanionCard client={chat.client} companionId={chat.companion.id} card={card} onOpenSession={chat.openSession} /> : null;
  }
  const prompt = chat.prompts.find((p) => p.requestId === item.id);
  if (prompt) return <PromptCard prompt={prompt} title={job?.title ?? chat.companion.name} agent={job ? undefined : chat.companion.name} onGone={onRefresh} computer={computer} />;
  return (
    <>
      <p className="text-ui [overflow-wrap:anywhere] text-muted">{job?.where ? `Answer it on ${job.where}.` : ((job && jobLine(job)) ?? item.title)}</p>
      {job?.listed && (
        <Button size="md" className="self-start" onClick={() => chat.openSession(job.id)} data-remote-job-open>
          Open session
        </Button>
      )}
    </>
  );
}

/** Later: what you put off, with when it comes back. */
function LaterList() {
  const chat = useDetailedChat();
  const { later } = chat.waiting;
  const count = laterCount(chat.waiting);
  const [open, setOpen] = useState(false);
  const [retime, setRetime] = useState<WaitingItem | null>(null);
  if (!count && !open) return null;
  const group = (title: string, items: readonly WaitingItem[]) =>
    items.length > 0 && (
      <section data-remote-later-group={title.toLowerCase()}>
        <h3 className="pt-2 text-meta font-semibold tracking-wide text-faint uppercase">{title}</h3>
        {items.map((item) => (
          <div key={item.key} className="flex min-h-12 min-w-0 items-center" data-remote-later-item={item.key}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-ui font-medium">{item.title}</span>
              {item.until != null && <span className="block text-meta text-muted tabular-nums">{laterTime(item.until, chat.now)}</span>}
            </span>
            {chat.putOff && (
              <Button variant="quiet" size="md" className="px-3!" disabled={!chat.client} aria-label={`Another time for ${item.title}`} onClick={() => setRetime(item)}>
                <Clock className="size-4" aria-hidden />
              </Button>
            )}
            {/* A computer whose Later has no times can't bring one back. */}
            {chat.putOff && (
              <Button variant="quiet" size="md" className="px-3!" disabled={!chat.client} onClick={() => void chat.putOff!(item, undefined)} data-remote-later-remove={item.key}>
                Remove
              </Button>
            )}
          </div>
        ))}
      </section>
    );
  return (
    <>
      <Button variant="quiet" size="md" className="self-end px-3!" aria-haspopup="dialog" onClick={() => setOpen(true)} data-remote-later-list={count}>
        <Clock className="size-4" aria-hidden />
        Later <span className="tabular-nums">{count}</span>
      </Button>
      {open && (
        <Sheet title="Later" onClose={() => setOpen(false)} hook="companion-later-list">
          {group('Overdue', later.overdue)}
          {group('Upcoming', later.upcoming)}
          {group('Set aside', later.aside)}
          {!count && <p className="py-4 text-ui text-muted">Nothing is put off.</p>}
        </Sheet>
      )}
      {retime && chat.putOff && <LaterSheet title={retime.title} onPick={(until) => void chat.putOff!(retime, until)} onClose={() => setRetime(null)} />}
    </>
  );
}
