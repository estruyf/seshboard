import { ChevronDown, ChevronUp, ImageIcon } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { AvatarState, CompanionAsk, NamedCompanion } from '@seshboard/protocol/client';
import { openCompanion, useCompanions } from '../../state/companionsStore.ts';
import { Markdown } from '../transcript/Markdown.tsx';
import { Button } from '../ui/Button.tsx';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import type { AvatarCompanion } from './CompanionAvatarView.tsx';
import { ANSWER_LINES, ASK_FACE, askLine, companionColorVars } from './companionAsk.ts';

/** A companion's look, or a plain one for a companion that was deleted since (its name stays). */
function useLook(companionId: string | null, name: string): { companion: NamedCompanion | null; look: AvatarCompanion } {
  const companion = useCompanions((s) => (companionId ? (s.companions.find((c) => c.id === companionId) ?? null) : null));
  return { companion, look: companion ?? { name, appearance: 'initial', body: 'blob', color: 'violet' } };
}

const timeOf = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Your `@Nova …` question in the session where you asked it (#424): on the right like your prompts, compact, under
 * "To Nova" and its 16px head. Not a prompt to this session's agent, so none of a prompt card's actions.
 */
export function CompanionAskRow({ ask }: { ask: CompanionAsk }) {
  const { look } = useLook(ask.companionId, ask.companionName);
  return (
    <div className="flex justify-end">
      <div className="max-w-[80%] min-w-0 rounded-xl bg-text/6 px-3 py-2" data-companion-ask={ask.id} data-companion-ask-state={ask.state}>
        <p className="mb-0.5 flex items-center gap-1.5 text-meta text-muted">
          <CompanionAvatar companion={look} state="default" size={16} labelled={false} />
          <span>To {ask.companionName}</span>
        </p>
        <p className="text-body whitespace-pre-wrap text-text select-text [overflow-wrap:anywhere]">{ask.text}</p>
        {ask.attachments > 0 && (
          <p className="mt-1 flex items-center gap-1 text-meta text-muted" data-companion-ask-attachments={ask.attachments}>
            <ImageIcon size={12} aria-hidden />
            {ask.attachments === 1 ? '1 picture' : `${ask.attachments} pictures`}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * A companion's message box (#424): its 24px face (its body's visor head, or the initial tile and status dot) in the
 * state of what it says, its name, the time and Open Nova's chat, and a box in its colour (`--companion`: a tint of it
 * on the card and a border). `text` is what it said; without it, `line` says where it stands (on it, waiting, failed,
 * stopped).
 */
export function CompanionReplyBox({ companionId, name, face, at, text, line, live = false, note = null, data }: { companionId: string | null; name: string; face: AvatarState; at: number | null; text: string | null; line: string | null; live?: boolean; /** After the name, such as "approved by you" on a relayed approval. */ note?: string | null; data?: Record<`data-${string}`, string | boolean> }) {
  const { companion, look } = useLook(companionId, name);
  return (
    <article aria-label={`${name}'s answer`} className="min-w-0 rounded-xl px-3.5 py-2.5" style={companionColorVars(look.color)} data-companion-box data-companion-box-face={face} {...data}>
      <header className="mb-1 flex min-w-0 items-center gap-2">
        <CompanionAvatar companion={look} state={face} size={24} labelled={false} loop={live && face === 'working'} />
        <span className="min-w-0 truncate text-ui font-semibold text-text">{name}</span>
        {note && <span className="min-w-0 truncate text-meta text-muted" data-companion-box-note>{note}</span>}
        {at !== null && <span className="text-meta text-faint tabular-nums">{timeOf(at)}</span>}
        {companion && (
          <Button variant="quiet" size="sm" onClick={() => void openCompanion(companion.id)} className="ml-auto shrink-0 text-link" data-companion-box-open>
            Open {name}'s chat
          </Button>
        )}
      </header>
      {text ? <FoldedAnswer text={text} /> : line && <p className="text-ui text-muted" data-companion-box-line>{line}</p>}
    </article>
  );
}

/** An answer in the transcript's markdown, folded past about 12 lines with Show all. */
function FoldedAnswer({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setLong(el.scrollHeight > ANSWER_LINES * parseFloat(getComputedStyle(el).lineHeight || '20') + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <div ref={ref} className={`text-body text-text select-text ${long && !open ? 'max-h-[12lh] overflow-hidden [mask-image:linear-gradient(to_bottom,#000_calc(100%-1lh),transparent)]' : ''}`} data-companion-box-answer>
        <Markdown text={text} />
      </div>
      {long && (
        <Button variant="quiet" size="sm" icon={open ? <ChevronUp size={13} /> : <ChevronDown size={13} />} aria-expanded={open} onClick={() => setOpen((o) => !o)} className="mt-1 -ml-1.5" data-companion-box-more>
          {open ? 'Show less' : 'Show all'}
        </Button>
      )}
    </>
  );
}

/** Your question and, right under it, the companion's box: its answer, or where it stands. */
export function CompanionAskView({ ask }: { ask: CompanionAsk }) {
  const line = askLine(ask, ask.companionName);
  return (
    <div className="flex flex-col gap-2" data-companion-ask-item={ask.id}>
      <CompanionAskRow ask={ask} />
      <CompanionReplyBox companionId={ask.companionId} name={ask.companionName} face={ASK_FACE[ask.state]} at={ask.doneAt ?? ask.at} text={line === null ? ask.answer : null} line={line} live data={{ 'data-companion-reply': ask.state }} />
      {/* Says that it answered, not the answer itself. Present from the start, so the change is heard. */}
      <span role="status" aria-live="polite" className="sr-only" data-companion-reply-status>
        {ask.state === 'answered' ? `${ask.companionName} answered` : ''}
      </span>
    </div>
  );
}
