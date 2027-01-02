import { useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Check, CircleAlert, Copy, CornerUpLeft, ImageIcon, LoaderCircle, MessageCircleQuestion, MoreHorizontal, Paperclip, X } from 'lucide-react';
import { COMPANION_COLORS, dutyResultText, isCompanionColor, plainJobLine, replyToBubble, suggestionRow, TRY_AGAIN, type BlockedNotice, type CanvasChangeCall, type PlainPlaces, type RemoteCompanionCard, type RemotePrompt, type ReplyTarget, type SimpleQuestion } from '@seshboard/protocol/remote-client';
import type { ListedCompanion } from '../lib/companions.ts';
import { age } from '../lib/groups.ts';
import { replyLabel } from '../lib/quickReply.ts';
import { isTap, type PhoneJob } from '../lib/companionReplies.ts';
import { simplePhoneGap, simplePhoneJob, simplePhoneRows, simpleTurnItems, simpleWords, type SimplePhoneRow } from '../lib/simpleChat.ts';
import type { TranscriptItem } from '../lib/steps.ts';
import type { resultsByCall, Streaming } from '../lib/transcript.ts';
import { answer } from './answer.ts';
import { BlockedCard } from './BlockedCard.tsx';
import { PhoneCompanionCard } from './CompanionCards.tsx';
import { DutyResult, useResultParts } from './DutyResult.tsx';
import { CanvasFrom } from './CanvasFrom.tsx';
import { BoxFace, useDark } from './CompanionParts.tsx';
import { PhoneQuote, SwipeToReply, textSelected } from './CompanionReplyParts.tsx';
import type { Client } from './Connected.tsx';
import { DecisionScope } from './DecisionScope.tsx';
import { LinkedText } from './LinkedText.tsx';
import { Markdown, StreamingMarkdown } from './Markdown.tsx';
import { ItemView } from './MessageView.tsx';
import { MidTurnReplyNote } from './MidTurnReplyNote.tsx';
import { approvalTextFrom, PromptBody } from './PermissionCard.tsx';
import { PhoneCanvasesContext } from './PhoneCanvases.tsx';
import { PhoneVisual } from './PhoneVisual.tsx';
import { toast } from './Toasts.tsx';
import { Button } from './ui.tsx';

/*
 * Simple chat on the phone (a companion's Chat style): bubbles, one plain line for what it did, its jobs on one line
 * and its questions with chips. The rows come from `lib/simpleChat.ts`; a tap on a bubble has its time, Details, Reply
 * and Copy, a swipe to the right replies to it, and a long press selects text, to quote a part of it.
 */

/** What the session's view knows and does for Simple chat. */
export interface PhoneSimpleChat {
  companion: ListedCompanion;
  places: PlainPlaces;
  jobs: readonly PhoneJob[];
  /** Every prompt of this computer: a job's shows under its line. */
  prompts: readonly RemotePrompt[];
  client: Client;
  /** Claude Code's guess at your next message, for the chip under the last reply. */
  suggestion: string | null;
  timeOf: (key: string) => number | null;
  send: (text: string) => Promise<void>;
  /** Puts a message over the box to reply to it; null where there is no box to write in. */
  reply: ((to: ReplyTarget) => void) | null;
  answerQuestion: ((id: string, answer: { choice: string } | null) => Promise<boolean>) | null;
  /** Opens a job's thread, full screen; null in a companion's own app, which gets a job's line and question only. */
  openJob: ((id: string) => void) | null;
  onRefresh: () => void;
  computer: string | undefined;
  /** Its cards that aren't pinned over the chat: the ones you answered, and a brief that asks nothing. */
  cards: readonly RemoteCompanionCard[];
  /** Opens a session a card is about; null in a companion's own app. */
  openSession: ((id: string) => void) | null;
}

type Bubble = Extract<SimplePhoneRow, { kind: 'bubble' }>;

