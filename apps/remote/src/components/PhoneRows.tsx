import { Fragment, useEffect, type ReactNode, type RefObject } from 'react';
import { CornerDownRight } from 'lucide-react';
import { reportsOn, rowSide, threadEntries, threadUnder, type PhoneRow } from '../lib/detailedChat.ts';
import { PhoneCompanionCard } from './CompanionCards.tsx';
import { PhoneRelayRow } from './CompanionReplyParts.tsx';
import { PhoneQuestion } from './PhoneQuestion.tsx';
import { awaitsYou, JobReview, NewDivider, SessionNames, ThreadFoot } from './PhoneSessions.tsx';
import { AskRow, TranscriptRow, type RowParts } from './TranscriptRow.tsx';
import { useDetailedChat } from './usePhoneDetailed.ts';

/** One row of a companion's chat, without what hangs under it: in Messages, in a thread, and in Waiting. */
export function PhoneRowView({ row, parts, compact, onRead, reply = false }: { row: PhoneRow; parts: RowParts; compact: boolean; onRead(key: string): void; /** Reply and a swipe open its thread. */ reply?: boolean }) {
  const chat = useDetailedChat();
  const flash = chat.flash === row.key;
  if (row.kind === 'item') return <TranscriptRow item={row.item} parts={parts} flash={flash} compact={compact} onRead={onRead} companion={chat.companion} onReply={reply && rowSide(row) && parts.live !== row.key ? () => chat.openThread(threadUnder(chat.chat, row)?.root ?? chat.chat.asks.threadOf.get(row.key) ?? row.key, true) : null} onJump={chat.jump} />;
  if (row.kind === 'ask') return <AskRow ask={row.ask} companions={parts.companions} onOpenSession={parts.onOpenSession} />;
  return (
    <div className={`rounded-xl ${flash ? 'reply-flash' : ''}`} data-remote-item={row.key}>
      {row.kind === 'relay' ? <PhoneRelayRow relay={row.relay} companion={chat.companion} onJump={chat.jump} onOpen={chat.openSession} /> : chat.client && <PhoneCompanionCard client={chat.client} companionId={chat.companion.id} card={row.card} onOpenSession={chat.openSession} />}
    </div>
  );
}

/** Messages: the chat, with each thread's line under the message it hangs off. */
export function MessageRows({ parts, compact, onRead }: { parts: RowParts; compact: boolean; onRead(key: string): void }) {
  const chat = useDetailedChat();
  const { main, asks, asked } = chat.chat;
  return (
    <SessionNames>
      {main.map((row) => {
        const thread = threadUnder(chat.chat, row);
        const from = asks.inChat.has(row.key) ? asks.threadOf.get(row.key) : undefined;
        return (
          <Fragment key={row.key}>
            {chat.divider?.key === row.key && <NewDivider count={chat.divider.count} />}
            <PhoneRowView row={row} parts={parts} compact={compact} onRead={onRead} reply />
            {from !== undefined && (
              <button type="button" onClick={() => chat.openThread(from)} className="-mt-3 flex min-h-9 items-center gap-1.5 self-end rounded-lg px-1.5 text-meta text-muted active:bg-selected" data-remote-in-thread={from}>
                <CornerDownRight className="size-3.5" aria-hidden />
                Also in a thread
              </button>
            )}
            {asked.get(row.key)?.map((one) => <PhoneQuestion key={one.id} asked={one} />)}
            {thread && <ThreadFoot thread={thread} />}
          </Fragment>
        );
      })}
      {/* A question no message here holds. */}
      {asked.get('')?.map((one) => <PhoneQuestion key={one.id} asked={one} />)}
    </SessionNames>
  );
}

/** A thread's rows after its root, with where else its sessions come up, and what is next on the last message about each. */
export function ThreadRows({ root, parts, compact, onRead }: { root: string; parts: RowParts; compact: boolean; onRead(key: string): void }) {
  const chat = useDetailedChat();
  const thread = chat.chat.asks.threads.get(root);
  if (!thread) return null;
  const entries = threadEntries(chat.chat, thread);
  const reviews = new Map<string, ReactNode[]>();
  for (const id of thread.jobs) {
    const job = chat.jobs.get(id);
    if (!job || !awaitsYou(job)) continue;
    const last = entries.findLast((entry) => entry.kind === 'row' && (reportsOn(entry.row) === id || chat.chat.asks.names.get(entry.row.key)?.includes(id)));
    const key = last?.key ?? '';
    reviews.set(key, [...(reviews.get(key) ?? []), <JobReview key={id} job={job} />]);
  }
  return (
    <>
      {reviews.get('')}
      {entries.map((entry) =>
        entry.kind === 'link' ? (
          <button key={entry.key} type="button" onClick={() => chat.jump(entry.link.key)} className="-my-2 flex min-h-10 min-w-0 items-center gap-1.5 rounded-lg text-left text-ui text-muted active:bg-selected" data-remote-thread-link={entry.link.key}>
            <CornerDownRight className="size-3.5 shrink-0" aria-hidden />
            <span className="shrink-0">Also in {entry.link.root === null ? 'the chat' : 'another thread'}:</span>
            <span className="truncate text-link">{chat.lineOf(entry.link.key)}</span>
          </button>
        ) : (
          <Fragment key={entry.key}>
            {chat.divider?.key === entry.key && <NewDivider count={chat.divider.count} />}
            <PhoneRowView row={entry.row} parts={parts} compact={compact} onRead={onRead} />
            {chat.chat.asked.get(entry.key)?.map((one) => <PhoneQuestion key={one.id} asked={one} />)}
            {reviews.get(entry.key)}
          </Fragment>
        ),
      )}
    </>
  );
}

/** Brings the row a jump went to in view, once this list shows it. */
export function useShowFlash(scroller: RefObject<HTMLElement | null>, flash: string | null, shows: boolean): void {
  useEffect(() => {
    if (!flash || !shows) return;
    const frame = requestAnimationFrame(() => scroller.current?.querySelector(`[data-remote-item="${CSS.escape(flash)}"]`)?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [flash, shows]);
}
