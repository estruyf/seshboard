import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronLeft } from 'lucide-react';
import { cantMessage, type CompanionJob } from '../lib/companionWork.ts';
import { threadReply } from '../lib/detailedChat.ts';
import { useOverlayHistory } from './overlayHistory.ts';
import { PhoneQuestion } from './PhoneQuestion.tsx';
import { PhoneRowView, ThreadRows, useShowFlash } from './PhoneRows.tsx';
import { PromptCard, RequestState, SessionNames, StartedLine, StartedList } from './PhoneSessions.tsx';
import { ToastHost } from './Toasts.tsx';
import { useReading, type RowParts } from './TranscriptRow.tsx';
import { Button, RoundButton } from './ui.tsx';
import { useDetailedChat } from './usePhoneDetailed.ts';

/** What a thread's message box writes to, and what goes with it. */
export interface ThreadTarget {
  /** One of the thread's sessions; null: the companion. */
  session: CompanionJob | null;
  /** What the companion gets for your words: a reply in the thread. */
  prompt(text: string): string;
  /** After it was sent. */
  sent(): void;
}

/**
 * A thread over the whole chat (boards 22 and 24): the message it hangs off, what it started, its replies, and its own
 * box. The back gesture, Escape and ← go back to the chat.
 */
export function PhoneThread({ root, parts, tail, foot, box, onRefresh, computer }: {
  root: string;
  parts: RowParts;
 
  /** What the companion writes now, when that is in this thread. */
  tail: ReactNode;
  /** Over the box: what the companion itself asks, and what waits for this thread to be sent. */
  foot: ReactNode;
  box(target: ThreadTarget): ReactNode;
  onRefresh(): void;
  computer: string | undefined;
}) {
  const chat = useDetailedChat();
  const thread = chat.chat.asks.threads.get(root) ?? null;
  const row = chat.chat.rootRow(root);
  const jobs = (thread?.jobs ?? []).flatMap((id) => chat.jobs.get(id) ?? []);
  const [to, setTo] = useState<string | null>(null);
  const [also, setAlso] = useState(false);
  const [started, setStarted] = useState(true);
  const session = jobs.find((job) => job.id === to) ?? null;
  const count = chat.chat.replies.get(root) ?? 0;
  const reading = useReading(parts);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const top = useRef<HTMLDivElement>(null);
  useOverlayHistory(chat.closeThread);
  useShowFlash(scroller, chat.flash, true);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!top.current?.contains(before)) top.current?.focus({ preventScroll: true });
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  // It opens where the new part begins (known a moment after it opens), else at its end, and then follows the end as the
  // chat does.
  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || chat.flash) return;
    const fresh = el.querySelector('[data-remote-new-divider]');
    if (!placed.current && fresh) {
      placed.current = true;
      fresh.scrollIntoView({ block: 'start' });
      // Only right at the end: following it from a little above would push the line out of view.
      atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    } else if (atEnd.current) el.scrollTop = el.scrollHeight;
  });
  useEffect(() => {
    const el = scroller.current;
    if (!el || !content.current) return;
    const observer = new ResizeObserver(() => atEnd.current && (el.scrollTop = el.scrollHeight));
    observer.observe(el);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  // Read once its end was on screen for a moment.
  const [end, setEnd] = useState(true);
  const news = chat.chat.lastAt.get(root) ?? 0;
  const readEnd = useRef(chat.readEnd);
  readEnd.current = chat.readEnd;
  useEffect(() => {
    if (!end) return;
    const timer = setTimeout(() => readEnd.current(), 800);
    return () => clearTimeout(timer);
  }, [end, news]);

  const follows = chat.follows(root);
  const asks = jobs.flatMap((job) => chat.prompts.filter((p) => p.sessionId === job.id).map((prompt) => ({ job, prompt })));
  const only = jobs.length === 1 ? { sessionId: jobs[0]!.id, title: jobs[0]!.title } : null;
  // Unfolded here, so each session's state shows without reading.
  const list = thread && thread.jobs.length > 0 && (
    <div className="flex min-w-0 flex-col">
      <StartedLine count={thread.jobs.length} open={started} onToggle={() => setStarted(!started)} />
      {started && <StartedList jobs={thread.jobs} stands />}
    </div>
  );
  // One that can't take a message now isn't there to pick, and the line under the names says why.
  const blocked = jobs.flatMap((job) => {
    const why = cantMessage(job, chat.features);
    return why ? [{ job, why }] : [];
  });
  const target = (value: string | null, label: string) => {
    const off = blocked.some(({ job }) => job.id === value);
    return (
      <button key={value ?? ''} type="button" role="radio" aria-checked={to === value} disabled={off && to !== value} aria-describedby={off ? 'thread-to-blocked' : undefined} onClick={() => setTo(value)} className={`min-h-9 max-w-48 shrink-0 truncate rounded-lg px-3 text-ui pointer-fine:min-h-7 disabled:text-faint ${to === value ? 'bg-selected font-semibold text-text' : 'text-muted enabled:active:bg-selected'}`} data-remote-thread-target={value ?? 'companion'}>
        {label}
      </button>
    );
  };
  return (
    <div ref={top} role="dialog" aria-label="Thread" tabIndex={-1} className="absolute inset-0 z-20 flex flex-col bg-bg outline-none" data-remote-thread={root}>
      <header className="safe-top flex items-center gap-2 border-b border-border px-2 pb-2">
        <RoundButton onClick={chat.closeThread} aria-label="Back to the chat" data-remote-thread-back>
          <ChevronLeft aria-hidden />
        </RoundButton>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-title font-semibold">Thread</h1>
          <p className="truncate text-meta text-muted">{chat.companion.name}</p>
        </div>
        {chat.setFollow && thread && (
          <Button size="md" variant={follows ? 'quiet' : 'secondary'} className="px-3!" disabled={!chat.client} aria-pressed={follows} title={follows ? 'New replies count and notify you' : 'New replies don’t count'} onClick={() => chat.setFollow!(root, !follows)} data-remote-thread-follow={follows ? 'on' : 'off'}>
            {follows ? 'Following' : 'Follow'}
            {follows && <Check className="size-4" aria-hidden />}
          </Button>
        )}
      </header>
      <div
        ref={scroller}
        onScroll={(event) => {
          const el = event.currentTarget;
          const left = el.scrollHeight - el.scrollTop - el.clientHeight;
          atEnd.current = left < 8;
          setEnd(left < 80);
        }}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain py-3"
      >
        <SessionNames>
          {/* A message you swipe goes past the edge here, and doesn't make the list scroll sideways. */}
          <div className="overflow-x-clip px-4 sm:px-6">
            <div ref={content} className="mx-auto flex w-full max-w-3xl flex-col gap-4">
              {row ? (
                <PhoneRowView row={row} parts={parts} onRead={reading.read} state={<RequestState thread={thread} />}>
                  {chat.chat.asked.get(row.key)?.map((one) => <PhoneQuestion key={one.id} asked={one} />)}
                  {list}
                </PhoneRowView>
              ) : (
                <>
                  <p className="text-ui text-muted">The message it started from is not in this conversation.</p>
                  {list}
                </>
              )}
              <p className="flex items-center gap-2 text-meta text-faint" data-remote-thread-count={count}>
                {count === 0 ? 'No replies yet' : count === 1 ? '1 reply' : `${count} replies`}
                <span aria-hidden className="h-px flex-1 bg-border" />
              </p>
              <ThreadRows root={root} parts={parts} onRead={reading.read} />
              {tail}
              {asks.map(({ job, prompt }) => <PromptCard key={prompt.requestId} prompt={prompt} title={job.title} job={job} onGone={onRefresh} computer={computer} />)}
            </div>
          </div>
        </SessionNames>
      </div>
      <ToastHost level="thread" />
      {foot}
      <div className="mx-auto w-full max-w-3xl px-3 pt-2 sm:px-0">
        {jobs.length > 0 && (
          <div role="radiogroup" aria-label="To" className="scroll-row flex items-center gap-1" data-remote-thread-to={to ?? 'companion'}>
            <span aria-hidden className="shrink-0 pl-1 text-ui text-muted">To:</span>
            {target(null, chat.companion.name)}
            {jobs.map((job) => target(job.id, job.title))}
          </div>
        )}
        {blocked.length > 0 && (
          <div id="thread-to-blocked" className="flex flex-col px-1 pb-1 text-meta text-muted" data-remote-thread-blocked>
            {blocked.map(({ job, why }) => (
              <p key={job.id} className="flex min-w-0 gap-1">
                <span className="max-w-2/5 shrink-0 truncate font-semibold">{job.title}</span>
                <span className="min-w-0">{why}</span>
              </p>
            ))}
          </div>
        )}
        {session === null && (
          <button type="button" role="checkbox" aria-checked={also} onClick={() => setAlso(!also)} className="flex min-h-9 items-center gap-2 rounded-lg px-1 text-ui text-muted active:bg-selected pointer-fine:min-h-7" data-remote-thread-also={also ? 'on' : 'off'}>
            <span aria-hidden className={`flex size-4.5 items-center justify-center rounded border ${also ? 'border-accent bg-accent text-on-accent' : 'border-edge bg-card'}`}>{also && <Check className="size-3.5" strokeWidth={3} />}</span>
            Also send to chat
          </button>
        )}
      </div>
      {box({ session, prompt: (text) => threadReply(chat.chat, root, only, text, also), sent: () => setAlso(false) })}
      {reading.sheet}
    </div>
  );
}
