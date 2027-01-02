import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { ArrowLeft, ArrowUpRight, Bell, BellOff, X } from 'lucide-react';
import { repliesLabel, type ChatThread } from '@seshboard/protocol/client';
import { matches } from '../../lib/shortcuts.ts';
import { escapeTarget } from '../../state/companionNavigation.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { COMPANION_COMPOSER_FOOT } from '../companions/companionChatLayout.ts';
import { JobAnsweredLines } from '../companions/JobQuestionCard.tsx';
import { CHAT_COLUMN, COMPANION_SCROLL } from '../transcript/chatColumn.ts';
import type { RenderItem } from '../transcript/displayItems.ts';
import { OVERLAY_SELECTOR } from '../session/permissionKeys.ts';
import { PANEL_EDGE, PanelResizeEdge, PanelSize } from '../transcript/PanelSize.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { Select } from '../ui/Select.tsx';
import { useThreadAsks } from './asks.tsx';
import { useDetailed } from './DetailedChatContext.ts';
import { firstLineOf, latestAbout, newFrom, threadEntries, type DetailedModel } from './detailedModel.ts';
import { MessageFrame, type FrameText } from './MessageFrame.tsx';
import { TEXT_COLUMN } from './MessageRow.tsx';
import { JobPrChip, JobReviewBar, JobState, laneVars, StartedLine, StartedList, ThreadDivider } from './threadParts.tsx';

/** Who a thread's box writes to: the companion, or one of the thread's sessions. */
export const TO_COMPANION = 'companion';

/** The thread a message has, or the empty one it would start. */
export const threadOn = (model: Pick<DetailedModel, 'asks'>, root: string): ChatThread => model.asks.threads.get(root) ?? { root, yours: false, jobs: [], items: [], replies: [], elsewhere: [] };

/** To: the companion, or a session of this thread. Side by side while they fit, else as a list. */
export function ThreadTo({ jobs, value, onChange }: { jobs: readonly string[]; value: string; onChange(to: string): void }) {
  const chat = useDetailed();
  const known = jobs.flatMap((id) => (chat.jobs.has(id) ? [chat.jobs.get(id)!] : []));
  if (!known.length) return null;
  const options = [{ value: TO_COMPANION, label: chat.companion.name }, ...known.map((job) => ({ value: job.id, label: job.title }))];
  const short = known.length <= 2 && options.reduce((sum, one) => sum + one.label.length, 0) <= 44;
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-meta text-muted" data-thread-to={value === TO_COMPANION ? TO_COMPANION : value}>
      <span aria-hidden>To:</span>
      {short ? (
        <SegmentedControl mode="radio" size="sm" label="To" value={value} onChange={onChange} className="min-w-0" segments={options.map((one) => ({ ...one, data: { 'data-thread-to-option': one.value } }))} />
      ) : (
        <Select label="To" value={value} onChange={onChange} options={options} className="field h-6 max-w-56 min-w-0 px-2 text-meta" dataAttrs={{ 'data-thread-to-select': true }} />
      )}
    </div>
  );
}

/** Also send to chat: your reply shows in Messages too, with a link back to the thread. */
export function AlsoToChat({ checked, onChange }: { checked: boolean; onChange(checked: boolean): void }) {
  return (
    <Checkbox checked={checked} onChange={onChange} className="shrink-0 text-meta text-muted" dataAttrs={{ 'data-also-to-chat': true }}>
      Also send to chat
    </Checkbox>
  );
}

/**
 * A thread, on the right of Messages or in its place: the message it hangs off with the sessions it started, what was
 * said since, and its own box. A session's conversation opens inside it, under a way back.
 */