/** What a tap in a bubble does itself: a link, a file, a picture, a button. */
const OWN_TAP = 'a, button, input, textarea, select, summary, label, img, video, [role="button"], [role="link"]';

/**
 * A tap with a finger on a bubble, for its row of actions. A long press is the phone's own: it selects text. With a
 * mouse the ⋯ beside the bubble does it, since a click there belongs to selecting.
 */
function useTap(open: boolean, onTap: (open: boolean) => void) {
  const from = useRef<{ x: number; y: number; at: number; selected: boolean; open: boolean } | null>(null);
  return {
    onPointerDown: (event: ReactPointerEvent) => {
      // A second tap closes the row, which the finger coming down has put away already.
      from.current = event.pointerType === 'mouse' || !event.isPrimary ? null : { x: event.clientX, y: event.clientY, at: event.timeStamp, selected: textSelected(), open };
    },
    onClick: (event: React.MouseEvent) => {
      const down = from.current;
      from.current = null;
      if (!down || event.defaultPrevented || (event.target as Element).closest(OWN_TAP)) return;
      if (isTap({ dx: event.clientX - down.x, dy: event.clientY - down.y, heldFor: event.timeStamp - down.at, selected: down.selected || textSelected() })) onTap(!down.open);
    },
  };
}

const sentAt = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });

/** Where its lines start: past its face, so they line up with its bubbles. */
const INDENT = 'ml-8.5';

/**
 * The largest width of everything the companion says, of its row: one value for a message, a question, what it writes
 * now and a suggested reply, or a kind stands out. It leaves room for its face and the ⋯ beside a message.
 */
const THEIR_WIDTH = 'max-w-[min(85%,calc(100%-4.375rem))]';

function Face({ chat, shown, state = 'default' }: { chat: PhoneSimpleChat; shown: boolean; state?: 'default' | 'question' | 'working' }) {
  return (
    <span className="flex size-6.5 shrink-0 items-center justify-center self-end" data-simple-face={shown || undefined}>
      {shown && <BoxFace companion={chat.companion} state={state === 'default' ? 'done' : state} size={24} />}
    </span>
  );
}

function TheirBubble({ children, tail, wide = false, ...rest }: { children: ReactNode; tail: boolean; /** All the room there is: a whole report with its charts. */ wide?: boolean } & Omit<React.ComponentProps<'div'>, 'className'>) {
  return (
    <div {...rest} className={`${wide ? 'flex-1' : THEIR_WIDTH} min-w-0 rounded-2xl px-3.5 py-2 text-body [overflow-wrap:anywhere] ${tail ? 'rounded-bl-md' : ''}`} data-simple-bubble="companion">
      {children}
    </div>
  );
}

/** A tap's row under a bubble: when it was sent, Details, Reply and Copy. */
function BubbleActions({ at, text, details, onReply, onClose }: { at: number | null; text: string; details: { open: boolean; toggle: () => void } | null; onReply: (() => void) | null; onClose: () => void }) {
  const button = 'flex min-h-9 items-center gap-1 rounded-lg px-2 text-ui text-text active:bg-selected pointer-fine:min-h-7 pointer-fine:hover:bg-border/45';
  return (
    <p className="mt-1 flex flex-wrap items-center gap-1 text-meta text-muted" data-simple-actions>
      {at !== null && <span className="px-1 tabular-nums" data-simple-time>{sentAt(at)}</span>}
      {details && (
        <button type="button" aria-expanded={details.open} onClick={() => (details.toggle(), onClose())} className={button} data-simple-details-toggle>
          {details.open ? 'Hide details' : 'Details'}
        </button>
      )}
      {onReply && (
        <button type="button" onClick={() => (onReply(), onClose())} className={button} data-simple-reply>
          <CornerUpLeft className="size-3.5" aria-hidden />
          Reply
        </button>
      )}
      {text && (
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast("Couldn't copy", { tone: 'error' }));
            onClose();
          }}
          className={button}
        >
          <Copy className="size-3.5" aria-hidden />
          Copy
        </button>
      )}
    </p>
  );
}

