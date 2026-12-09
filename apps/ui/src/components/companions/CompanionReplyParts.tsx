import { createContext, useContext, useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, Copy, CornerUpLeft, MessageSquareReply, X } from 'lucide-react';
import { replyExcerpt, type CompanionRelay, type CompanionReply, type NamedCompanion, type ReplyTarget, type SessionUpdateView } from '@seshboard/protocol/client';
import { useCompanionReplies } from '../../state/companionReplyStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { Button } from '../ui/Button.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { useFlash } from '../ui/useFlash.ts';
import type { RenderItem } from '../transcript/displayItems.ts';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { CompanionHead } from './CompanionHead.tsx';
import { companionColorVars } from './companionAsk.ts';
import { toolNamesOf, toolSummary, type ChatRow } from './companionChatLayout.ts';
import { replyStrip, type ReplyRoute } from './companionReplyState.ts';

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
  reply(key: string, route?: ReplyRoute): void;
  /** Scrolls to an item and flashes it. */
  jump(key: string): void;
  /** The item the keys highlight. */
  highlighted: string | null;
  /** Where an item sits in the chat (board 11): its side, its head, its day separator. */
  rowOf(key: string): ChatRow | null;
  /** The run of tool calls the companion is on now: it shows unfolded. */
  activeKey: string | null;
}

export const CompanionChatContext = createContext<CompanionChatValue | null>(null);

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
  // A message about a job that quotes nothing (sent from its thread): only which job.
  if (to.key === null) {
    return to.job ? (
      <span className={`flex min-w-0 items-center gap-1.5 text-meta text-muted ${className}`} data-reply-about={to.job.sessionId}>
        About <JobLabel title={to.job.title} />
      </span>
    ) : null;
  }
  const key = to.key;
  const theirs = to.who === 'companion';
  const name = theirs ? (companion?.name ?? 'The companion') : 'You';
  // Light: a 3px bar (the companion's colour for its messages, grey for yours), whose it is, and one line of it.
  const body = (
    <>
      <Bar companion={theirs && !!companion} />
      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-meta">
        <span className="shrink-0 font-semibold text-text">{name}</span>
        {to.job && <JobLabel title={to.job.title} />}
        {to.excerpt && <span className="min-w-0 truncate text-muted">· {to.excerpt}</span>}
      </span>
    </>
  );
  const look = `flex w-full min-w-0 gap-2 rounded-md py-0.5 pr-2 text-left ${className}`;
  const style = companion ? companionColorVars(companion.color) : undefined;
  if (!onJump) {
    return (
      <span className={look} style={style} data-companion-tint data-reply-quote={to.key}>
        {body}
      </span>
    );
  }
  return (
    <button type="button" onClick={() => onJump(key)} className={`${look} hover:bg-text/6`} style={style} aria-label={`Go to ${theirs ? `${name}'s` : 'your'} message: ${to.excerpt}`} data-companion-tint data-reply-quote={to.key}>
      {body}
    </button>
  );
}