export function ThreadPane({ root, beside, width, full, onFull, onClose, roots, onStep, session, onSession, sessionView, said, flash, scrollRef, streaming, asks, upNext, to, composer }: {
  root: string;
  beside: boolean;
  width: number;
  full: boolean;
  /** Null while it is over Messages anyway. */
  onFull: ((full: boolean) => void) | null;
  onClose(): void;
  /** The chat's threads, oldest first: K and J step through them from here too. */
  roots: readonly string[];
  onStep(root: string): void;
  /** The session whose own conversation shows here, or null. */
  session: string | null;
  onSession(job: string | null): void;
  sessionView(job: string): ReactNode;
  /** What a message says, for its toolbar. */
  said(row: RenderItem): FrameText | undefined;
  flash: string | null;
  scrollRef: RefObject<HTMLDivElement | null>;
  /** What it writes now, when this thread is where it goes. */
  streaming?: ReactNode;
  /** What the thread's sessions ask you. */
  asks?: ReactNode;
  upNext?: ReactNode;
  to: ReactNode;
  composer: ReactNode;
}) {
  const chat = useDetailed();
  const { model } = chat;
  const thread = threadOn(model, root);
  const ownAsks = useThreadAsks(root);
  const rootRow = model.rootRow(root);
  // Unfolded here, so each session's state shows without reading.
  const [started, setStarted] = useState(true);
  const entries = useMemo(() => threadEntries(model, thread), [model, thread]);
  // The divider stays where you left off for as long as the thread is open.
  const [fresh] = useState(() => newFrom(model, thread, chat.seenAt(root)));
  // The next step of each session, under the last message about it.
  const steps = useMemo(() => {
    const at = new Map<string, string[]>();
    for (const job of thread.jobs) {
      const known = chat.jobs.get(job);
      if (!known || known.state === 'running' || known.state === 'done' || known.state === 'needs-you') continue;
      const key = latestAbout(model, root, job);
      at.set(key, [...(at.get(key) ?? []), job]);
    }
    return at;
  }, [model, thread, chat.jobs, root]);
  const stepsOn = (key: string) =>
    steps.get(key)?.map((job) => (
      <JobReviewBar key={job} job={chat.jobs.get(job)!} actions={chat.review} onOpenSession={() => chat.openSession(job)} className={`mt-1.5 ${TEXT_COLUMN}`} />
    ));

  // What sits above and below the messages doesn't scroll: it leaves the room their scrollbar takes, so all of it is one column.
  const [gutter, setGutter] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || session) return;
    setGutter(el.offsetWidth - el.clientWidth);
    const divider = el.querySelector('[data-thread-new-divider]');
    if (divider) divider.scrollIntoView({ block: 'start' });
    else el.scrollTop = el.scrollHeight;
    stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    // Only scrolling up lets go of the end: a message that grows while the last scroll is still told about would too.
    let last = el.scrollTop;
    const note = () => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) stuck.current = true;
      else if (el.scrollTop < last - 1) stuck.current = false;
      last = el.scrollTop;
    };
    const observer = new ResizeObserver(() => stuck.current && (el.scrollTop = el.scrollHeight));
    observer.observe(content.current!);
    observer.observe(el);
    el.addEventListener('scroll', note);
    return () => (observer.disconnect(), el.removeEventListener('scroll', note));
  }, [scrollRef, session]);
  useEffect(() => {
    if (!flash || session) return;
    const frame = requestAnimationFrame(() => scrollRef.current?.querySelector(`[data-thread-item="${CSS.escape(flash)}"]`)?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [flash, session, scrollRef]);

  const sizing = usePreferences((s) => s.prefs.companionThreadSizing);
  const update = usePreferences((s) => s.update);
  const followed = chat.follows(root);
  const count = model.replies.get(root) ?? 0;
  const known = session ? chat.jobs.get(session) : undefined;
  return (
    <aside
      aria-label="Thread"
      className={`relative flex min-w-0 flex-col bg-bg ${beside && !full ? `shrink-0 ${PANEL_EDGE}` : 'flex-1'}`}
      style={{ '--thread-gutter': `${gutter}px`, ...(beside && !full ? { width } : {}) } as CSSProperties}
      onKeyDown={(event) => threadStepKey(event, roots, root, onStep)}
      {...chat.links}
      data-companion-thread={root}
      data-companion-thread-mode={full ? 'full' : beside ? 'beside' : 'replace'}
    >
      {beside && !full && <PanelResizeEdge width={width} onWidth={(next) => update({ companionThreadWidth: next, companionThreadSizing: 'side' })} label="Resize the thread" />}
      <header className="@container/toolbar flex h-10 shrink-0 items-center gap-1 pr-2 pl-3" data-companion-thread-header>
        {!beside && <Button variant="quiet" size="sm" iconOnly icon={<ArrowLeft size={14} aria-hidden />} aria-label="Back to Messages" onClick={onClose} data-companion-thread-back />}
        <h2 className="min-w-0 flex-1 truncate px-1 text-body font-semibold">Thread</h2>
        {chat.setFollow && (
          <Button
            variant="quiet"
            size="sm"
            icon={followed ? <Bell size={13} aria-hidden /> : <BellOff size={13} aria-hidden />}
            aria-pressed={followed}
            onClick={() => chat.setFollow!(root, !followed)}
            data-tooltip={followed ? 'New replies show as new and can notify you. Click to stop' : 'New replies here don’t show as new. Click to follow it'}
            data-thread-following={followed}
          >
            {followed ? 'Following ✓' : 'Follow'}
          </Button>
        )}
        {onFull && <PanelSize full={full} onChange={onFull} own={{ sizing, onSizing: (next) => update({ companionThreadSizing: next }) }} />}
        <Button variant="quiet" size="sm" iconOnly icon={<X size={14} />} aria-label="Close the thread" kbd="escape" onClick={onClose} data-companion-thread-close />
      </header>
      {session ? (
        <>
          <div className="relative flex shrink-0 flex-wrap items-center gap-2 border-y border-border py-1.5 pr-2 pl-2" style={known ? laneVars(known.lane) : undefined} data-lane={known?.lane} data-thread-session={session}>
            <Button variant="quiet" size="sm" iconOnly icon={<ArrowLeft size={14} aria-hidden />} aria-label="Back to the thread" onClick={() => onSession(null)} data-thread-session-back />
            {known && <span aria-hidden className="lane-fill h-5 w-[3px] shrink-0 rounded-full" />}
            <h3 className="min-w-0 flex-[1_1_8rem] truncate text-ui font-semibold">{known?.title ?? 'Session'}</h3>
            {known?.pr && <JobPrChip pr={known.pr} />}
            {known && <JobState job={known} />}
            <Button variant="quiet" size="sm" icon={<ArrowUpRight size={13} aria-hidden />} onClick={() => chat.openSession(session)} data-tooltip="Open the whole session here" data-companion-thread-open>
              Open session
            </Button>
          </div>
          <div className={`${CHAT_COLUMN} flex min-h-0 flex-1 flex-col`}>{sessionView(session)}</div>
        </>
      ) : (
        <div ref={scrollRef} className={`min-h-0 flex-1 overflow-y-auto pb-3 ${COMPANION_SCROLL}`} tabIndex={-1} data-thread-history>
          <div ref={content} className={CHAT_COLUMN} data-thread-column>
            <div className={`pt-3 ${flash === root || flash === rootRow?.key ? 'reply-flash' : ''}`} data-thread-item={root} data-thread-root>
              {rootRow ? (
                <MessageFrame item={rootRow} place="root" said={said(rootRow)}>
                  {chat.message(rootRow)}
                </MessageFrame>
              ) : (
                <p className="text-ui text-muted">The message it started from is not in this conversation.</p>
              )}
              {thread.jobs.length > 0 && (
                <section className={`mt-1 ${TEXT_COLUMN}`} aria-label="Started">
                  <StartedLine count={thread.jobs.length} open={started} onToggle={() => setStarted((open) => !open)} />
                  {started && <StartedList jobs={thread.jobs} stands onOpen={(job, event) => (event.altKey ? chat.openSession(job) : onSession(job))} tooltip="Its conversation, here (⌥-click to open the session)" />}
                </section>
              )}
              {stepsOn(root)}
            </div>
            <div className="mt-3 flex items-center gap-2 text-meta text-muted" data-thread-count={count}>
              {count > 0 ? repliesLabel(count) : 'No replies yet'}
              <span className="h-px flex-1 bg-border" aria-hidden />
            </div>
            {entries.map((entry) =>
              entry.kind === 'link' ? (
                <p key={entry.key} className={`pt-3 text-meta text-muted ${TEXT_COLUMN}`} data-thread-elsewhere={entry.link.root ?? 'chat'}>
                  Also in{' '}
                  <button type="button" className="text-link hover:underline" onClick={() => chat.jump(entry.link.key)}>
                    {entry.link.root === null ? 'the chat' : firstLineOf(model.rootRow(entry.link.root)) || 'another thread'}
                  </button>
                </p>
              ) : (
                <div key={entry.key} className={`pt-3 ${flash === entry.key ? 'reply-flash' : ''}`} data-thread-item={entry.key}>
                  {fresh?.key === entry.key && <ThreadDivider count={fresh.count} />}
                  <MessageFrame item={entry.row} place="thread" said={said(entry.row)}>
                    {chat.message(entry.row)}
                  </MessageFrame>
                  {stepsOn(entry.key)}
                </div>
              ),
            )}
            {streaming}
            {thread.jobs.map((job) => (
              <JobAnsweredLines key={job} job={job} pending={null} />
            ))}
          </div>
        </div>
      )}
      {(asks || ownAsks.length > 0) && (
        // Always in sight: a long plan scrolls in its own box.
        <div className={`-mb-1 max-h-[55%] shrink-0 overflow-y-auto pt-2 pb-1 ${COMPANION_SCROLL}`} data-companion-thread-question>
          <div className={`grid gap-2 ${CHAT_COLUMN}`}>
            {ownAsks}
            {asks}
          </div>
        </div>
      )}
      <div className="shrink-0 pr-[var(--thread-gutter)]">
        {upNext && <div className={`${CHAT_COLUMN} pt-1`}>{upNext}</div>}
        <div className={`${CHAT_COLUMN} grid grid-cols-[minmax(0,1fr)] gap-1.5 pt-1 ${COMPANION_COMPOSER_FOOT}`} data-companion-thread-composer>
          {to}
          {composer}
        </div>
      </div>
    </aside>
  );
}

/** Esc closes the open thread, unless something over it takes the key, or a box you wrote in. */
export function useThreadEscape(on: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!on) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector(`${OVERLAY_SELECTOR}, [data-popover], [data-find-bar]`)) return;
      const { target, composerEmpty } = escapeTarget();
      if (target === 'field' || !composerEmpty) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on, onClose]);
}

/** K and J (outside a text field): the previous or next thread of the chat. ⌥↑ and ⌥↓ too, while its box is empty. */
export function threadStepKey(event: KeyboardEvent<HTMLElement>, roots: readonly string[], open: string | null, go: (root: string) => void): void {
  if (event.defaultPrevented || !roots.length) return;
  const previous = matches(event.nativeEvent, 'companion.thread-previous');
  if (!previous && !matches(event.nativeEvent, 'companion.thread-next')) return;
  const field = (event.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]');
  if (field && (!event.altKey || !(field instanceof HTMLTextAreaElement) || field.value !== '')) return;
  event.preventDefault();
  const at = open === null ? roots.length : roots.indexOf(open);
  const next = roots[at + (previous ? -1 : 1)];
  if (next !== undefined) go(next);
}