/** The same row without a tap: for a keyboard, a screen reader and a mouse. */
function MoreButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label="Time, details, reply and copy" aria-expanded={open} onClick={onClick} className="pointer-events-none flex size-7 shrink-0 items-center justify-center self-center rounded-md text-muted opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100 pointer-fine:group-hover/bubble:pointer-events-auto pointer-fine:group-hover/bubble:opacity-100 pointer-fine:hover:bg-border/45" data-simple-more>
      <MoreHorizontal className="size-4" aria-hidden />
    </button>
  );
}

function BubbleRow({ chat, row, jumpTo, held, onHold, opened, onToggle }: { chat: PhoneSimpleChat; row: Bubble; /** What a tap on a quote does; null for a message this chat doesn't have. */ jumpTo: (key: string) => (() => void) | null; held: boolean; onHold: (key: string | null) => void; opened: boolean; onToggle: (turn: string) => void }) {
  const press = useTap(held, (open) => onHold(open ? row.key : null));
  const item = row.item;
  const mine = item.kind === 'message' ? simpleWords(item) : null;
  const result = item.kind === 'card' ? item.card : null;
  const box = useRef<HTMLDivElement>(null);
  const whole = useResultParts(result, box);
  const text = mine ? mine.text : item.kind === 'text' ? item.text : result ? dutyResultText(result, whole.parts ?? []) : '';
  const reply = chat.reply && (() => chat.reply!(replyToBubble({ key: row.key, side: row.side, text: mine ? mine.sent : text, pictures: mine?.pictures ?? 0 })));
  const actions = held && <BubbleActions onReply={reply} at={row.at} text={text} details={row.details ? { open: opened, toggle: () => onToggle(row.turn) } : null} onClose={() => onHold(null)} />;
  const more = <MoreButton open={held} onClick={() => onHold(held ? null : row.key)} />;
  if (mine) {
    return (
      <div className="flex flex-col items-end">
        <h2 className="sr-only">You</h2>
        <div className="w-full">
          <SwipeToReply onReply={reply}>
            <div className="group/bubble flex max-w-full min-w-0 justify-end gap-1">
              {more}
              <div {...press} className="max-w-[82vw] min-w-0 rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-body text-on-accent [overflow-wrap:anywhere] sm:max-w-xl" data-simple-bubble="you" data-quote-source>
                {mine.quote && <div className="-mx-1.5 mb-1.5"><PhoneQuote to={mine.quote} companion={chat.companion} onJump={jumpTo(mine.quote.key!)} onAccent /></div>}
                {mine.canvas && <CanvasFrom message={mine.canvas} className="mb-0.5" />}
                {mine.text && <p className="whitespace-pre-wrap"><LinkedText text={mine.text} /></p>}
                {mine.pictures > 0 && <p className="flex items-center gap-1.5 text-ui"><ImageIcon className="size-3.5 shrink-0" aria-hidden />{mine.pictures === 1 ? 'A picture' : `${mine.pictures} pictures`}</p>}
                {mine.attached.map((title) => <p key={title} className="flex min-w-0 items-center gap-1.5 text-ui"><Paperclip className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{title}</span></p>)}
              </div>
            </div>
          </SwipeToReply>
        </div>
        {item.kind === 'message' && <MidTurnReplyNote messageUuid={item.message.uuid} className="mt-1 max-w-[82vw] px-1 sm:max-w-xl" />}
        {actions}
      </div>
    );
  }
  return (
    <div ref={box}>
      <h2 className="sr-only">{chat.companion.name}</h2>
      <SwipeToReply onReply={reply}>
        <div className="group/bubble flex min-w-0 items-end gap-2">
          <Face chat={chat} shown={row.face} />
          <TheirBubble {...press} tail={row.face} wide={result !== null} data-quote-source>
            {item.kind === 'text' ? <DecisionScope itemKey={item.key} text={item.text}><Markdown text={item.text} /></DecisionScope> : result && <DutyResult card={result} whole={whole} onOpenSession={chat.openSession} />}
          </TheirBubble>
          {more}
        </div>
      </SwipeToReply>
      {actions && <div className={INDENT}>{actions}</div>}
    </div>
  );
}

