import { useContext, useMemo, useState, type ReactNode } from 'react';
import { Check, CircleAlert, Copy, CornerUpLeft, LoaderCircle, MessageCircleQuestion, X } from 'lucide-react';
import { CanvasFrom } from '../canvas/CanvasFrom.tsx';
import { bubbleQuote, parseCanvasMessage, plainJobLine, replyToBubble, TRY_AGAIN, type SimpleQuestion, type SimpleRow } from '@seshboard/protocol/client';
import { agoText } from '../../lib/format.ts';
import { toast } from '../../state/toastStore.ts';
import { companionColorVars } from '../companions/companionAsk.ts';
import { CompanionAvatar } from '../companions/CompanionAvatar.tsx';
import { ReplyQuote } from '../companions/CompanionReplyParts.tsx';
import { quickReplyLabel } from '../composer/quickReply.ts';
import { messageUuid } from '../transcript/messageActions.tsx';
import { MidTurnReplyNote } from '../transcript/MidTurnReplyNote.tsx';
import { sentLine } from '../transcript/turnFormat.ts';
import { Button } from '../ui/Button.tsx';
import { useFlash } from '../ui/useFlash.ts';
import { SimpleChatContext, type SimpleChatValue } from './SimpleChatContext.ts';

/*
 * Simple chat's rows: the bubbles of a one-to-one conversation, and what becomes one plain line or a card between them.
 * Shared by a session's view here and a paired computer's; each draws its messages its own way, inside the bubble.
 */

/** Where the companion's lines start: past its face, so they line up with its bubbles. A plain session has no face. */
const indent = (chat: SimpleChatValue | null) => (chat?.companion ? 'ml-8.5' : '');

/**
 * The largest width of everything the companion says, of its row: a message, a question, what it writes now and a
 * suggested reply. One value for all, or a kind stands out. It leaves room for its face (2.125rem) and, on every row
 * even where there are none, the actions beside a message (Details, Reply and Copy).
 */
const THEIR_WIDTH = 'max-w-[min(85%,calc(100%-9.5rem))]';

/** Its face at the foot of a run of its bubbles, 26px; the room for it beside the others. */
function Face({ chat, shown, state = 'default' }: { chat: SimpleChatValue; shown: boolean; state?: 'default' | 'question' | 'working' }) {
  if (!chat.companion) return null;
  return (
    <span className="flex size-6.5 shrink-0 items-center justify-center self-end" data-simple-face={shown || undefined}>
      {shown && <CompanionAvatar companion={chat.companion} state={state} size={24} labelled={false} className="scale-[1.0834]" />}
    </span>
  );
}

const tint = (chat: SimpleChatValue | null) => (chat?.companion ? companionColorVars(chat.companion.color) : undefined);

/** A soft bubble on the left: the companion's words, a question, or what it writes now. */
function TheirBubble({ children, tail, ...rest }: { children: ReactNode; tail: boolean } & Record<`data-${string}`, string | true | undefined>) {
  const chat = useContext(SimpleChatContext);
  return (
    <div className={`min-w-0 ${THEIR_WIDTH} rounded-2xl px-3.5 py-2 text-body [overflow-wrap:anywhere] ${tail ? 'rounded-bl-md' : ''}`} style={tint(chat)} data-companion-tint={chat?.companion ? '' : undefined} data-simple-bubble="companion" {...rest}>
      {children}
    </div>
  );
}

const REVEAL = 'pointer-events-none opacity-0 group-hover/bubble:pointer-events-auto group-hover/bubble:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100';

function CopyText({ text }: { text: string }) {
  const [copied, flash] = useFlash(1_500);
  return (
    <Button
      variant="quiet"
      size="sm"
      iconOnly
      icon={copied ? <Check size={13} className="text-ok" /> : <Copy size={12} />}
      aria-label={copied ? 'Copied' : 'Copy message'}
      onClick={() => void navigator.clipboard.writeText(text).then(() => flash('Copied'), () => {})}
    />
  );
}

