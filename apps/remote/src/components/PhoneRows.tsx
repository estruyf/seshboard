import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { CornerDownRight } from 'lucide-react';
import { copyText, reportsOn, rowAuthor, rowSide, threadEntries, threadUnder, type PhoneRow } from '../lib/detailedChat.ts';
import { turnLine } from '../lib/turns.ts';
import { dutyResultText, isDutyResult } from '@seshboard/protocol/remote-client';
import { PhoneCompanionCard } from './CompanionCards.tsx';
import { DutyResult, useResultParts } from './DutyResult.tsx';
import { PhoneRelayRow, SwipeToReply } from './CompanionReplyParts.tsx';
import { menuPoint, type MenuPoint } from './Menu.tsx';
import { MessageMenu } from './MessageMenu.tsx';
import { DayLine, PhoneMessageRow, TEXT_COLUMN } from './PhoneMessageRow.tsx';
import { PhoneQuestion } from './PhoneQuestion.tsx';
import { awaitsYou, JobReview, NewDivider, RequestState, SessionNames, THUMB, ThreadFoot } from './PhoneSessions.tsx';
import { AskRow, TranscriptRow, type RowParts } from './TranscriptRow.tsx';
import { useDetailedChat } from './usePhoneDetailed.ts';

/**
 * One row of a companion's chat: in Messages, in a thread, and in Waiting. A message has who wrote it and when, then its
 * work; anything else sits where the messages' text does. `children`: what hangs under it. `state`: where a request stands.
 */
export function PhoneRowView({ row, parts, onRead, reply = false, state, children }: { row: PhoneRow; parts: RowParts; onRead(key: string): void; /** Reply and a swipe open its thread. */ reply?: boolean; state?: ReactNode; children?: ReactNode }) {
  const chat = useDetailedChat();
  const by = rowAuthor(row);
  const [tapped, setTapped] = useState<MenuPoint | null>(null);
  const result = row.kind === 'card' && isDutyResult(row.card) ? row.card : null;
  const box = useRef<HTMLDivElement>(null);
  const whole = useResultParts(result, box);
  /** Reply on a message opens its thread; not while it is still being written. */
  const replyTo = (one: PhoneRow) => (reply && rowSide(one) && parts.live !== one.key ? () => chat.openThread(threadUnder(chat.chat, one)?.root ?? chat.chat.asks.threadOf.get(one.key) ?? one.key, true) : null);
  const draw = (one: PhoneRow) => {
    const flash = chat.flash === one.key;
    if (one.kind === 'item') return <TranscriptRow key={one.key} item={one.item} parts={parts} flash={flash} onRead={onRead} companion={chat.companion} onReply={replyTo(one)} onJump={chat.jump} />;
    if (result && one === row)
      return (
        <div ref={box} className={`rounded-xl ${flash ? 'reply-flash' : ''}`} data-remote-item={one.key}>
          <SwipeToReply onReply={replyTo(one)}>
            <div data-quote-source>
              <DutyResult card={result} whole={whole} onOpenSession={chat.openSession} />
            </div>
          </SwipeToReply>
        </div>
      );
    if (one.kind === 'ask') return <AskRow ask={one.ask} companions={parts.companions} onOpenSession={parts.onOpenSession} />;
    return (
      <div className={`rounded-xl ${flash ? 'reply-flash' : ''}`} data-remote-item={one.key}>
        {one.kind === 'relay' ? <PhoneRelayRow relay={one.relay} companion={chat.companion} onJump={chat.jump} onOpen={chat.openSession} /> : chat.client && <PhoneCompanionCard client={chat.client} companionId={chat.companion.id} card={one.card} onOpenSession={chat.openSession} />}
      </div>
    );
  };
  const body = (
    <div className="flex min-w-0 flex-col gap-1.5">
      {draw(row)}
      {chat.chat.under.get(row.key)?.map((run) => <div key={run.key} data-remote-message-steps={run.key}>{draw(run)}</div>)}
      {children}
    </div>
  );
  if (by) {
    const item = row.kind === 'item' ? row.item : null;
    const end = item?.kind === 'text' ? parts.ends.get(item.key) : undefined;
    const menu = parts.live !== row.key && rowSide(row) && (
      <MessageMenu id={row.key} whose={by === 'you' ? 'your message' : `${chat.companion.name}’s message`} text={result ? dutyResultText(result, whole.parts ?? []) : copyText(row)} reply={item?.kind === 'text' || result !== null} onReply={replyTo(row)} onRead={end ? () => onRead(row.key) : null} turn={end ? turnLine(end) : null} tapped={tapped} onClose={() => setTapped(null)} />
    );
    return <PhoneMessageRow by={by} at={chat.chat.timeOf(row)} device={item?.kind === 'message' ? item.message.device : undefined} state={state} menu={menu} onTap={menu ? (event) => setTapped(menuPoint(event, event.currentTarget)) : null}>{body}</PhoneMessageRow>;
  }
  return row.kind === 'item' && row.item.kind === 'notice' ? body : <div className={TEXT_COLUMN}>{body}</div>;
}