/** A question in a bubble of its own; while it waits, its choices as chips under it. A tap answers it. */
function QuestionRow({ chat, row }: { chat: PhoneSimpleChat; row: Extract<SimplePhoneRow, { kind: 'question' }> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const open = row.open;
  const pick = async (question: SimpleQuestion, choice: string | null) => {
    if (busy !== null || !chat.answerQuestion) return;
    setBusy(choice ?? '');
    await chat.answerQuestion(question.id, choice === null ? null : { choice });
    setBusy(null);
  };
  const chip = 'inline-flex min-h-10 max-w-full min-w-0 items-center gap-1.5 rounded-full border px-4 text-ui disabled:opacity-50 enabled:active:bg-selected pointer-fine:min-h-8 pointer-fine:px-3 pointer-fine:enabled:hover:bg-border/45';
  return (
    <div data-simple-question={open?.id ?? 'answered'}>
      <div className="flex items-end gap-2">
        <Face chat={chat} shown={row.face} state={open ? 'question' : 'default'} />
        <TheirBubble tail={row.face}>
          <p>{row.text}</p>
          {open?.context && <p className="mt-0.5 text-ui text-muted">{open.context}</p>}
        </TheirBubble>
      </div>
      {row.settled && (
        <p className={`mt-1 flex items-center gap-1.5 text-ui text-muted ${THEIR_WIDTH} ${INDENT}`} data-simple-settled={row.settled.answer ?? ''}>
          {row.settled.answer !== null && <Check className="size-3.5 shrink-0 text-ok" aria-hidden />}
          <span className="min-w-0 truncate">
            {row.settled.answer !== null && <span className="sr-only">You answered </span>}
            {row.settled.answer ?? 'Closed without an answer'}
          </span>
        </p>
      )}
      {open && (
        <div className={`mt-2 flex flex-wrap gap-1.5 ${INDENT}`} role="group" aria-label={row.text}>
          {open.choices.map((choice) => (
            <button key={choice} type="button" disabled={busy !== null || !chat.answerQuestion} aria-busy={busy === choice || undefined} onClick={() => void pick(open, choice)} className={`${chip} border-edge bg-card text-text`} data-simple-choice={choice}>
              {busy === choice && <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />}
              <span className="truncate">{choice}</span>
            </button>
          ))}
          {!open.later && (
            <button type="button" disabled={busy !== null || !chat.answerQuestion} aria-busy={busy === '' || undefined} onClick={() => void pick(open, null)} className={`${chip} border-transparent text-muted`} data-simple-choice-later>
              Not now
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** What a job waits on, right under its line: the session's own card in plain words, with the exact request under Details. */
function JobAsk({ chat, prompt, title }: { chat: PhoneSimpleChat; prompt: RemotePrompt; title: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <section aria-label={`${chat.companion.name} needs you`} className="mt-1.5 rounded-xl border-2 border-warn bg-card p-3" data-remote-prompt={prompt.requestId} data-simple-job-ask>
      <PromptBody
        prompt={prompt}
        disabled={busy || !chat.client}
        loadText={approvalTextFrom(chat.client, prompt.requestId)}
        computer={chat.computer}
        agent={chat.companion.name}
        plain={chat.places}
        respond={async (decision) => {
          if (!chat.client || busy) return;
          setBusy(true);
          const result = await answer(chat.client, prompt, decision, title);
          setBusy(false);
          if (result === 'gone') chat.onRefresh();
        }}
      />
    </section>
  );
}

/** A job in the background: one muted line with Details, and what it waits on right under it. */
function JobLine({ chat, id, queued, now }: { chat: PhoneSimpleChat; id: string; queued: ReadonlyMap<string, string>; now: number }) {
  const job = simplePhoneJob(id, chat.jobs, queued, chat.companion);
  if (!job) return null;
  const { state, text } = plainJobLine(job);
  const icon =
    state === 'running' ? <LoaderCircle className="size-3.5 animate-[spin_2s_linear_infinite] motion-reduce:animate-none" aria-hidden />
    : state === 'done' ? <Check className="size-3.5" aria-hidden />
    : state === 'waiting' ? <MessageCircleQuestion className="size-3.5 text-warn" aria-hidden />
    : <CircleAlert className="size-3.5" aria-hidden />;
  const prompt = state === 'waiting' ? chat.prompts.find((p) => p.sessionId === id) : undefined;
  const ago = age(job.at, now);
  return (
    <div className={INDENT} data-simple-job={id} data-simple-job-state={state}>
      <div className={`flex min-w-0 items-start gap-1.5 text-ui ${state === 'failed' ? 'text-warn' : 'text-muted'}`}>
        <span className="flex h-7 shrink-0 items-center">{icon}</span>
        <span className="min-w-0 py-1 [overflow-wrap:anywhere]">
          {text}
          {state === 'done' && <span className="text-faint"> · {/^\d/.test(ago) ? `${ago} ago` : ago}</span>}
        </span>
        {state !== 'running' && chat.openJob && (
          <button type="button" onClick={() => chat.openJob!(id)} className="-my-1 flex min-h-9 shrink-0 items-center rounded-lg px-2 text-ui text-text active:bg-selected pointer-fine:my-0 pointer-fine:min-h-7 pointer-fine:hover:bg-border/45" data-simple-job-details={id}>
            Details
          </button>
        )}
      </div>
      {prompt && <JobAsk key={prompt.requestId} chat={chat} prompt={prompt} title={job.title} />}
    </div>
  );
}

/**
 * What a canvas's action changed (docs/canvases.md): what it says, drawn as text. Open shows the canvas it was in; Undo
 * is on the computer.
 */
export function PhoneCanvasChange({ call, color }: { call: CanvasChangeCall; /** The companion's, for its dot. */ color: string | null }) {
  const { change } = call;
  const canvases = useContext(PhoneCanvasesContext);
  return (
    <section aria-label={change.title} className="max-w-md rounded-xl border border-border bg-card px-3.5 py-2.5" data-canvas-change-card={call.callId}>
      <div className="flex min-w-0 items-start gap-2">
        <span className="mt-2 size-2 shrink-0 rounded-full bg-accent-ink" style={color ? { background: color } : undefined} aria-hidden />
        <h3 className="min-w-0 flex-1 text-body font-semibold [overflow-wrap:anywhere]">{change.title}</h3>
        <span className="mt-0.5 flex shrink-0 items-center gap-1 text-meta text-muted">
          <Check className="size-3 text-ok" aria-hidden /> in the canvas
        </span>
      </div>
      {change.lines.length > 0 && (
        <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 pl-4 text-ui">
          {change.lines.map((line, i) => (
            <div key={i} className="contents">
              <dt className="max-w-32 font-medium text-muted [overflow-wrap:anywhere]">{line.label}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere]">
                {line.before && <del className="block text-muted line-through" data-canvas-change-before><span className="sr-only">Was: </span>{line.before}</del>}
                {line.after && <ins className="block no-underline" data-canvas-change-after>{line.after}</ins>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {canvases?.has(call.canvas, call.project) && (
        <Button size="md" className="mt-2 ml-4" onClick={() => canvases.open(call.canvas, call.project)} data-canvas-change-open>
          Open canvas
        </Button>
      )}
    </section>
  );
}

/** The whole conversation in Simple chat, and what the companion is writing now. */
export function SimpleConversation({ chat, items, results, blocked, streaming, working, slow, flash, onJump, hasMore, now }: {
  chat: PhoneSimpleChat;
  items: readonly TranscriptItem[];
  results: ReturnType<typeof resultsByCall>;
  blocked: readonly BlockedNotice[];
  streaming: Streaming;
  working: boolean;
  /** The agent's service is slow to answer: said in plain words next to the dots. */
  slow: boolean;
  /** The item a jump went to. */
  flash: string | null;
  /** Goes to a message and flashes it, over older pages when it isn't loaded. */
  onJump: (key: string) => void;
  /** There are older messages than these. */
  hasMore: boolean;
  now: number;
}) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [held, setHeld] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [tapped, setTapped] = useState<string | null>(null);
  useEffect(() => setTapped(null), [chat.suggestion]);
  const dark = useDark();
  const color = COMPANION_COLORS[isCompanionColor(chat.companion.color) ? chat.companion.color : 'violet'][dark ? 'dark' : 'light'];
  const { rows, queued } = useMemo(
    () => simplePhoneRows(items, { companion: chat.companion, results, places: chat.places, opened, blocked, timeOf: chat.timeOf, cards: chat.cards, hasMore }),
    [items, chat.companion, results, chat.places, opened, blocked, chat.timeOf, chat.cards, hasMore],
  );
  // One that is loaded but isn't a bubble (a step of its work) has nothing to go to.
  const jumpTo = (key: string) => (rows.some((row) => row.kind === 'bubble' && row.key === key) || (hasMore && !items.some((item) => item.key === key)) ? () => onJump(key) : null);
  // A tap anywhere else puts a bubble's row away.
  useEffect(() => {
    if (held === null) return;
    const away = (event: PointerEvent) => !(event.target as HTMLElement).closest('[data-simple-actions],[data-simple-more]') && setHeld(null);
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [held]);
  const toggle = (turn: string) => setOpened((now) => (now.has(turn) ? new Set([...now].filter((t) => t !== turn)) : new Set([...now, turn])));
  const send = async (text: string) => {
    if (sending) return;
    setSending(true);
    try {
      await chat.send(text);
      return true;
    } catch (error) {
      toast((error as Error).message, { tone: 'error' });
      return false;
    } finally {
      setSending(false);
    }
  };
  const asksYou = chat.prompts.some((p) => p.sessionId === chat.companion.sessionId);
  // The one you tapped goes at once: your bubble takes its place. It is back when the message did not go.
  const suggested = !working && !asksYou && chat.suggestion && chat.suggestion !== tapped ? { text: chat.suggestion, key: suggestionRow(rows) } : null;
  const view = (row: SimplePhoneRow): ReactNode => {
    switch (row.kind) {
      case 'bubble':
        return (
          <>
            <BubbleRow chat={chat} row={row} jumpTo={jumpTo} held={held === row.key} onHold={setHeld} opened={opened.has(row.turn)} onToggle={toggle} />
            {suggested?.key === row.key && (
              <div className={`mt-2 ${THEIR_WIDTH} ${INDENT}`}>
                <button type="button" disabled={sending || !chat.client} onClick={() => (setTapped(suggested.text), void send(suggested.text).then((went) => went === false && setTapped(null)))} aria-label={`Send suggested reply: ${suggested.text}`} className="inline-flex min-h-10 max-w-full items-center rounded-full border border-edge bg-card px-4 text-ui enabled:active:bg-selected disabled:opacity-50 pointer-fine:min-h-8 pointer-fine:px-3" data-simple-suggestion>
                  <span className="truncate">{replyLabel(suggested.text)}</span>
                </button>
              </div>
            )}
          </>
        );
      case 'plain':
        return (
          <div className={`flex min-w-0 items-center gap-1.5 text-ui text-muted ${INDENT}`} data-simple-line={row.line.retry ? 'retry' : 'done'}>
            <span className="min-w-0 [overflow-wrap:anywhere]">{row.line.text}</span>
            {row.line.retry && (
              <Button size="md" disabled={working || sending || !chat.client} onClick={() => void send(TRY_AGAIN)} data-simple-retry>
                Retry
              </Button>
            )}
            {row.details && (
              <button type="button" aria-expanded={opened.has(row.turn)} onClick={() => toggle(row.turn)} className="flex min-h-9 shrink-0 items-center rounded-lg px-2 text-text active:bg-selected pointer-fine:min-h-7" data-simple-details-toggle>
                Details
              </button>
            )}
          </div>
        );
      case 'note':
        return <p className="text-center text-meta text-muted" data-simple-note>{row.text}</p>;
      case 'question':
        return <QuestionRow chat={chat} row={row} />;
      case 'job':
        return <JobLine chat={chat} id={row.job} queued={queued} now={now} />;
      case 'change':
        return <div className={INDENT}><PhoneCanvasChange call={row.call} color={color} /></div>;
      case 'details': {
        const did = simpleTurnItems(row.items);
        return (
          <section aria-label="What it did" className={`rounded-xl border border-border bg-card px-3.5 py-2 ${INDENT}`} data-simple-details={row.turn}>
            <div className="flex items-center gap-2">
              <h3 className="flex-1 text-meta font-semibold text-muted">What it did</h3>
              <Button variant="quiet" size="md" aria-label="Close details" onClick={() => toggle(row.turn)} className="-mr-2 px-2!" data-simple-details-close>
                <X className="size-4" aria-hidden />
              </Button>
            </div>
            <div className="flex flex-col gap-2">
              {did.length ? did.map((item) => <ItemView key={item.key} item={item} results={results} live={false} />) : <p className="text-ui text-muted">It only wrote this answer.</p>}
            </div>
          </section>
        );
      }
      case 'keep':
        if (row.item.kind === 'card') return chat.client && <div className={INDENT}><PhoneCompanionCard client={chat.client} companionId={chat.companion.id} card={row.item.card} onOpenSession={chat.openSession ?? undefined} /></div>;
        return row.item.kind === 'blocked' ? <BlockedCard notice={row.item.notice} /> : row.item.kind === 'visual' ? <PhoneVisual call={row.item.call} failed={results.get(row.item.call.id)?.isError === true} /> : <p className={`text-meta text-faint ${INDENT}`}>Image (on your computer)</p>;
    }
  };
  const writing = streaming.kind === 'text' && streaming.text ? streaming.text : null;
  return (
    <div style={{ ['--companion' as string]: color } as CSSProperties} data-chat-style="simple">
      {rows.map((row, i) => (
        <div key={row.key} className={`rounded-xl ${simplePhoneGap(row, rows[i - 1])} ${flash === row.key ? 'reply-flash' : ''}`} data-remote-item={row.kind === 'bubble' ? row.key : undefined}>
          {view(row)}
        </div>
      ))}
      {(writing || (working && !asksYou)) && (
        <div className="mt-4 flex items-end gap-2" role={writing ? undefined : 'status'} data-simple-typing={writing ? 'text' : 'dots'}>
          <Face chat={chat} shown state="working" />
          <TheirBubble tail>
            {writing ? (
              <StreamingMarkdown text={writing} />
            ) : (
              <>
                <span className="simple-dots flex h-5 items-center gap-1" aria-hidden>
                  <span />
                  <span />
                  <span />
                </span>
                <span className="sr-only">{chat.companion.name} is working</span>
              </>
            )}
          </TheirBubble>
          {slow && !writing && <span className="min-w-0 self-center text-ui text-muted">This takes a little longer than usual…</span>}
        </div>
      )}
    </div>
  );
}