/** Opens its turn under the reply, as Detailed shows it. Shows on hover and focus, and stays while the turn is open. */
function DetailsButton({ turn }: { turn: string }) {
  const chat = useContext(SimpleChatContext);
  if (!chat) return null;
  const open = chat.opened.has(turn);
  return (
    <Button variant="quiet" size="sm" aria-expanded={open} onClick={() => chat.toggleTurn(turn)} data-tooltip={open ? 'Hide what it did' : 'Show what it did'} data-simple-details-toggle={turn}>
      Details
    </Button>
  );
}

/** Starts a reply to the message, its quote over the box. */
function ReplyAction({ row, text, pictures }: { row: Extract<SimpleRow<unknown>, { kind: 'bubble' }>; text: string; pictures: number }) {
  const chat = useContext(SimpleChatContext);
  if (!chat?.reply) return null;
  const { reply } = chat;
  return <Button variant="quiet" size="sm" iconOnly icon={<CornerUpLeft size={13} aria-hidden />} aria-label="Reply" onClick={() => reply(replyToBubble({ key: row.key, side: row.side, text, pictures }))} data-simple-reply={row.key} />;
}

/** What your message answers, over your words in its bubble. */
function BubbleQuote({ sent }: { sent: string }) {
  const chat = useContext(SimpleChatContext);
  const to = useMemo(() => bubbleQuote(sent), [sent]);
  if (!to || !chat) return null;
  return (
    <div className="-mx-1.5 mb-1.5">
      <ReplyQuote to={to} companion={chat.companion} agent={chat.agent} onJump={chat.jumpTo(to.key!) ?? undefined} onAccent />
    </div>
  );
}

/** The canvas you sent it from (`host.send`), over your words. */
function BubbleCanvas({ sent }: { sent: string }) {
  const message = useMemo(() => parseCanvasMessage(sent), [sent]);
  return message && <CanvasFrom message={message} className="mb-0.5" />;
}

/** A message in its bubble: yours on the right in the accent colour, the companion's on the left in a tint of its own. */
export function SimpleBubble({ row, text, sent = text, pictures = 0, children }: { row: Extract<SimpleRow<unknown>, { kind: 'bubble' }>; /** For Copy. */ text: string; /** Your message as it went out, with what it answers. */ sent?: string; /** How many pictures it has. */ pictures?: number; children: ReactNode }) {
  const chat = useContext(SimpleChatContext);
  const time = row.at !== null ? sentLine(row.at, null) : undefined;
  if (row.side === 'you') {
    return (
      <div className="flex flex-col items-end">
        <div className="group/bubble flex w-full items-center justify-end gap-1.5" data-simple-row="you">
          <div className={`flex shrink-0 items-center ${REVEAL}`} data-simple-hover>
            <ReplyAction row={row} text={sent} pictures={pictures} />
            {text && <CopyText text={text} />}
          </div>
          <div className="min-w-0 max-w-[80%] rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-body text-on-accent [overflow-wrap:anywhere]" data-simple-bubble="you" data-message-key={row.key} data-remember-from="user" data-prompt-bubble data-tooltip={time}>
            <h2 className="sr-only">You</h2>
            <BubbleQuote sent={sent} />
            <BubbleCanvas sent={sent} />
            {children}
          </div>
        </div>
        <MidTurnReplyNote messageUuid={messageUuid(row.key)} />
      </div>
    );
  }
  const suggested = chat?.suggestion?.key === row.key && !chat.working ? chat.suggestion.text : null;
  return (
    <div data-simple-row="companion">
      <div className="group/bubble flex items-end gap-2">
        {chat && <Face chat={chat} shown={row.face} />}
        <TheirBubble tail={row.face} data-message-key={row.key} data-remember-from="claude" data-tooltip={time}>
          <h2 className="sr-only">{chat?.companion?.name ?? 'Claude'}</h2>
          {children}
        </TheirBubble>
        <div className={`-ml-0.5 flex shrink-0 items-center ${chat?.opened.has(row.turn) && row.details ? '' : REVEAL}`} data-simple-hover>
          {row.details && <DetailsButton turn={row.turn} />}
          <ReplyAction row={row} text={text} pictures={0} />
          {text && <CopyText text={text} />}
        </div>
      </div>
      {suggested && chat && (
        <div className={`mt-2 ${THEIR_WIDTH} ${indent(chat)}`}>
          <SuggestedReply key={suggested} text={suggested} send={chat.send} />
        </div>
      )}
    </div>
  );
}

