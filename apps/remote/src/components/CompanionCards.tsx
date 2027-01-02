import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Lightbulb, Moon } from 'lucide-react';
import { answersCard, buttonsAfter, choicesOn, type RemoteCardAction, type RemoteCompanionCard, type RemoteDuty, type RemoteDutyRun } from '@seshboard/protocol/remote-client';
import { onlyLater, phoneButtons, phoneCards, proposalOf, tryHeader, tryLine, type PhoneProposal } from '../lib/companionCards.ts';
import type { Client as MaybeClient } from './Connected.tsx';

/** A connected client: the components here show only once the phone is connected. */
type Client = NonNullable<MaybeClient>;
import { SwitchLook } from './Notifications.tsx';
import { Sheet } from './Sheet.tsx';
import { toast } from './Toasts.tsx';
import { Button } from './ui.tsx';

/*
 * A companion's cards on the phone (#424, board 23): its brief as its cards, a proposed duty or a change with Review
 * and Just once, what it did on its own with Undo, and drafts. The duty sheet tries and saves a proposal; the only
 * other setting the phone changes is a duty's On/Off.
 */

/** Loads a companion's cards and follows their changes, while `on`. */
export function usePhoneCards(client: MaybeClient, companionId: string | null, on: boolean): RemoteCompanionCard[] {
  const [cards, setCards] = useState<RemoteCompanionCard[]>([]);
  useEffect(() => {
    if (!client || !companionId || !on) return;
    let live = true;
    // An older computer has no `companion.cards`: nothing to show.
    void client.call('companion.cards', { id: companionId }).then((r) => live && setCards(r.cards), () => {});
    const off = client.on('companion.cards', (event) => event.id === companionId && setCards(event.cards));
    return () => {
      live = false;
      off();
    };
  }, [client, companionId, on]);
  return cards;
}

/**
 * On a phone, a companion's suggestions and cards folded into one line over its messages (`phoneWaitingLine`). A tap
 * opens them under it, in a part that scrolls by itself, and another folds them again.
 */
export function PhoneWaitingFold({ name, line, children }: { name: string; line: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="border-b border-border px-3" data-remote-companion-fold={open ? 'open' : 'folded'}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`From ${name}: ${line}`} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left text-ui active:bg-selected" data-remote-companion-fold-toggle>
        <Lightbulb className="size-4 shrink-0 text-link" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-text">{line}</span>
        <ChevronDown className={`size-4 shrink-0 text-faint transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div id={id} className="flex max-h-[55vh] flex-col gap-2 overflow-y-auto overscroll-contain pb-3">
          {children}
        </div>
      )}
    </div>
  );
}

/** The cards in a companion's chat, newest first: its brief from today, and what waits for you. */
export function PhoneCompanionCards({ client, companionId, name, cards, onOpenSession }: { client: Client; companionId: string; name: string; cards: readonly RemoteCompanionCard[]; onOpenSession?: (id: string) => void }) {
  const shown = phoneCards(cards, Date.now(), Boolean(onOpenSession));
  if (!shown.length) return null;
  return (
    <section aria-label={`${name}'s cards`} className="flex flex-col gap-2" data-remote-companion-cards={shown.length}>
      {shown.map((card) => (
        <PhoneCompanionCard key={card.id} client={client} companionId={companionId} card={card} onOpenSession={onOpenSession} />
      ))}
    </section>
  );
}

/** One of its cards with its buttons, and the duty sheet its Review opens. */
export function PhoneCompanionCard({ client, companionId, card, onOpenSession }: { client: Client; companionId: string; card: RemoteCompanionCard; onOpenSession?: ((id: string) => void) | undefined }) {
  const [review, setReview] = useState<{ proposal: PhoneProposal; action: RemoteCardAction } | null>(null);
  return (
    <>
      <PhoneCard client={client} companionId={companionId} card={card} onOpenSession={onOpenSession} onReview={(action) => {
        const proposal = proposalOf(action);
        if (proposal) setReview({ proposal, action });
      }} />
      {review && <PhoneDutySheet client={client} companionId={companionId} proposal={review.proposal} onClose={() => setReview(null)} onSaved={() => void client.call('companion.cardAction', { id: companionId, cardId: card.id, action: review.action.kind === 'update' ? 'review' : (review.action.kind as 'review' | 'both') }).catch(() => {})} />}
    </>
  );
}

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
    <p ref={ref} tabIndex={-1} className="flex min-h-9 min-w-0 items-center gap-1.5 text-body outline-none" data-remote-card-chosen={label}>
      <Check className="size-4 shrink-0 text-ok" aria-hidden />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="sr-only">You chose </span>
        {label}
      </span>
    </p>
  );
}