/** Your reply: the quote, then what you wrote (in `children`). Read from the prompt, so its head never shows. */
export function ReplyQuoteOf({ reply, sessionId }: { reply: CompanionReply; sessionId: string }) {
  const chat = useContext(CompanionChatContext);
  const companion = chat?.companion ?? null;
  return <ReplyQuote to={reply.to} companion={companion} onJump={chat && chat.sessionId === sessionId ? chat.jump : undefined} className="mb-2" />;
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

/** Reply (R), and on a session update Reply in session and Open session, then Copy: at the item's top right. */
function ReplyToolbar({ itemKey, update, text }: { itemKey: string; update: string | null; text: string }) {
  const chat = useContext(CompanionChatContext)!;
  return (
    <div role="toolbar" aria-label="Actions for this message" className={`absolute -top-3 right-2 z-10 flex items-center gap-0.5 rounded-md border border-border bg-card px-0.5 shadow-sm ${REVEAL}`} data-reply-toolbar>
      <Button variant="quiet" size="sm" iconOnly icon={<CornerUpLeft size={13} />} aria-label="Reply" shortcut="companion.reply" onClick={() => chat.reply(itemKey)} data-reply-button />
      {update && (
        <>
          <Button variant="quiet" size="sm" iconOnly icon={<MessageSquareReply size={13} />} aria-label="Reply in session" onClick={() => chat.reply(itemKey, 'session')} data-reply-in-session />
          <Button variant="quiet" size="sm" iconOnly icon={<ArrowUpRight size={13} />} aria-label="Open session" onClick={() => useSessions.getState().select(update)} data-reply-open-session={update} />
        </>
      )}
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

const timeOf = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/** A day separator in the chat: "Today", "Yesterday", a date. */
function DaySeparator({ label }: { label: string }) {
  return (
    <p className="pt-1 pb-3 text-center text-meta text-muted" data-chat-day={label}>
      {label}
    </p>
  );
}

/** The companion's tool calls in a turn, folded to one grey line ("Checked the computers · show"); open, the usual rows. */
function ToolFold({ names, open: startOpen, children }: { names: readonly string[]; open: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  const shown = open || startOpen;
  return (
    <div data-companion-tools={toolSummary(names)}>
      <p className="text-meta text-muted">
        {toolSummary(names)} ·{' '}
        <button type="button" onClick={() => setOpen(!shown)} aria-expanded={shown} className="underline decoration-faint underline-offset-2 hover:text-text" data-companion-tools-toggle>
          {shown ? 'hide' : 'show'}
        </button>
      </p>
      {shown && <div className="mt-1">{children}</div>}
    </div>
  );
}

/**
 * An item of a companion's chat (#424, boards 10 and 11), laid out like a messaging app: the companion's on the left
 * under its 28px head (on the first of a run, with its name, the job tag and the time), yours on the right, session
 * updates as cards under its column, a day separator on the first of each day. With what replies add: the hover
 * toolbar, the highlight the keys move, and on its answer to one of your replies a quote of that reply.
 */
export function CompanionItemFrame({ item, replyable, toolbar, update, text, children }: { item: RenderItem; replyable: boolean; toolbar: boolean; update: string | null; text: string; children: ReactNode }) {
  const chat = useContext(CompanionChatContext)!;
  const answer = item.kind === 'text' ? chat.answerOf(item.key) : null;
  const job = chat.jobOf(item.key);
  const row = chat.rowOf(item.key);
  const highlighted = chat.highlighted === item.key;
  const side = row?.side ?? 'companion';
  const body = (
    <div className={`group/reply-frame relative rounded-xl ${highlighted ? 'ring-2 ring-accent-ink/60 ring-offset-2 ring-offset-bg' : ''}`} data-reply-target={replyable ? item.key : undefined} data-reply-highlighted={highlighted || undefined} data-reply-job-of={job ?? undefined} data-chat-side={side}>
      {answer && (
        <div className="mb-1.5" data-reply-answer={answer.replyKey}>
          <ReplyQuote to={{ key: answer.replyKey, who: 'you', job: null, excerpt: replyExcerpt(answer.reply.text) }} companion={chat.companion} onJump={chat.jump} />
        </div>
      )}
      {replyable && toolbar && <ReplyToolbar itemKey={item.key} update={update} text={text} />}
      {item.kind === 'activity' ? (
        <ToolFold names={toolNamesOf(item)} open={chat.activeKey === item.key}>
          {children}
        </ToolFold>
      ) : (
        children
      )}
    </div>
  );
  return (
    <>
      {row?.day && <DaySeparator label={row.day} />}
      {side === 'companion' ? (
        <div className="flex min-w-0 gap-3">
          <span className="w-7 shrink-0" aria-hidden>
            {row?.head && <CompanionHead companion={chat.companion} state="default" px={28} from={32} />}
          </span>
          <div className="min-w-0 flex-1">
            {row?.head && (
              <p className="mb-1 flex min-w-0 items-center gap-2 text-meta" data-chat-head>
                <span className="shrink-0 text-ui font-semibold text-text">{chat.companion.name}</span>
                {row.job && <JobLabel title={chat.titleOf(row.job)} />}
                {row.at !== null && <span className="shrink-0 text-faint tabular-nums">{timeOf(row.at)}</span>}
              </p>
            )}
            {body}
          </div>
        </div>
      ) : side === 'update' ? (
        <div className="pl-10">{body}</div>
      ) : (
        body
      )}
    </>
  );
}

const UPDATE_WORD: Record<SessionUpdateView['end'], { word: string; tone: string }> = {
  finished: { word: 'Finished', tone: 'text-ok' },
  failed: { word: 'Failed', tone: 'text-error' },
  waiting: { word: 'Waits for you', tone: 'text-warn' },
};

/** A session update in a companion's chat: a compact card with its project, title and state, and one line of it. */
export function CompanionUpdateCard({ update }: { update: SessionUpdateView }) {
  const chat = useContext(CompanionChatContext);
  const root = chat?.companion.started.find((s) => s.sessionId === update.sessionId)?.projectRoot ?? null;
  const project = useProjects((s) => (root ? s.projects.get(root) : undefined));
  const state = UPDATE_WORD[update.end];
  const line = update.lines.join(' ');
  return (
    <div className="min-w-0 rounded-xl bg-text/6 px-3 py-2" data-session-update={update.sessionId} data-update-end={update.end}>
      <div className="flex min-w-0 items-center gap-2">
        {root && <ProjectIcon project={project} root={root} size={16} />}
        <button type="button" className="min-w-0 flex-1 truncate text-left text-ui font-semibold text-text hover:underline" onClick={() => useSessions.getState().select(update.sessionId)} data-update-open={update.sessionId}>
          {update.title}
        </button>
        <span className={`shrink-0 text-meta font-medium ${state.tone}`}>{state.word}</span>
      </div>
      {line && <p className="mt-0.5 truncate text-meta text-muted select-text">{line}</p>}
    </div>
  );
}

/** The strip on top of the message box while you reply: the bar, who and which job, the excerpt, where it goes, and ×. */
export function ReplyStrip({ sessionId, companion }: { sessionId: string; companion: NamedCompanion }) {
  const draft = useCompanionReplies((s) => s.drafts.get(sessionId) ?? null);
  if (!draft) return null;
  const { who } = replyStrip(draft, companion.name);
  return (
    <div className="mb-2 flex min-w-0 gap-2 rounded-lg bg-text/6 py-1.5 pr-1 pl-1.5" style={companionColorVars(companion.color)} data-companion-tint data-reply-strip={draft.to.key} data-reply-route={draft.route}>
      <Bar companion />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-1.5 text-meta">
          <span className="shrink-0 font-semibold text-text">{who}</span>
          {draft.to.job && <JobLabel title={draft.to.job.title} />}
        </p>
        {draft.to.excerpt && <p className="truncate text-meta text-muted" data-reply-strip-excerpt>{draft.to.excerpt}</p>}
        {draft.update && draft.to.job && (
          <SegmentedControl<ReplyRoute>
            mode="radio"
            size="sm"
            label="Send the reply"
            className="mt-1.5"
            value={draft.route}
            onChange={(route) => useCompanionReplies.getState().setRoute(sessionId, route)}
            segments={[
              { value: 'companion', label: `To ${companion.name}`, data: { 'data-reply-route-option': 'companion' } },
              { value: 'session', label: 'To the session', tooltip: `Straight to ${draft.to.job.title}, as your message there`, data: { 'data-reply-route-option': 'session' } },
            ]}
          />
        )}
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
        <ReplyQuote to={{ key: relay.quoteKey, who: 'companion', job: null, excerpt: relay.excerpt }} companion={chat?.companion ?? null} onJump={chat?.jump} className="mb-1.5 bg-text/6" />
        <p className="text-ui [overflow-wrap:anywhere] text-muted select-text">
          <span className="font-semibold text-text">You</span>
          {' → '}
          <button type="button" onClick={() => useSessions.getState().select(relay.sessionId)} className="font-semibold text-text hover:underline" data-companion-relay-open>
            {relay.title}
          </button>
          {': '}
          <span className="whitespace-pre-wrap text-text">{relay.text}</span>
        </p>
      </div>
    </div>
  );
}
