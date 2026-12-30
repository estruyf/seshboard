import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Clock, MessagesSquare } from 'lucide-react';
import { laterCount, laterTime, type AskedHere, type HandledQuestion, type WaitingItem } from '@seshboard/protocol/client';
import { shortAge } from '../../lib/format.ts';
import { matches } from '../../lib/shortcuts.ts';
import { useCompanionAnswers } from '../../state/companionAnswersStore.ts';
import { useCompanionThread } from '../../state/companionThreadStore.ts';
import { dismissLater, undoDismissal } from '../../state/dismissals.ts';
import { AnsweredLine } from '../companions/CompanionQuestionCard.tsx';
import { Suggestion } from '../companions/CompanionSuggestions.tsx';
import { JobQuestionCard, useJobAsk } from '../companions/JobQuestionCard.tsx';
import { Button } from '../ui/Button.tsx';
import { Popover } from '../ui/Popover.tsx';
import { SectionHeader } from '../ui/SectionHeader.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { inField } from './askKeys.ts';
import { FramedMessage } from '../transcript/flatMessage.ts';
import { useDetailed } from './DetailedChatContext.ts';
import { LaterMenu } from './LaterButton.tsx';
import { MessageFrameToolbar } from './MessageFrame.tsx';
import { MessageRow } from './MessageRow.tsx';
import { QuestionAsk, type AskHandle } from './QuestionAsk.tsx';
import { JobReviewBar, JobState, laneVars, SmallFace, useJobLine } from './threadParts.tsx';

type Mode = 'feed' | 'focus';

/** Which row is open: yours to choose, else the first that needs your call. */
const openedOf = (picked: string | null | undefined, call: readonly WaitingItem[]): string | null => (picked === undefined ? (call[0]?.key ?? null) : picked);

/**
 * Waiting on you (board 23): what needs your call, then what needs your look, then what you handled today. The first
 * call is open, so a companion with one question is one key away from its answer.
 */