/**
 * A card's buttons: links open, a session opens, Review opens the duty sheet, the rest go to the computer. A press shows
 * as chosen at once; when it can't be carried out, the buttons come back with the reason.
 */
function Buttons({ client, companionId, card, actions: all, chosen: kept, item, onOpenSession, onReview }: { client: Client; companionId: string; card: RemoteCompanionCard; actions: readonly RemoteCardAction[]; chosen?: RemoteCompanionCard['chosen']; item?: number; onOpenSession?: (id: string) => void; onReview: (action: RemoteCardAction) => void }) {
  const [pressed, setPressed] = useState<RemoteCardAction | null>(null);
  // A second tap can come before the first one is drawn.
  const sending = useRef(false);
  const chosen = pressed ?? kept;
  const left = pressed ? buttonsAfter(all, pressed.kind) : all;
  // A companion's own app has no sessions to open.
  // Later alone puts nothing off: such a card is in its place in the chat, and only says what it says.
  const actions = item === undefined && card.kind !== 'skipped' && onlyLater(left, Boolean(onOpenSession)) ? [] : onOpenSession ? left : left.filter((action) => action.kind !== 'open-session');
  if (!actions.length && !chosen) return null;
  const press = async (action: RemoteCardAction) => {
    if (action.kind === 'open-session' && action.arg) return onOpenSession?.(action.arg);
    if (action.kind === 'review' || action.kind === 'both') return onReview(action);
    if (sending.current) return;
    sending.current = true;
    pressedHere = { cardId: card.id, at: Date.now() };
    setPressed(action);
    try {
      // The words tell two buttons that send a message apart; the phone has its own for some others (`phoneButtons`).
      await client.call('companion.cardAction', { id: companionId, cardId: card.id, action: action.kind as 'later', ...(action.kind === 'message' ? { label: action.label } : {}), ...(item !== undefined ? { item } : {}) });
    } catch (e) {
      pressedHere = null;
      toast(`“${action.label}” did not go through: ${(e as Error).message}`, { tone: 'error' });
    } finally {
      sending.current = false;
      setPressed(null);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      {chosen && <Chosen key={chosen.label} cardId={card.id} label={chosen.label} />}
      {actions.map((action, i) =>
        action.kind === 'open-url' && action.arg && /^https?:\/\//.test(action.arg) ? (
          <a key={`${action.kind}${i}`} href={action.arg} target="_blank" rel="noreferrer" className="flex min-h-10 items-center rounded-lg px-3 text-body text-link active:bg-selected" data-remote-card-action={action.kind}>
            {action.label}
          </a>
        ) : (
          <Button key={`${action.kind}${i}`} size="md" variant={i === 0 && item === undefined ? 'primary' : 'secondary'} disabled={pressed !== null && answersCard(action.kind)} onClick={() => void press(action)} data-remote-card-action={action.kind}>
            {action.label}
          </Button>
        ),
      )}
    </div>
  );
}

