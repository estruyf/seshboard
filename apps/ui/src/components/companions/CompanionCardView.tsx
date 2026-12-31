import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, BellRing, Check, CheckCircle2, ChevronDown, ChevronRight, CircleHelp, Clock, FileText, GitPullRequest, Hammer, Info, ListChecks, Moon, Rocket } from 'lucide-react';
import { answersCard, buttonsAfter, choicesOn, visualOf, type CardAction, type CardActionKind, type CardChoice, type CardIcon, type CardPart, type CompanionCard, type DutyProposal, type NamedCompanion } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { openRow } from '../../state/useRemoteRows.ts';
import { toast } from '../../state/toastStore.ts';
import { Markdown } from '../transcript/Markdown.tsx';
import { VisualBlock } from '../transcript/VisualBlock.tsx';
import { Button } from '../ui/Button.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import type { AvatarCompanion } from './CompanionAvatarView.tsx';
import { DutyProposalDialog } from './CompanionDuties.tsx';

const ICONS: Record<CardIcon, typeof Info> = { overdue: Clock, pr: GitPullRequest, finished: CheckCircle2, duty: ListChecks, event: BellRing, did: Hammer, draft: FileText, warn: AlertTriangle, ci: AlertTriangle, beta: Rocket, question: CircleHelp, info: Info };

export function CardIconView({ icon, className = '' }: { icon: CardIcon; className?: string }) {
  const Icon = ICONS[icon] ?? Info;
  return <Icon size={14} aria-hidden className={`shrink-0 ${icon === 'warn' || icon === 'ci' ? 'text-warn' : icon === 'did' ? 'text-accent-ink' : 'text-muted'} ${className}`} />;
}

/** What a card needs of its companion: its id, and its name and look for its face. */
export type CardCompanion = AvatarCompanion & { id: string };

/**
 * Where a card's buttons go, for a companion on another computer (#424): its buttons to that computer, a session to
 * one there, and Review to a dialog that tries and saves the duty there. Without it, a card is this computer's.
 */
export interface CardHandlers {
  press(cardId: string, action: CardAction, item?: number): Promise<void>;
  openSession(sessionId: string): void;
  review(card: CompanionCard, action: CardAction): void;
}

const CardHandlersContext = createContext<CardHandlers | null>(null);
export const CardHandlersProvider = CardHandlersContext.Provider;

