import { createContext, useContext, type ReactNode } from 'react';
import { ArrowRight, Check, Copy, CornerUpLeft, X } from 'lucide-react';
import { replyExcerpt, type CompanionRelay, type CompanionReply, type NamedCompanion, type ReplyTarget } from '@seshboard/protocol/client';
import { useCompanionReplies } from '../../state/companionReplyStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { Button } from '../ui/Button.tsx';
import { useFlash } from '../ui/useFlash.ts';
import type { RenderItem } from '../transcript/displayItems.ts';
import { LinkedText } from '../transcript/LinkedText.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { companionColorVars } from './companionAsk.ts';
import { replyStrip } from './companionReplyState.ts';
import type { TurnWork } from './companionJobs.ts';

/*
 * The pieces of replies in a companion's chat (#424, board 10): the quote on a reply, the job chip, the hover toolbar,
 * the strip on the message box, the job chips above the chat and the row of a reply sent straight to a session. The
 * companion's colour only goes on the quote's bar and the strip's bar.
 */

/** What the chat's items need from the session view, while it shows a companion's chat. */
export interface CompanionChatValue {
  companion: NamedCompanion;
  /** The chat's session. */
  sessionId: string;
  /** An item's job (a session the companion started), by its key. */
  jobOf(key: string): string | null;
  /** A job's title. */
  titleOf(job: string): string;
  /** For the companion's answer to one of your replies: that reply. */
  answerOf(key: string): { replyKey: string; reply: CompanionReply } | null;
  /** Starts a reply to the item with this key (its first item's, for a group). */
  reply(key: string): void;
  /** Scrolls to an item and flashes it. */
  jump(key: string): void;
  /** The item the keys highlight. */
  highlighted: string | null;
  /** What one of your messages led to (`turnWork`): the jobs its turn started or wrote to, and the answer. */
  workOf(key: string): TurnWork | null;
  /** Opens a job's thread. */
  openJob(job: string): void;
}

export const CompanionChatContext = createContext<CompanionChatValue | null>(null);

/** A 14px head: the 16px face, drawn a little smaller. */
export function SmallHead({ companion }: { companion: Pick<NamedCompanion, 'name' | 'color' | 'body' | 'appearance'> }) {
  return (
    <span className="relative size-3.5 shrink-0" aria-hidden>
      <span className="absolute top-0 left-0 origin-top-left scale-[0.875]">
        <CompanionAvatar companion={companion} state="default" size={16} labelled={false} />
      </span>
    </span>
  );
}

/** A job's name as a small chip, beside a name or in a quote. */
export function JobLabel({ title }: { title: string }) {
  return (
    <span className="max-w-[16rem] min-w-0 truncate rounded bg-text/6 px-1.5 text-meta font-normal text-muted" data-reply-job={title}>
      {title}
    </span>
  );
}

/** The 3px bar of a quote and of the strip: the companion's colour for its messages, grey for yours. */
function Bar({ companion }: { companion: boolean }) {
  return <span aria-hidden className={`w-[3px] shrink-0 self-stretch rounded-full ${companion ? '' : 'bg-faint'}`} style={companion ? { background: 'var(--companion)' } : undefined} data-reply-bar={companion ? 'companion' : 'you'} />;
}

/**
 * The quote at the top of a reply: the bar, whose message it is (with the companion's head) and its job, then one
 * line of it. A link: it jumps to the message and flashes it.
 */