/** A done card as one quiet line in its place in the chat, with what you chose; a tap shows the card again. */
function DoneLine({ card, children }: { card: RemoteCompanionCard; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const chosen = choicesOn(card);
  const line = useChoiceFocus<HTMLButtonElement>(card.id);
  return (
    <div className="min-w-0 text-meta text-muted" data-remote-card={card.kind} data-remote-card-state={card.state}>
      <button ref={line} type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={open ? id : undefined} className="-mx-1 flex min-h-11 max-w-full min-w-0 items-center gap-2 rounded-lg px-1 text-left active:bg-selected pointer-fine:min-h-7" data-remote-card-fold>
        <span className="truncate">{card.title}</span>
        {chosen && (
          <span className="flex max-w-3/5 min-w-0 shrink-0 items-center gap-1 text-text" data-remote-card-chosen={chosen}>
            <Check className="size-3.5 shrink-0 text-ok" aria-hidden />
            <span className="truncate">
              <span className="sr-only">You chose </span>
              {chosen}
            </span>
          </span>
        )}
        <ChevronDown className={`size-3.5 shrink-0 text-faint transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div id={id} className="pb-1 text-text">
          {children}
        </div>
      )}
    </div>
  );
}

/** A card: whole while it is open, a line once it is done. A skipped brief is a line already. */
function PhoneCard(props: CardProps) {
  const { card } = props;
  if (card.state === 'open' || card.kind === 'skipped') return <WholeCard {...props} />;
  return (
    <DoneLine card={card}>
      <WholeCard {...props} />
    </DoneLine>
  );
}

interface CardProps {
  client: Client;
  companionId: string;
  card: RemoteCompanionCard;
  onOpenSession?: (id: string) => void;
  onReview: (action: RemoteCardAction) => void;
}

function WholeCard({ client, companionId, card, onOpenSession, onReview }: CardProps) {
  if (card.kind === 'brief') {
    return (
      <article className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3" {...(card.state === 'open' ? { 'data-remote-card': 'brief' } : {})}>
        {card.state === 'open' && <p className="text-meta text-faint">{card.title}</p>}
        <p className="text-body [overflow-wrap:anywhere]">{card.line}</p>
        {card.items.map((item, i) => (
          <div key={`${item.title}${i}`} className="rounded-lg bg-text/5 px-3 py-2" data-remote-brief-item={item.icon}>
            <p className="text-body font-semibold [overflow-wrap:anywhere]">{item.title}</p>
            {item.line && <p className="text-meta text-muted [overflow-wrap:anywhere]">{item.line}</p>}
            <Buttons client={client} companionId={companionId} card={card} actions={item.actions} chosen={item.chosen} item={i} onOpenSession={onOpenSession} onReview={onReview} />
          </div>
        ))}
        {card.footer && <p className="text-meta text-muted">{card.footer}</p>}
      </article>
    );
  }
  if (card.kind === 'skipped') {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border px-3 py-2 text-meta text-muted" data-remote-card="skipped">
        <Moon className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">{card.title}</span>
        <Buttons client={client} companionId={companionId} card={card} actions={phoneButtons(card)} chosen={card.chosen} onOpenSession={onOpenSession} onReview={onReview} />
      </div>
    );
  }
  const title = card.kind === 'proposal' && !card.title.startsWith('You already') ? 'Save as duty?' : card.title;
  return (
    <article className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-3" {...(card.state === 'open' ? { 'data-remote-card': card.kind } : {})}>
      {card.kind === 'proposal' && title === 'Save as duty?' && <p className="text-meta text-muted">{card.title}</p>}
      <p className="text-body font-semibold [overflow-wrap:anywhere]">{title}</p>
      {card.line && <p className="text-meta text-muted [overflow-wrap:anywhere]">{card.line}</p>}
      {card.kind === 'change' &&
        card.items.map((item) => (
          <p key={item.title} className="text-meta">
            <span className="text-muted">{item.title}: </span>
            {item.before && <s className="text-faint">{item.before}</s>} → {item.line}
          </p>
        ))}
      {card.footer && <p className="text-meta text-muted">{card.footer}</p>}
      <Buttons client={client} companionId={companionId} card={card} actions={phoneButtons(card)} chosen={card.chosen} onOpenSession={onOpenSession} onReview={onReview} />
    </article>
  );
}

/** Longer than the 10 minutes a try gets on the computer, after its sources are tested, so its own words say what went wrong. */
const TRY_CALL = { timeoutMs: 720_000 };

/** The duty sheet: the proposal, Try it now with what you would get, and Save. */
export function PhoneDutySheet({ client, companionId, proposal, onClose, onSaved }: { client: Client; companionId: string; proposal: PhoneProposal; onClose: () => void; onSaved: () => void }) {
  const [run, setRun] = useState<RemoteDutyRun | null>(null);
  const [busy, setBusy] = useState<'try' | 'save' | null>(null);
  const tryIt = async () => {
    if (busy) return;
    setBusy('try');
    try {
      setRun((await client.call('companion.tryDuty', { id: companionId, proposal: proposal.raw }, TRY_CALL)).run);
    } catch (e) {
      toast(`Could not try it: ${(e as Error).message}`, { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const save = async () => {
    if (busy) return;
    setBusy('save');
    try {
      await client.call('companion.saveDuty', { id: companionId, proposal: proposal.raw });
      toast(`Saved ${proposal.name}`);
      onSaved();
      onClose();
    } catch (e) {
      toast(`Could not save it: ${(e as Error).message}`, { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const result = run ? tryLine(run) : null;
  return (
    <Sheet
      title="New duty"
      subtitle={proposal.name}
      onClose={onClose}
      hook="companion-duty"
      footer={
        <div className="grid grid-cols-2 gap-2">
          <Button size="lg" variant={run ? 'secondary' : 'primary'} disabled={busy !== null} aria-busy={busy === 'try' || undefined} onClick={() => void tryIt()} data-remote-duty-try>
            {busy === 'try' ? 'Trying…' : run ? 'Try again' : 'Try it now'}
          </Button>
          <Button size="lg" variant={run ? 'primary' : 'secondary'} disabled={busy !== null} aria-busy={busy === 'save' || undefined} onClick={() => void save()} data-remote-duty-save>
            {busy === 'save' ? 'Saving…' : 'Save'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 pt-1">
        <p className="text-body [overflow-wrap:anywhere]">“{proposal.sentence}”</p>
        <p className="text-meta text-muted">Outcome: {proposal.outcome === 'tell' ? 'Tell me' : proposal.outcome === 'draft' ? 'Draft for me' : 'Do it'}. Change the rest on the computer.</p>
        {run && result && (
          <div className="flex flex-col gap-1.5 rounded-xl border border-dashed border-border p-3" data-remote-duty-try-box={run.result}>
            <p className="text-meta text-muted">{tryHeader(run)}</p>
            {result.title && <p className="text-body font-semibold">{result.title}</p>}
            <p className="text-meta text-muted">{result.line}</p>
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** Its duties in its activity sheet: each with its status and an On/Off switch, the one setting the phone changes. */
export function PhoneDuties({ client, companionId }: { client: Client; companionId: string }) {
  const [duties, setDuties] = useState<RemoteDuty[] | null>(null);
  const load = () => void client.call('companion.duties', { id: companionId }).then((r) => setDuties(r.duties), () => setDuties(null));
  useEffect(load, [client, companionId]);
  if (!duties?.length) return null;
  const toggle = async (duty: RemoteDuty) => {
    try {
      await client.call('companion.dutyOn', { id: companionId, dutyId: duty.id, on: !duty.on });
      load();
    } catch (e) {
      toast(`Could not change it: ${(e as Error).message}`, { tone: 'error' });
    }
  };
  return (
    <section aria-label="Duties" className="flex flex-col" data-remote-duties={duties.length}>
      <p className="px-1 pb-1 text-meta font-semibold text-muted">Duties</p>
      {duties.map((duty) => (
        <button key={duty.id} type="button" role="switch" aria-checked={duty.on} onClick={() => void toggle(duty)} className="flex min-h-12 w-full items-center gap-3 rounded-lg px-1 py-2 text-left active:bg-selected" data-remote-duty={duty.id}>
          <span className="min-w-0 flex-1">
            <span className="block text-body">{duty.name}</span>
            <span className="block text-meta text-muted">
              {duty.when} · {duty.status}
            </span>
          </span>
          <SwitchLook checked={duty.on} />
        </button>
      ))}
    </section>
  );
}