/** "08:30" or "Thu 08:30": a card's time, in the reader's words. */
const timeOf = (at: number) => {
  const d = new Date(at);
  const today = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === today.toDateString() ? time : `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
};

/** The card you pressed a button on here: its button goes, so the focus moves to what says your choice, which reads it out. */
let pressedHere: { cardId: string; at: number } | null = null;
/** Later than this, a line that is drawn again (scrolled back into view) leaves the focus alone. */
const FOCUS_WITHIN = 3_000;

/** Takes the focus once, when it shows what was just chosen here. */
function useChoiceFocus<T extends HTMLElement>(cardId: string) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (pressedHere?.cardId === cardId && Date.now() - pressedHere.at < FOCUS_WITHIN) ref.current?.focus({ preventScroll: true });
  }, [cardId]);
  return ref;
}

/** What you chose on a card, in place of the buttons that answered it. */
function Chosen({ cardId, label }: { cardId: string; label: string }) {
  const ref = useChoiceFocus<HTMLParagraphElement>(cardId);
  return (
    <p ref={ref} tabIndex={-1} className="flex min-w-0 items-center gap-1.5 text-ui text-text outline-none" data-companion-card-chosen={label}>
      <Check size={13} className="shrink-0 text-ok" aria-hidden />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="sr-only">You chose </span>
        {label}
      </span>
    </p>
  );
}

/**
 * A card's buttons, wired: links open, Open thread opens the job, Review opens the proposed duty to save, and the rest
 * go to the engine (`companions.cardAction`). The first is the main one, unless the card is done. A press shows as
 * chosen at once; when it can't be carried out, the buttons come back with the reason.
 */
export function CardButtons({ companion, card, actions: all, chosen: kept, onReview, item }: { companion: CardCompanion; card: CompanionCard; actions: readonly CardAction[]; chosen?: CardChoice | undefined; onReview?(action: CardAction): void; item?: number }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const handlers = useContext(CardHandlersContext);
  const [pressed, setPressed] = useState<CardAction | null>(null);
  // A second click can come before the first one is drawn.
  const sending = useRef(false);
  const chosen = pressed ?? kept;
  const actions = pressed ? buttonsAfter(all, pressed.kind) : all;
  const press = async (action: CardAction) => {
    if (action.kind === 'open-session' && action.arg) return handlers ? handlers.openSession(action.arg) : openRow(action.arg);
    if ((action.kind === 'review' || action.kind === 'both') && onReview) return onReview(action);
    if ((!client && !handlers) || sending.current) return;
    sending.current = true;
    pressedHere = { cardId: card.id, at: Date.now() };
    setPressed(action);
    try {
      if (handlers) await handlers.press(card.id, action, item);
      else await client!.call('companions.cardAction', { id: companion.id, cardId: card.id, action: action.kind, label: action.label, ...(item !== undefined ? { item } : {}) });
    } catch (e) {
      pressedHere = null;
      toast(`“${action.label}” did not go through: ${(e as Error).message}`);
    } finally {
      sending.current = false;
      setPressed(null);
    }
  };
  if (!actions.length && !chosen) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-companion-card-actions>
      {chosen && <Chosen key={chosen.label} cardId={card.id} label={chosen.label} />}
      {actions.map((action, i) =>
        action.kind === 'open-url' && action.arg ? (
          <a key={`${action.kind}${i}`} href={action.arg} target="_blank" rel="noreferrer" className="rounded-md px-2 py-1 text-ui text-link hover:underline" data-companion-card-action={action.kind}>
            {action.label}
          </a>
        ) : (
          <Button key={`${action.kind}${i}`} size="sm" variant={i === 0 && card.state === 'open' && action.kind !== 'later' && item === undefined ? 'primary' : 'secondary'} disabled={(pressed !== null && answersCard(action.kind)) || (card.state !== 'open' && card.kind !== 'brief')} onClick={() => void press(action)} data-companion-card-action={action.kind}>
            {action.label}
          </Button>
        ),
      )}
    </div>
  );
}

/** The frame of a card that waits for you: the ask_user card's, with its head and title. */
function Frame({ companion, card, title, children, tint }: { companion: CardCompanion; card: CompanionCard; title: ReactNode; children?: ReactNode; tint?: boolean }) {
  return (
    <section role="group" aria-label={`${companion.name}: ${typeof title === 'string' ? title : card.kind}`} className={`min-w-0 rounded-xl px-4 py-3 ${tint ? 'bg-text/5' : 'border border-border bg-card'}`} data-companion-card={card.kind} data-companion-card-id={card.id} data-companion-card-state={card.state}>
      <div className="flex items-start gap-2.5">
        <CardIconView icon={card.icon} className="mt-1" />
        <div className="min-w-0 flex-1">
          <h3 className="text-body leading-snug font-semibold text-text [overflow-wrap:anywhere]" data-companion-card-title>
            {title}
          </h3>
          {children}
        </div>
        <span className="shrink-0 text-meta text-faint">{timeOf(card.at)}</span>
      </div>
    </section>
  );
}

/** A done card folds to one muted line with what you chose, which opens to show it again. */
function Folded({ companion, card, word, children }: { companion: CardCompanion; card: CompanionCard; /** What became of it; null when its title says enough. */ word: string | null; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const chosen = choicesOn(card);
  const line = useChoiceFocus<HTMLButtonElement>(card.id);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="text-meta text-muted" data-companion-card={card.kind} data-companion-card-id={card.id} data-companion-card-state={card.state}>
      <button ref={line} type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex max-w-full min-w-0 items-center gap-2 rounded-md px-1 py-0.5 hover:bg-border/45 hover:text-text" data-companion-card-fold>
        <CompanionAvatar companion={companion} state="done" size={16} labelled={false} />
        <span className="truncate">{word ? `${word} · ${card.title}` : card.title}</span>
        {chosen && (
          <span className="flex max-w-3/5 min-w-0 shrink-0 items-center gap-1 text-text" data-companion-card-chosen={chosen}>
            <Check size={12} className="shrink-0 text-ok" aria-hidden />
            <span className="truncate">
              <span className="sr-only">You chose </span>
              {chosen}
            </span>
          </span>
        )}
        <Chevron size={12} className="shrink-0 text-faint" aria-hidden />
      </button>
      {open && <div className="mt-1 ml-7">{children}</div>}
    </div>
  );
}

/** What a card shows of a session: its whole answer, or a chart it drew. It is loaded when the card shows. */
function CardParts({ companion, card }: { companion: NamedCompanion | CardCompanion; card: CompanionCard }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [parts, setParts] = useState<CardPart[]>([]);
  useEffect(() => {
    if (!client) return;
    let live = true;
    void client.call('companions.cardParts', { id: companion.id, cardId: card.id }).then((r) => live && setParts(r.parts), () => {});
    return () => {
      live = false;
    };
  }, [client, companion.id, card.id]);
  if (!parts.length) return null;
  return (
    <div className="mt-2 flex min-w-0 flex-col gap-3 text-body text-text" data-companion-card-parts={card.answer ? 'answer' : 'visual'}>
      {parts.map((part, i) => {
        if (part.kind === 'text') return <Markdown key={i} text={part.text} html />;
        const visual = visualOf({ widget_code: part.code, title: part.title });
        return visual && <VisualBlock key={i} id={`card:${card.id}:${i}`} visual={visual} sessionId={('sessionId' in companion && companion.sessionId) || ''} />;
      })}
    </div>
  );
}

/**
 * One of a companion's cards in its chat (#424, boards 17, 18, 22): a proposed duty (Save as duty?), a change to one, an
 * event, what it did on its own, a draft, a notice, or the brief. Answered cards fold to a line.
 */
export function CompanionCardView({ companion, card }: { companion: NamedCompanion | CardCompanion; card: CompanionCard }) {
  const handlers = useContext(CardHandlersContext);
  const [reviewing, setReviewing] = useState<DutyProposal | null>(null);
  const [reviewAction, setReviewAction] = useState<CardAction | null>(null);
  const review = (action: CardAction) => {
    if (handlers) return handlers.review(card, action);
    try {
      setReviewing(JSON.parse(action.arg ?? '{}') as DutyProposal);
      setReviewAction(action);
    } catch {
      toast('That proposal can’t be read.');
    }
  };
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  // Saved from Review (or Save a new one): the card is answered.
  const reviewed = () => reviewAction && void client?.call('companions.cardAction', { id: companion.id, cardId: card.id, action: reviewAction.kind }).catch(() => {});
  // Only a companion here has a review here: one on another computer goes through `handlers.review`.
  const dialog = reviewing && isNamed(companion) && <DutyProposalDialog companion={companion} proposal={reviewing} onClose={() => setReviewing(null)} onSaved={reviewed} />;
  const body = (
    <>
      {card.line && <p className="mt-0.5 text-ui text-muted [overflow-wrap:anywhere]" data-companion-card-line>{card.line}</p>}
      {card.kind === 'change' && card.items.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-0.5" data-companion-card-changes>
          {card.items.map((item) => (
            <li key={item.title} className="text-ui text-text">
              <span className="text-muted">{item.title}: </span>
              {item.before && <s className="text-faint">{item.before}</s>} <span aria-hidden>→</span> {item.line}
            </li>
          ))}
        </ul>
      )}
      {(card.visual || card.answer) && !handlers && <CardParts companion={companion} card={card} />}
      {card.footer && <p className="mt-1 text-meta text-muted" data-companion-card-footer>{card.footer}</p>}
    </>
  );
  if (card.kind === 'brief') {
    return card.state === 'open' ? (
      <BriefMessage companion={companion} card={card} />
    ) : (
      <Folded companion={companion} card={card} word={null}>
        <BriefMessage companion={companion} card={card} folded />
      </Folded>
    );
  }
  if (card.kind === 'skipped') {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-edge px-3 py-2 text-ui text-muted" data-companion-card="skipped" data-companion-card-id={card.id} data-companion-card-state={card.state}>
        <Moon size={14} aria-hidden className="shrink-0" />
        <span className="min-w-0 flex-1">{card.title}</span>
        <CardButtons companion={companion} card={card} actions={card.state === 'open' ? card.actions : []} chosen={card.chosen} />
      </div>
    );
  }
  if (card.state !== 'open') {
    const word = card.state === 'undone' ? 'Undone' : card.state === 'discarded' ? 'Discarded' : card.kind === 'proposal' || card.kind === 'change' ? 'Answered' : 'Done';
    return (
      <Folded companion={companion} card={card} word={word}>
        <p className="text-ui text-muted">{card.line}</p>
        {(card.visual || card.answer) && !handlers && <CardParts companion={companion} card={card} />}
      </Folded>
    );
  }
  if (card.kind === 'change') {
    return (
      <Frame companion={companion} card={card} title={card.title}>
        {body}
        <div className="mt-2.5">
          <CardButtons companion={companion} card={card} actions={card.actions} chosen={card.chosen} />
        </div>
      </Frame>
    );
  }
  if (card.kind === 'proposal') {
    return (
      <>
        <Frame companion={companion} card={card} title={card.title.startsWith('You already') ? card.title : 'Save as duty?'}>
          {!card.title.startsWith('You already') && <p className="text-meta text-muted">{card.title}</p>}
          {body}
          <div className="mt-2.5">
            <CardButtons companion={companion} card={card} actions={card.actions} chosen={card.chosen} onReview={review} />
          </div>
        </Frame>
        {dialog}
      </>
    );
  }
  return (
    <Frame companion={companion} card={card} title={card.title} tint={card.kind === 'event' || card.kind === 'notice'}>
      {body}
      {(card.actions.length > 0 || card.chosen) && (
        <div className="mt-2.5">
          <CardButtons companion={companion} card={card} actions={card.actions} chosen={card.chosen} />
        </div>
      )}
    </Frame>
  );
}

/**
 * The brief (board 22): one message from the companion. Its header ("Brief · Thu 08:30 · 22k tokens"), a short opening
 * line, its cards (each with an icon, a title, a line and one or two buttons, or what you chose), and how each duty
 * went. `folded`: under its folded line, which has the header already.
 */
function BriefMessage({ companion, card, folded = false }: { companion: CardCompanion; card: CompanionCard; folded?: boolean }) {
  return (
    <section aria-label={`${companion.name}’s brief`} className="flex min-w-0 flex-col gap-2" {...(folded ? {} : { 'data-companion-card': 'brief', 'data-companion-card-id': card.id, 'data-companion-card-state': card.state })} data-companion-brief>
      {!folded && (
        <p className="text-meta text-faint" data-companion-brief-header>
          {card.title}
        </p>
      )}
      <p className="text-body text-text [overflow-wrap:anywhere]" data-companion-brief-opening>
        {card.line}
      </p>
      {card.items.length > 0 && (
        <ul role="list" className="flex flex-col gap-1.5">
          {card.items.map((item, i) => (
            <li key={`${item.title}${i}`} className="flex items-start gap-2.5 rounded-xl bg-text/5 px-3 py-2" data-companion-brief-item={item.icon}>
              <CardIconView icon={item.icon} className="mt-0.5" />
              <div className="min-w-0 flex-1">
                <p className="text-ui font-semibold text-text [overflow-wrap:anywhere]">{item.title}</p>
                {item.line && <p className="text-ui text-muted [overflow-wrap:anywhere]">{item.line}</p>}
                {(item.actions.length > 0 || item.chosen) && (
                  <div className="mt-1.5">
                    <CardButtons companion={companion} card={card} actions={item.actions} chosen={item.chosen} item={i} />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {card.footer && (
        <p className="text-meta text-muted" data-companion-brief-duties>
          {card.footer}
        </p>
      )}
    </section>
  );
}

/** A companion of this computer, with all its settings, rather than one on another computer seen through its card. */
const isNamed = (companion: NamedCompanion | CardCompanion): companion is NamedCompanion => 'instructions' in companion;