/** The reply it expects from you, as a chip. It goes with the click, as your bubble takes its place; it is back when the message did not go. */
function SuggestedReply({ text, send }: { text: string; send: SimpleChatValue['send'] }) {
  const [sent, setSent] = useState(false);
  if (sent) return null;
  return (
    <Button size="sm" round onClick={() => (setSent(true), void send(text).then((went) => went || setSent(false)))} aria-label={`Send suggested reply: ${text}`} data-tooltip={`Send "${text}"`} className="max-w-full min-w-0" data-simple-suggestion>
      <span className="truncate">{quickReplyLabel(text)}</span>
    </Button>
  );
}

/** What it writes now, or three dots while it works on it. `line`: what it waits on, when that says more than the dots. */
export function SimpleTyping({ children, line }: { children: ReactNode; line: string | null }) {
  const chat = useContext(SimpleChatContext);
  return (
    <div className="flex items-end gap-2" role={children ? undefined : 'status'} data-simple-typing={children ? 'text' : 'dots'}>
      {chat && <Face chat={chat} shown state="working" />}
      <TheirBubble tail>
        {children || (
          <>
            <span className="simple-dots flex h-5 items-center gap-1" aria-hidden>
              <span />
              <span />
              <span />
            </span>
            <span className="sr-only">{chat?.companion?.name ?? 'Claude'} is working</span>
          </>
        )}
      </TheirBubble>
      {line && !children && <span className="min-w-0 self-center text-ui text-muted">{line}</span>}
    </div>
  );
}

/** What isn't a message: a plain line, a note, a job, a question, a canvas's change, or a turn's details (`renderTurn`). */
export function SimpleRowView({ row, renderTurn }: { row: SimpleRow<unknown>; renderTurn(turn: string, items: readonly unknown[]): ReactNode }) {
  const chat = useContext(SimpleChatContext);
  if (!chat) return null;
  switch (row.kind) {
    case 'plain':
      return (
        <div className={`group/bubble flex min-h-6 min-w-0 items-center gap-1.5 text-ui text-muted ${indent(chat)}`} data-simple-line={row.line.retry ? 'retry' : 'done'}>
          <span className="min-w-0 [overflow-wrap:anywhere]">{row.line.text}</span>
          {row.line.retry && (
            <Button variant="quiet" size="sm" disabled={chat.working} onClick={() => void chat.send(TRY_AGAIN)} data-simple-retry>
              Retry
            </Button>
          )}
          {row.details && (
            <span className={chat.opened.has(row.turn) ? '' : REVEAL}>
              <DetailsButton turn={row.turn} />
            </span>
          )}
        </div>
      );
    case 'note':
      return (
        <p className="text-center text-meta text-muted" data-simple-note>
          {row.text}
        </p>
      );
    case 'question':
      return <QuestionBubble chat={chat} row={row} />;
    case 'job':
      return <JobLine chat={chat} id={row.job} />;
    case 'change':
      return <div className={indent(chat)}>{chat.changeCard(row.call)}</div>;
    case 'details':
      return (
        <section className={`rounded-xl border border-border bg-card px-3.5 py-2.5 ${indent(chat)}`} aria-label="What it did" data-simple-details={row.turn}>
          <div className="mb-1 flex items-center gap-2">
            <h3 className="flex-1 text-meta font-medium text-muted">What it did</h3>
            <Button variant="quiet" size="sm" iconOnly icon={<X size={13} />} aria-label="Close details" onClick={() => chat.toggleTurn(row.turn)} data-simple-details-close />
          </div>
          {renderTurn(row.turn, row.items)}
        </section>
      );
    default:
      return null;
  }
}

