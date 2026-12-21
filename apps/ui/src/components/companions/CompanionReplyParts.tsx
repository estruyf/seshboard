import { createContext, useContext } from 'react';
import { X } from 'lucide-react';
import { otherProviderOf, PROVIDER_NAMES, type CompanionRelay, type CompanionReply, type NamedCompanion, type ReplyTarget } from '@seshboard/protocol/client';
import { useSessions } from '../../state/sessionsStore.ts';
import { DetailedChatContext } from '../detailed/DetailedChatContext.ts';
import { useFlatMessage } from '../transcript/flatMessage.ts';
import { LinkedText } from '../transcript/LinkedText.tsx';
import { Button } from '../ui/Button.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import type { AvatarCompanion } from './CompanionAvatarView.tsx';
import { companionColorVars } from './companionAsk.ts';

/*
 * The pieces of replies in a companion's chat (#424, board 10) and in Simple chat: the quote on a reply, the strip over
 * the box while you write one, and the row of a reply sent straight to a session. The companion's colour only goes on the quote's bar.
 */

/** What the chat's items need from the session view, while it shows a companion's chat. */
export interface CompanionChatValue {
  companion: NamedCompanion;
  /** The chat's session. */
  sessionId: string;
  /** Scrolls to an item and flashes it. */
  jump(key: string): void;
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
function Bar({ companion, onAccent }: { companion: boolean; onAccent: boolean }) {
  return <span aria-hidden className={`w-[3px] shrink-0 self-stretch rounded-full ${companion ? '' : onAccent ? 'bg-on-accent/50' : 'bg-faint'}`} style={companion ? { background: 'var(--companion)' } : undefined} data-reply-bar={companion ? 'companion' : 'you'} />;
}

/**
 * The quote at the top of a reply: the bar, whose message it is (with the companion's head) and its job, then one
 * line of it. A link: it jumps to the message and flashes it. `agent`: who answers where there is no companion.
 * `onAccent`: inside your bubble in Simple chat, in the colours that read there, with up to two lines.
 */
export function ReplyQuote({ to, companion, agent = 'The companion', onJump, onAccent = false, className = '' }: { to: ReplyTarget; companion: AvatarCompanion | null; agent?: string; onJump?: ((key: string) => void) | undefined; onAccent?: boolean; className?: string }) {
  const theirs = to.who === 'companion';
  const name = theirs ? (companion?.name ?? agent) : 'You';
  const body = (
    <>
      <Bar companion={theirs && !!companion} onAccent={onAccent} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5 text-meta">
          {theirs && companion && <SmallHead companion={companion} />}
          <span className={`font-semibold ${to.job ? 'shrink-0' : 'min-w-0 truncate'} ${onAccent ? '' : 'text-text'}`}>{name}</span>
          {to.job && <JobLabel title={to.job.title} />}
        </span>
        {to.excerpt && <span className={`text-meta ${onAccent ? 'line-clamp-2 [overflow-wrap:anywhere]' : 'block truncate text-muted'}`}>{to.excerpt}</span>}
      </span>
    </>
  );
  const look = `flex w-full min-w-0 gap-2 rounded-lg py-1.5 pr-2.5 pl-1.5 text-left select-none ${onAccent ? 'bg-on-accent/10' : 'bg-text/6'} ${className}`;
  const style = companion ? companionColorVars(companion.color) : undefined;
  if (!onJump) {
    return (
      <span className={look} style={style} data-companion-tint data-reply-quote={to.key ?? undefined}>
        {body}
      </span>
    );
  }
  return (
    <button type="button" onClick={() => to.key !== null && onJump(to.key)} className={`${look} ${onAccent ? 'hover:bg-on-accent/15' : 'hover:bg-text/10'}`} style={style} aria-label={`Go to ${theirs ? `${name}'s` : 'your'} message: ${to.excerpt}`} data-companion-tint data-reply-quote={to.key ?? undefined}>
      {body}
    </button>
  );
}

/** Over the text in the message box: the message you reply to, and × (or Esc) to write a plain message after all. */
export function ReplyStrip({ to, companion, agent, onJump, onCancel }: { to: ReplyTarget; companion: AvatarCompanion | null; agent: string; onJump: ((key: string) => void) | undefined; onCancel(): void }) {
  return (
    <div className="mb-2 flex min-w-0 items-center gap-1.5" role="group" aria-label={`Replying to ${to.who === 'you' ? 'yourself' : (companion?.name ?? agent)}`} data-reply-strip={to.key ?? undefined}>
      <ReplyQuote to={to} companion={companion} agent={agent} onJump={onJump} className="flex-1" />
      <Button variant="quiet" size="sm" iconOnly icon={<X size={13} aria-hidden />} kbd="Esc" aria-label="Cancel reply" onClick={onCancel} className="shrink-0" data-reply-cancel />
    </div>
  );
}

/** Your reply: the quote, then what you wrote (in `children`). Read from the prompt, so its head never shows. */
export function ReplyQuoteOf({ reply, sessionId }: { reply: CompanionReply; sessionId: string }) {
  const chat = useContext(CompanionChatContext);
  const companion = chat?.companion ?? null;
  const detailed = useContext(DetailedChatContext);
  // A plain session, replied to in Simple chat: its agent's name.
  const provider = useSessions((s) => (chat ? null : otherProviderOf(s.sessions.get(sessionId) ?? {})));
  // In its thread the message it answers is at the top already.
  if (reply.to.key === null || detailed?.model.asks.threads.has(reply.to.key)) return null;
  return <ReplyQuote to={chat ? { ...reply.to, job: null } : reply.to} companion={companion} agent={PROVIDER_NAMES[provider ?? 'claude']} onJump={chat && chat.sessionId === sessionId ? chat.jump : undefined} className="mb-2" />;
}

/** A reply you sent straight to one of its sessions: "You → Fix login redirect: …", under the quote of the update. */
export function RelayRow({ relay }: { relay: CompanionRelay }) {
  const chat = useContext(CompanionChatContext);
  const flat = useFlatMessage();
  return (
    <div className={flat ? '' : 'flex justify-end'} data-companion-relay={relay.sessionId}>
      <div className={flat ? 'min-w-0' : 'max-w-[80%] min-w-0 rounded-xl bg-text/6 px-3 py-2'}>
        {relay.quoteKey && <ReplyQuote to={{ key: relay.quoteKey, who: 'companion', job: null, excerpt: relay.excerpt }} companion={chat?.companion ?? null} onJump={chat?.jump} className="mb-1.5 bg-text/6" />}
        <p className="text-ui [overflow-wrap:anywhere] text-muted select-text">
          {/* In Detailed your name is over it already. */}
          {!flat && <span className="font-semibold text-text">You</span>}
          {flat ? '→ ' : ' → '}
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