/** Messages: the chat, with each thread's line under the message it hangs off. */
export function MessageRows({ parts, onRead }: { parts: RowParts; onRead(key: string): void }) {
  const chat = useDetailedChat();
  const { main, asks, asked, days, lines } = chat.chat;
  return (
    <SessionNames>
      {main.map((row) => {
        const thread = threadUnder(chat.chat, row);
        const from = asks.inChat.has(row.key) ? asks.threadOf.get(row.key) : undefined;
        const day = days.get(row.key);
        // A request that started sessions has room around it, and a line between it and the request before it.
        const request = thread !== null && thread.jobs.length > 0;
        const state = request ? <RequestState thread={thread} /> : null;
        const named = rowAuthor(row) !== null;
        const view = (
          <PhoneRowView row={row} parts={parts} onRead={onRead} reply state={state}>
            {from !== undefined && (
              <button type="button" onClick={() => chat.openThread(from)} className={`-ml-1.5 flex min-h-6 items-center gap-1.5 self-start rounded-lg px-1.5 text-meta text-muted active:bg-selected ${THUMB}`} data-remote-in-thread={from}>
                <CornerDownRight className="size-3.5" aria-hidden />
                Also in a thread
              </button>
            )}
            {asked.get(row.key)?.map((one) => <PhoneQuestion key={one.id} asked={one} />)}
            {thread && <ThreadFoot thread={thread} state={named ? null : state} />}
          </PhoneRowView>
        );
        return (
          <Fragment key={row.key}>
            {day !== undefined && <DayLine at={day} />}
            {chat.divider?.key === row.key && <NewDivider count={chat.divider.count} />}
            {request ? (
              // Half of the list's gap off each side, so two requests in a row meet at their line.
              <div className="-my-2">
                {day === undefined && lines.has(row.key) && <div className="h-px bg-border" data-remote-request-line={row.key} />}
                <div className="py-3.5">{view}</div>
              </div>
            ) : (
              view
            )}
          </Fragment>
        );
      })}
      {/* One asked in a thread that waits: at the end of the chat too, with the way there. */}
      {chat.threadQuestions.filter((one) => !main.some((row) => row.key === one.key)).map(({ asked: one, root }) => (
        <div key={one.id} className="flex min-w-0 flex-col gap-1" data-remote-chat-ask={one.open!.id}>
          <button type="button" onClick={() => chat.openThread(root)} className="flex min-h-9 min-w-0 items-center gap-1.5 rounded-lg px-1.5 text-left text-ui text-muted active:bg-selected pointer-fine:min-h-7" data-remote-ask-thread={root}>
            <CornerDownRight className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 truncate">In the thread “{chat.lineOf(root)}”</span>
            <span className="ml-auto shrink-0 text-link">Open thread</span>
          </button>
          <PhoneQuestion asked={one} />
        </div>
      ))}
      {/* A question no message here holds. */}
      {asked.get('')?.map((one) => <PhoneQuestion key={one.id} asked={one} />)}
    </SessionNames>
  );
}

/** A thread's rows after its root, with where else its sessions come up, and what is next on the last message about each. */
export function ThreadRows({ root, parts, onRead }: { root: string; parts: RowParts; onRead(key: string): void }) {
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
      {reviews.has('') && <div className={TEXT_COLUMN}>{reviews.get('')}</div>}
      {entries.map((entry) =>
        entry.kind === 'link' ? (
          <button key={entry.key} type="button" onClick={() => chat.jump(entry.link.key)} className="-my-2 ml-10 flex min-h-10 min-w-0 items-center gap-1.5 rounded-lg text-left text-ui text-muted active:bg-selected" data-remote-thread-link={entry.link.key}>
            <CornerDownRight className="size-3.5 shrink-0" aria-hidden />
            <span className="shrink-0">Also in {entry.link.root === null ? 'the chat' : 'another thread'}:</span>
            <span className="truncate text-link">{chat.lineOf(entry.link.key)}</span>
          </button>
        ) : (
          <Fragment key={entry.key}>
            {chat.divider?.key === entry.key && <NewDivider count={chat.divider.count} />}
            <PhoneRowView row={entry.row} parts={parts} onRead={onRead}>
              {chat.chat.asked.get(entry.key)?.map((one) => <PhoneQuestion key={one.id} asked={one} />)}
              {reviews.get(entry.key)}
            </PhoneRowView>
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
    const frame = requestAnimationFrame(() => {
      const row = scroller.current?.querySelector<HTMLElement>(`[data-remote-item="${CSS.escape(flash)}"]`);
      if (!row) return;
      // One longer than the view that is on screen already stays where it is.
      const [at, view] = [row.getBoundingClientRect(), scroller.current!.getBoundingClientRect()];
      if (at.height > view.height && at.top < view.bottom && at.bottom > view.top) return;
      row.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [flash, shows]);
}