/** How a question ended, under it: your answer with a check mark, as a card shows it, or that it has none. */
function Settled({ answer, className }: { answer: string | null; className: string }) {
  return (
    <p className={`mt-1 flex items-center gap-1.5 text-ui text-muted ${className}`} data-simple-settled={answer ?? ''}>
      {answer !== null && <Check size={13} className="shrink-0 text-ok" aria-hidden />}
      <span className="min-w-0 truncate">
        {answer !== null && <span className="sr-only">You answered </span>}
        {answer ?? 'Closed without an answer'}
      </span>
    </p>
  );
}

/** A question in a bubble of its own; while it waits, its choices as chips under it. A chip answers it. */
function QuestionBubble({ chat, row }: { chat: SimpleChatValue; row: Extract<SimpleRow<unknown>, { kind: 'question' }> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const open = row.open;
  const answer = async (question: SimpleQuestion, choice: string | null) => {
    if (busy !== null) return;
    setBusy(choice ?? '');
    try {
      await chat.answer(question, choice);
    } catch (error) {
      toast((error as Error).message, { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div data-simple-question={open?.id ?? 'answered'}>
      <div className="flex items-end gap-2">
        <Face chat={chat} shown={row.face} state={open ? 'question' : 'default'} />
        <TheirBubble tail={row.face} data-tooltip={row.at !== null ? sentLine(row.at, null) : undefined}>
          <p className="select-text">{row.text}</p>
          {open?.context && <p className="mt-0.5 text-ui text-muted select-text">{open.context}</p>}
        </TheirBubble>
      </div>
      {row.settled && <Settled answer={row.settled.answer} className={`${THEIR_WIDTH} ${indent(chat)}`} />}
      {open && (
        <div className={`mt-2 flex flex-wrap gap-1.5 ${indent(chat)}`} role="group" aria-label={row.text}>
          {open.choices.map((choice) => (
            <Button key={choice} round disabled={busy !== null} aria-busy={busy === choice} onClick={() => void answer(open, choice)} className="max-w-full min-w-0" data-simple-choice={choice}>
              {busy === choice && <LoaderCircle size={12} className="animate-spin motion-reduce:animate-none" aria-hidden />}
              <span className="truncate">{choice}</span>
            </Button>
          ))}
          {!open.later && (
            <Button round variant="quiet" disabled={busy !== null} aria-busy={busy === ''} onClick={() => void answer(open, null)} data-simple-choice-later>
              Not now
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** A job in the background: one muted line, with Details, and what it waits on right under it. */
function JobLine({ chat, id }: { chat: SimpleChatValue; id: string }) {
  const job = chat.jobOf(id);
  if (!job) return null;
  const { state, text } = plainJobLine(job);
  const icon =
    state === 'running' ? (
      <LoaderCircle size={13} className="animate-[spin_2s_linear_infinite] motion-reduce:animate-none" aria-hidden />
    ) : state === 'done' ? (
      <Check size={13} aria-hidden />
    ) : state === 'waiting' ? (
      <MessageCircleQuestion size={13} className="text-warn" aria-hidden />
    ) : (
      <CircleAlert size={13} aria-hidden />
    );
  const ask = state === 'waiting' ? chat.jobAsk(id) : null;
  return (
    <div className={indent(chat)} data-simple-job={id} data-simple-job-state={state}>
      <p className={`flex min-w-0 items-start gap-1.5 text-ui ${state === 'failed' ? 'text-warn' : 'text-muted'}`}>
        <span className="flex h-6 shrink-0 items-center">{icon}</span>
        <span className="min-w-0 py-0.5 [overflow-wrap:anywhere]" data-tooltip={text === job.title ? undefined : job.title}>
          {text}
          {state === 'done' && <span className="text-faint"> · {agoText(job.at, chat.now)}</span>}
        </span>
        {state !== 'running' && (
          <Button variant="quiet" size="sm" onClick={() => chat.openJob(id)} className="shrink-0" data-simple-job-details={id}>
            Details
          </Button>
        )}
      </p>
      {ask && <div className="mt-1.5">{ask}</div>}
    </div>
  );
}