export function ReplyQuote({ to, companion, onJump, className = '' }: { to: ReplyTarget; companion: NamedCompanion | null; onJump?: (key: string) => void; className?: string }) {
  const theirs = to.who === 'companion';
  const name = theirs ? (companion?.name ?? 'The companion') : 'You';
  const body = (
    <>
      <Bar companion={theirs && !!companion} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5 text-meta">
          {theirs && companion && <SmallHead companion={companion} />}
          <span className="shrink-0 font-semibold text-text">{name}</span>
          {to.job && <JobLabel title={to.job.title} />}
        </span>
        {to.excerpt && <span className="block truncate text-meta text-muted">{to.excerpt}</span>}
      </span>
    </>
  );
  const look = `flex w-full min-w-0 gap-2 rounded-lg bg-text/6 py-1.5 pr-2.5 pl-1.5 text-left ${className}`;
  const style = companion ? companionColorVars(companion.color) : undefined;
  if (!onJump) {
    return (
      <span className={look} style={style} data-companion-tint data-reply-quote={to.key ?? undefined}>
        {body}
      </span>
    );
  }
  return (
    <button type="button" onClick={() => to.key !== null && onJump(to.key)} className={`${look} hover:bg-text/10`} style={style} aria-label={`Go to ${theirs ? `${name}'s` : 'your'} message: ${to.excerpt}`} data-companion-tint data-reply-quote={to.key ?? undefined}>
      {body}
    </button>
  );
}

/** Your reply: the quote, then what you wrote (in `children`). Read from the prompt, so its head never shows. */
export function ReplyQuoteOf({ reply, sessionId }: { reply: CompanionReply; sessionId: string }) {
  const chat = useContext(CompanionChatContext);
  const companion = chat?.companion ?? null;
  if (reply.to.key === null) return null;
  return <ReplyQuote to={chat ? { ...reply.to, job: null } : reply.to} companion={companion} onJump={chat && chat.sessionId === sessionId ? chat.jump : undefined} className="mb-2" />;
}

/** How the hover toolbar shows: invisible rather than removed, until its item is hovered or one of its buttons has focus. */
const REVEAL = 'pointer-events-none opacity-0 group-hover/reply-frame:pointer-events-auto group-hover/reply-frame:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100';

function CopyButton({ text }: { text: string }) {
  const [copied, flash] = useFlash(1_500);
  return (
    <Button
      variant="quiet"
      size="sm"
      iconOnly
      icon={copied ? <Check size={13} className="text-ok" /> : <Copy size={12} />}
      aria-label={copied ? 'Copied' : 'Copy message'}
      onClick={() => void navigator.clipboard.writeText(text).then(() => flash('Copied'), () => {})}
      data-reply-copy
    />
  );
}

/** Reply (R), then Copy: at the item's top right. */
function ReplyToolbar({ itemKey, text }: { itemKey: string; text: string }) {
  const chat = useContext(CompanionChatContext)!;
  return (
    <div role="toolbar" aria-label="Actions for this message" className={`absolute -top-3 right-2 z-10 flex items-center gap-0.5 rounded-md border border-border bg-card px-0.5 shadow-sm ${REVEAL}`} data-reply-toolbar>
      <Button variant="quiet" size="sm" iconOnly icon={<CornerUpLeft size={13} />} aria-label="Reply" shortcut="companion.reply" onClick={() => chat.reply(itemKey)} data-reply-button />
      {text && <CopyButton text={text} />}
    </div>
  );
}

/** The Reply button on your own message's toolbar (it has Copy and the rest already). */
export function ReplyAction({ itemKey }: { itemKey: string }) {
  const chat = useContext(CompanionChatContext);
  if (!chat) return null;
  return <Button variant="quiet" size="sm" iconOnly icon={<CornerUpLeft size={13} />} aria-label="Reply" shortcut="companion.reply" onClick={() => chat.reply(itemKey)} data-reply-button />;
}

/**
 * An item of a companion's chat with what replies add: the hover toolbar (on its messages and session updates; your
 * messages have Reply on their own toolbar), the highlight the keys move, and on its answer to one of your replies its
 * name, the job and a quote of your reply.
 */
export function CompanionItemFrame({ item, replyable, toolbar, text, header, children }: { item: RenderItem; replyable: boolean; toolbar: boolean; text: string; header?: ReactNode; children: ReactNode }) {
  const chat = useContext(CompanionChatContext)!;
  const answer = item.kind === 'text' ? chat.answerOf(item.key) : null;
  const job = chat.jobOf(item.key);
  const highlighted = chat.highlighted === item.key;
  return (
    <div className={`group/reply-frame relative rounded-xl ${highlighted ? 'ring-2 ring-accent-ink/60 ring-offset-2 ring-offset-bg' : ''}`} data-reply-target={replyable ? item.key : undefined} data-reply-highlighted={highlighted || undefined} data-reply-job-of={job ?? undefined}>
      {header}
      {answer && (
        <div className="mb-1.5" data-reply-answer={answer.replyKey}>
          {/* The header names the companion and the job already. */}
          {!header && (
            <p className="mb-1 flex min-w-0 items-center gap-1.5 text-meta">
              <SmallHead companion={chat.companion} />
              <span className="shrink-0 font-semibold text-text">{chat.companion.name}</span>
              {job && <JobLabel title={chat.titleOf(job)} />}
            </p>
          )}
          <ReplyQuote to={{ key: answer.replyKey, who: 'you', job: null, excerpt: replyExcerpt(answer.reply.text) }} companion={chat.companion} onJump={chat.jump} />
        </div>
      )}
      {replyable && toolbar && <ReplyToolbar itemKey={item.key} text={text} />}
      {children}
      {item.kind === 'user' && <TurnWorkLine itemKey={item.key} />}
    </div>
  );
}

/**
 * Under a message of yours that led to work: the companion's answer in one line, when it went to a job's thread, and
 * each session it started or wrote to, a click from its thread. The full answer stays in the thread.
 */
function TurnWorkLine({ itemKey }: { itemKey: string }) {
  const chat = useContext(CompanionChatContext)!;
  const work = chat.workOf(itemKey);
  if (!work) return null;
  return (
    <div className="mt-2 flex min-w-0 flex-col items-start gap-0.5" data-turn-work={itemKey}>
      {work.reply && (
        <p className="flex w-full min-w-0 items-center gap-1.5 text-ui" data-turn-work-reply>
          <SmallHead companion={chat.companion} />
          <span className="shrink-0 font-semibold text-text">{chat.companion.name}</span>
          <span className="min-w-0 truncate text-muted">{work.reply}</span>
        </p>
      )}
      {work.jobs.map(({ job, kind }) => (
        <Button key={job} variant="quiet" size="sm" className="max-w-full" icon={work.reply ? undefined : <SmallHead companion={chat.companion} />} onClick={() => chat.openJob(job)} data-tooltip="Open its thread" data-turn-work-job={job} data-turn-work-kind={kind}>
          <span className="min-w-0 truncate">{kind === 'started' ? 'Started' : 'Sent to'} “{chat.titleOf(job)}”</span>
          <ArrowRight size={12} className="shrink-0" aria-hidden />
        </Button>
      ))}
    </div>
  );
}

/** The strip on top of the message box while you reply: the bar, who and which job, the excerpt, where it goes, and ×. */
export function ReplyStrip({ sessionId, companion }: { sessionId: string; companion: NamedCompanion }) {
  const draft = useCompanionReplies((s) => s.drafts.get(sessionId) ?? null);
  if (!draft) return null;
  const { who } = replyStrip(draft, companion.name);
  // About a whole job, from its card: "↩ Reply about" with the job's lane square and title.
  return (
    <div className="mb-2 flex min-w-0 gap-2 rounded-lg bg-text/6 py-1.5 pr-1 pl-1.5" style={companionColorVars(companion.color)} data-companion-tint data-reply-strip={draft.to.key} data-reply-route={draft.route}>
      <Bar companion />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-1.5 text-meta">
          <span className="shrink-0 font-semibold text-text">{who}</span>
          {draft.to.job && <JobLabel title={draft.to.job.title} />}
        </p>
        {draft.to.excerpt && <p className="truncate text-meta text-muted" data-reply-strip-excerpt>{draft.to.excerpt}</p>}
      </div>
      <Button variant="quiet" size="sm" iconOnly icon={<X size={13} />} aria-label="Cancel reply" kbd="escape" onMouseDown={(e) => e.preventDefault()} onClick={() => useCompanionReplies.getState().cancel(sessionId)} className="shrink-0 self-start" data-reply-cancel />
    </div>
  );
}

/** A reply you sent straight to one of its sessions: "You → Fix login redirect: …", under the quote of the update. */
export function RelayRow({ relay }: { relay: CompanionRelay }) {
  const chat = useContext(CompanionChatContext);
  return (
    <div className="flex justify-end" data-companion-relay={relay.sessionId}>
      <div className="max-w-[80%] min-w-0 rounded-xl bg-text/6 px-3 py-2">
        {relay.quoteKey && <ReplyQuote to={{ key: relay.quoteKey, who: 'companion', job: null, excerpt: relay.excerpt }} companion={chat?.companion ?? null} onJump={chat?.jump} className="mb-1.5 bg-text/6" />}
        <p className="text-ui [overflow-wrap:anywhere] text-muted select-text">
          <span className="font-semibold text-text">You</span>
          {' → '}
          <button type="button" onClick={() => useSessions.getState().select(relay.sessionId)} className="font-semibold text-text hover:underline" data-companion-relay-open>
            {relay.title}
          </button>
          {': '}
          <span className="whitespace-pre-wrap text-text">
            <LinkedText text={relay.text} />
          </span>
        </p>
      </div>
    </div>
  );
}