export function WaitingView({ hidden }: { hidden: boolean }) {
  const chat = useDetailed();
  const { waiting } = chat;
  const [mode, setMode] = useState<Mode>('feed');
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set(['handled']));
  const [active, setActive] = useState<string | null>(null);
  const [laterFor, setLaterFor] = useState<{ item: WaitingItem; x: number; y: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const handle = useRef<AskHandle>(null);
  const answers = useCompanionAnswers((s) => s.answers);
  const handledJobs = answers.filter((a) => chat.jobs.has(a.sessionId));

  // Overview, the working line or a notification asked for one item.
  const wanted = useCompanionThread((s) => s.waiting[chat.chat] ?? null);
  useEffect(() => {
    if (hidden || wanted === null) return;
    useCompanionThread.getState().setWaiting(chat.chat, null);
    setPicked(wanted);
    setMode('feed');
    setFolded((now) => new Set([...now].filter((key) => key === 'handled')));
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-waiting-row="${CSS.escape(wanted)}"]`)?.focus());
  }, [hidden, wanted, chat.chat]);

  const all = [...waiting.call, ...waiting.look];
  const shown = [...(folded.has('call') ? [] : waiting.call), ...(folded.has('look') ? [] : waiting.look)];
  const opened = openedOf(picked, waiting.call);
  const focusAt = Math.max(0, all.findIndex((item) => item.key === (active ?? opened)));
  const focused = all[focusAt];
  const go = (item: WaitingItem | undefined) => {
    if (!item) return;
    setActive(item.key);
    if (mode === 'focus') setPicked(item.key);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-waiting-row="${CSS.escape(item.key)}"]`)?.focus());
  };

  const resolve = (item: WaitingItem) => {
    const next = all[all.indexOf(item) + 1] ?? all[all.indexOf(item) - 1];
    dismissLater(item.key, item.title, () => chat.dismiss(item));
    if (opened === item.key) setPicked(undefined);
    go(next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || inField(event.target)) return;
    if (matches(event.nativeEvent, 'sidebar.undo')) {
      if (undoDismissal()) event.preventDefault();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement;
    const key = (mode === 'focus' ? focused?.key : null) ?? target.closest<HTMLElement>('[data-waiting-item]')?.dataset.waitingItem ?? active ?? opened;
    const item = all.find((one) => one.key === key);
    const list = mode === 'focus' ? all : shown;
    const at = item ? list.indexOf(item) : -1;
    const lower = event.key.toLowerCase();
    // The arrows inside a card move between its choices.
    const step = event.key === 'ArrowDown' || lower === 'j' ? 1 : event.key === 'ArrowUp' || lower === 'k' ? -1 : 0;
    if (step && !(event.key.startsWith('Arrow') && target.closest('[role=radiogroup], [data-job-question], [role=tablist]'))) {
      event.preventDefault();
      return go(at === -1 ? list[0] : list[at + step]);
    }
    if (!item) return;
    // A request's own card answers its keys.
    if (target.closest('[data-job-question]')) return;
    const isOpen = mode === 'focus' || opened === item.key;
    if (lower === 'e') resolve(item);
    else if (lower === 'h') {
      const rect = (root.current?.querySelector(`[data-waiting-item="${CSS.escape(item.key)}"]`) ?? target).getBoundingClientRect();
      if (item.kind === 'question' && isOpen && handle.current) handle.current.later();
      else if (chat.putOff) setLaterFor({ item, x: rect.left + 24, y: rect.top + 32 });
      else return;
    } else if (/^[1-9]$/.test(event.key) && isOpen && item.kind === 'question' && handle.current?.pick(Number(event.key))) {
      // Picked.
    } else if (event.key === 'Enter' && isOpen && target.matches('[data-waiting-row], [data-question-ask]')) {
      // ⏎ sends what you picked; with nothing picked it takes you to where it was asked.
      if (!(item.kind === 'question' && handle.current?.send())) chat.goTo(item);
    } else return;
    event.preventDefault();
  };

  const row = (item: WaitingItem) => (
    <WaitingRow
      key={item.key}
      item={item}
      open={mode === 'focus' || opened === item.key}
      tabbable={(active ?? opened ?? all[0]?.key) === item.key || (active === null && opened === null && all[0]?.key === item.key)}
      onFocus={() => setActive(item.key)}
      onToggle={() => mode === 'feed' && setPicked(opened === item.key ? null : item.key)}
      onResolve={() => resolve(item)}
      onLater={chat.putOff ? (at) => setLaterFor({ item, ...at }) : null}
      onJump={() => chat.goTo(item)}
    >
      {(mode === 'focus' || opened === item.key) && <WaitingBody item={item} handle={handle} />}
    </WaitingRow>
  );
  const section = (id: 'call' | 'look', title: string, items: readonly WaitingItem[], tone: 'needs-you' | 'unread') =>
    items.length > 0 && (
      <section className="grid gap-1.5" data-waiting-section={id}>
        <SectionHeader as="h3" tone={tone} count={items.length} className="h-7" toggle={{ expanded: !folded.has(id), onToggle: () => setFolded(toggled(folded, id)), data: { 'data-waiting-fold': id } }}>
          {title}
        </SectionHeader>
        {!folded.has(id) && <ul className="grid min-w-0 gap-1.5">{items.map(row)}</ul>}
      </section>
    );
  const handledCount = chat.handled.length + handledJobs.length;
  return (
    <div ref={root} onKeyDown={onKeyDown} {...chat.links} className={`min-h-0 flex-1 flex-col ${hidden ? 'hidden' : 'flex'}`} data-waiting-view={mode}>
      <div className="flex shrink-0 items-center gap-2 px-6 pt-3 pb-2 @max-[560px]:px-3">
        <SegmentedControl<Mode>
          mode="radio"
          size="sm"
          label="Show"
          value={mode}
          onChange={setMode}
          segments={[
            { value: 'feed', label: 'Feed', tooltip: 'Everything that waits', data: { 'data-waiting-mode': 'feed' } },
            { value: 'focus', label: 'Focus', tooltip: 'One at a time', data: { 'data-waiting-mode': 'focus' } },
          ]}
        />
        {mode === 'focus' && all.length > 0 && (
          <span className="flex items-center gap-0.5" role="group" aria-label="Items">
            <Button variant="quiet" size="sm" iconOnly icon={<ChevronLeft size={14} aria-hidden />} aria-label="Previous" kbd="k" disabled={focusAt === 0} onClick={() => go(all[focusAt - 1])} data-waiting-previous />
            <span className="px-0.5 text-meta text-muted tabular-nums" data-waiting-place={`${focusAt + 1}/${all.length}`}>
              {focusAt + 1} of {all.length}
            </span>
            <Button variant="quiet" size="sm" iconOnly icon={<ChevronRight size={14} aria-hidden />} aria-label="Next" kbd="j" disabled={focusAt === all.length - 1} onClick={() => go(all[focusAt + 1])} data-waiting-next />
          </span>
        )}
        <span className="flex-1" />
        <LaterList onOpen={setPicked} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 @max-[560px]:px-3" data-waiting-list>
        <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] content-start gap-4">
          {!all.length && (
            <p className="py-8 text-center text-ui text-muted" data-waiting-empty>
              Nothing waits on you.
            </p>
          )}
          {mode === 'focus' ? (
            focused && <ul className="grid min-w-0">{row(focused)}</ul>
          ) : (
            <>
              {section('call', 'Needs your call', waiting.call, 'needs-you')}
              {section('look', 'Needs your look', waiting.look, 'unread')}
              {handledCount > 0 && (
                <section className="grid gap-1.5" data-waiting-section="handled">
                  <SectionHeader as="h3" count={handledCount} className="h-7" toggle={{ expanded: !folded.has('handled'), onToggle: () => setFolded(toggled(folded, 'handled')), data: { 'data-waiting-fold': 'handled' } }}>
                    Handled
                  </SectionHeader>
                  {!folded.has('handled') && (
                    <div className="grid min-w-0 gap-1">
                      {chat.handled.map((question) => (
                        <Handled key={question.id} question={question} />
                      ))}
                      {handledJobs.map((answer) => (
                        <AnsweredLine key={answer.requestId} answer={answer} />
                      ))}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>
      {laterFor && chat.putOff && <LaterMenu at={laterFor} onPick={(until) => void chat.putOff!(laterFor.item, until)} onClose={() => setLaterFor(null)} />}
    </div>
  );
}

const toggled = (set: ReadonlySet<string>, key: string): ReadonlySet<string> => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};

/** A question as the message it was asked with holds it, and that message's key. */
function askedOf(asked: ReadonlyMap<string, readonly AskedHere[]>, item: WaitingItem): { key: string; asked: AskedHere } | null {
  for (const [key, list] of asked) {
    const one = list.find((a) => a.open?.id === item.id);
    if (one) return { key, asked: one };
  }
  return null;
}

/** One thing that waits: the round box resolves it, its line opens it here, what it wants is at the end, and beside it the way to the message it came from. */
function WaitingRow({ item, open, tabbable, onFocus, onToggle, onResolve, onLater, onJump, children }: { item: WaitingItem; open: boolean; tabbable: boolean; onFocus(): void; onToggle(): void; onResolve(): void; onLater: ((at: { x: number; y: number }) => void) | null; onJump(): void; children: ReactNode }) {
  const chat = useDetailed();
  const job = item.job ? chat.jobs.get(item.job) : undefined;
  const source = job?.title ?? chat.companion.name;
  const place = chat.placeOf(item);
  return (
    <li className={`min-w-0 rounded-xl border border-border bg-card ${open ? '' : 'has-[[data-waiting-row]:hover]:bg-border/45'}`} data-waiting-item={item.key} data-waiting-kind={item.kind} data-waiting-open={open || undefined}>
      <div className="flex min-w-0 items-center gap-2 pr-2 pl-3">
        <button type="button" role="checkbox" aria-checked={false} aria-label={`Resolve without answering: ${item.title}`} data-tooltip="Resolve without answering (E)" onClick={onResolve} tabIndex={-1} className="size-4 shrink-0 rounded-full border border-faint bg-bg hover:border-accent-ink hover:bg-accent/20" data-waiting-resolve={item.key} />
        <button type="button" onClick={onToggle} onFocus={onFocus} tabIndex={tabbable ? 0 : -1} aria-expanded={open} className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg text-left text-ui" data-waiting-row={item.key}>
          <span className="flex max-w-[40%] shrink-0 items-center gap-1.5 text-muted" style={job ? laneVars(job.lane) : undefined} data-lane={job?.lane}>
            {job ? <span aria-hidden className="lane-fill h-4 w-[3px] shrink-0 rounded-full" /> : <SmallFace />}
            <span className="truncate">{source}</span>
          </span>
          {item.title !== source && (
            <>
              <span aria-hidden className="text-faint">
                ·
              </span>
              <span className="min-w-0 flex-1 truncate font-semibold text-text">{item.title}</span>
            </>
          )}
          <span className={`ml-auto flex shrink-0 items-center gap-1 text-meta ${item.kind === 'look' ? 'text-unread' : item.kind === 'suggestion' ? 'text-muted' : 'font-semibold text-warn'}`}>
            {item.until != null && <Clock size={11} aria-hidden data-waiting-back />}
            {item.want}
            <ChevronRight size={13} aria-hidden className={`text-faint transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} />
          </span>
        </button>
        {place && (
          <Button variant="quiet" size="sm" icon={<MessagesSquare size={13} aria-hidden />} onClick={onJump} kbd={open ? '↵' : undefined} aria-label={`Go to ${place}: ${item.title}`} data-tooltip={place === 'thread' ? 'Its message in Messages, with its thread open' : 'Its message in Messages'} className="shrink-0" data-waiting-jump={item.key}>
            <span className="@max-[560px]:hidden">Go to {place}</span>
          </Button>
        )}
      </div>
      {open && (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 px-3 pb-3 @min-[560px]:pl-9" data-waiting-body={item.key}>
          {children}
          <div className="flex items-center gap-1.5 text-meta text-faint">
            {onLater && item.kind !== 'question' && (
              <Button
                variant="quiet"
                size="sm"
                kbd="h"
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  onLater({ x: rect.left, y: rect.bottom + 4 });
                }}
                data-waiting-later={item.key}
              >
                Later
              </Button>
            )}
            <span className="ml-auto tabular-nums">{shortAge(item.at, chat.now)}</span>
          </div>
        </div>
      )}
    </li>
  );
}

/** What an open row shows: the message it came from and its answers, as they are where it was asked. */
function WaitingBody({ item, handle }: { item: WaitingItem; handle: React.RefObject<AskHandle | null> }) {
  const chat = useDetailed();
  const job = item.job ? chat.jobs.get(item.job) : undefined;
  if (item.kind === 'question') {
    const found = askedOf(chat.model.asked, item);
    const row = found && chat.model.rowOf.has(found.key) ? chat.rowAt(found.key) : null;
    return (
      <>
        {row?.kind === 'text' && (
          // Its card comes right under it, as in the chat: what you do with it is over its corner there too.
          <div className="group/detailed relative" data-waiting-message>
            <MessageFrameToolbar item={row} text={row.text} place="thread" />
            <MessageRow item={row}>
              <FramedMessage.Provider value={row.key}>{chat.message(row)}</FramedMessage.Provider>
            </MessageRow>
          </div>
        )}
        {found && <QuestionAsk asked={found.asked} handle={handle} />}
      </>
    );
  }
  if (item.kind === 'request' && item.job) return <RequestBody item={item} job={item.job} />;
  if (item.kind === 'suggestion') {
    const suggestion = chat.suggestions.find((s) => s.id === item.id);
    return suggestion ? <Suggestion companion={chat.companion} suggestion={suggestion} /> : null;
  }
  if (item.kind === 'look' && job) return <LookBody job={job.id} />;
  if (item.kind === 'own' && chat.ownRequest) return chat.ownRequest(item.id);
  const row = chat.rowAt(item.kind === 'card' ? `companion-card:${item.id}` : item.id);
  return row ? <div data-waiting-message>{chat.message(row)}</div> : null;
}

/** A session's question or permission, with the answers its own card has. */
function RequestBody({ item, job }: { item: WaitingItem; job: string }) {
  const chat = useDetailed();
  const known = chat.jobs.get(job);
  const ask = useJobAsk(job, known?.status === 'needs-you');
  const line = useJobLine(known, chat);
  return ask ? (
    <JobQuestionCard chatSessionId={chat.chat} job={job} ask={ask} onOpenSession={() => chat.openSession(job)} />
  ) : (
    <>
      <p className="text-ui [overflow-wrap:anywhere] text-muted">{line || item.title}</p>
      <Button size="sm" className="w-fit" onClick={() => chat.openSession(job)} data-job-open-session>
        Open session
      </Button>
    </>
  );
}

/** A session that is done with its turn: what it says it did, and its next step. */
function LookBody({ job }: { job: string }) {
  const chat = useDetailed();
  const known = chat.jobs.get(job)!;
  const line = useJobLine(known, chat);
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <JobState job={known} />
        <p className="min-w-0 flex-1 text-ui [overflow-wrap:anywhere]">{line}</p>
      </div>
      <JobReviewBar job={known} actions={chat.review} onOpenSession={() => chat.openSession(job)} />
    </>
  );
}

function Handled({ question }: { question: HandledQuestion }) {
  const chat = useDetailed();
  const asked = [...chat.model.asked.values()].flat().find((one) => one.editable === question.id);
  return (
    <div className="min-w-0 rounded-lg px-3 py-1" data-waiting-handled={question.id}>
      <p className="truncate text-ui font-medium">{question.question}</p>
      {asked ? <QuestionAsk asked={asked} /> : <p className="text-ui text-muted">{question.answer === null ? 'Dismissed' : `You chose ${question.answer}`}</p>}
    </div>
  );
}

/** Later: what you put off, with when it comes back. */
function LaterList({ onOpen }: { onOpen(key: string): void }) {
  const chat = useDetailed();
  const { later } = chat.waiting;
  const count = laterCount(chat.waiting);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [retime, setRetime] = useState<{ item: WaitingItem; x: number; y: number } | null>(null);
  const putOff = chat.putOff;
  const rect = open ? button.current?.getBoundingClientRect() : undefined;
  const again = (item: WaitingItem) => (putOff ? putOff(item, undefined) : chat.question(item.id, 'open'));
  const group = (title: string, items: readonly WaitingItem[]) =>
    items.length > 0 && (
      <section className="grid gap-0.5 px-1 pb-1" data-later-group={title.toLowerCase()}>
        <h4 className="px-2 pt-1 text-meta font-semibold text-faint uppercase">{title}</h4>
        {items.map((item) => (
          <div key={item.key} className="flex min-w-0 items-center gap-1 rounded-md pl-2 hover:bg-border/45" data-later-item={item.key}>
            <button type="button" className="min-w-0 flex-1 py-1 text-left text-ui" onClick={() => (setOpen(false), onOpen(item.key), void again(item))} data-later-open={item.key}>
              <span className="block truncate font-medium">{item.title}</span>
              {item.until != null && <span className="block text-meta text-muted tabular-nums">{laterTime(item.until, chat.now)}</span>}
            </button>
            {putOff && (
              <Button
                variant="quiet"
                size="sm"
                iconOnly
                icon={<Clock size={13} aria-hidden />}
                aria-label={`Another time for ${item.title}`}
                onClick={(event) => {
                  const at = event.currentTarget.getBoundingClientRect();
                  setOpen(false);
                  setRetime({ item, x: at.left, y: at.bottom + 4 });
                }}
                data-later-retime={item.key}
              />
            )}
            <Button variant="quiet" size="sm" onClick={() => void again(item)} data-tooltip="It waits on you again" data-later-remove={item.key}>
              Remove
            </Button>
          </div>
        ))}
      </section>
    );
  return (
    <>
      <Button ref={button} variant="quiet" size="sm" icon={<Clock size={13} aria-hidden />} disabled={!count} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} data-waiting-later-list={count}>
        Later {count > 0 && <span className="tabular-nums">{count}</span>}
      </Button>
      {rect && count > 0 && (
        <Popover x={rect.right - 340} y={rect.bottom + 4} width={340} anchor={button} onClose={() => setOpen(false)} role="dialog" aria-label="Later" data-later-list>
          {group('Overdue', later.overdue)}
          {group('Upcoming', later.upcoming)}
          {group('Set aside', later.aside)}
        </Popover>
      )}
      {retime && putOff && <LaterMenu at={retime} onPick={(until) => void putOff(retime.item, until)} onClose={() => setRetime(null)} />}
    </>
  );
}
