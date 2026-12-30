import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { PermissionDecision, PermissionRequest } from '@seshboard/protocol/client';
import { useCompanionAnswers } from '../../state/companionAnswersStore.ts';
import { answeredLine, outcomeOf, type AnsweredQuestion } from '../../state/companionQuestions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { CardLookContext, PermissionBody, useCardTitle, Waiting, type CardLook } from '../session/PermissionCard.tsx';
import { SimpleChatContext } from '../simple/SimpleChatContext.ts';
import type { CompanionQuestionItem } from '../transcript/displayItems.ts';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { callOf } from './waiting.ts';

/** Requests whose card took focus once: a card scrolled out and back (the list is virtualised) doesn't take it again. */
const focused = new Set<string>();

/**
 * A companion's question in its own chat (#424, board 8): a card in the conversation, where it asked, with its head in
 * question eyes, the question and one line of context, then Allow and Not now (and the request's own choices). The
 * logic is the permission card's (`PermissionBody`: its answers, ⌘↵ and Esc, the feedback field); only the frame is
 * new. Answered, it folds to one line ("Allowed · 12:04") that opens to show the question again.
 */
export function CompanionQuestionView({ item, cwd }: { item: CompanionQuestionItem; cwd: string | null }) {
  if (item.pending) return <PendingCard request={item.pending} cwd={cwd} />;
  return item.answered ? <AnsweredLine answer={item.answered} /> : null;
}

/** The context line: what it changes and where, in Claude Code's or Seshboard's words. */
const contextOf = (request: PermissionRequest): string | null => request.description ?? request.decisionReason ?? null;

/** `inThread`: its card at the foot of the thread it belongs to, whose focus is the thread's (`ThreadAsk`). */
export function PendingCard({ request, cwd, inThread = false }: { request: PermissionRequest; cwd: string | null; inThread?: boolean }) {
  const companion = useCompanions((s) => s.companions.find((c) => c.sessionId === request.sessionId) ?? null);
  const name = companion?.name ?? 'Claude';
  const titleId = useId();
  const cardRef = useRef<HTMLElement>(null);
  const title = useCardTitle(request, cwd, name);
  // Simple chat has what it says about the request under Details.
  const simple = useContext(SimpleChatContext) !== null;
  const context = simple ? null : contextOf(request);
  const look = useMemo<CardLook>(
    () => ({
      inline: true,
      onAnswered: (decision: PermissionDecision) =>
        useCompanionAnswers.getState().add({ requestId: request.requestId, sessionId: request.sessionId, askedAt: request.createdAt, at: Date.now(), outcome: outcomeOf(decision, request.toolName), title, context, call: callOf(request) }),
    }),
    [request, title, context],
  );

  // Focus comes to the card when it appears only while the message box is empty and you aren't in it.
  useEffect(() => {
    if (inThread || focused.has(request.requestId)) return;
    focused.add(request.requestId);
    const card = cardRef.current;
    const session = card?.closest('[data-current-session]');
    const box = session?.querySelector<HTMLTextAreaElement>('textarea[data-composer]') ?? null;
    const active = document.activeElement;
    if (box && (active === box || box.value.trim() !== '')) return;
    if (active && active !== document.body && !card?.contains(active) && active.closest('input, textarea, [contenteditable="true"]')) return;
    card?.focus({ preventScroll: false });
  }, [request.requestId, inThread]);

  return (
    <section
      ref={cardRef}
      role="group"
      aria-label={inThread ? `${name}'s question in this thread` : `${name}'s question`}
      aria-describedby={titleId}
      tabIndex={-1}
      className="min-w-0 rounded-xl border border-border bg-card px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      data-permission-request
      data-permission-session={request.sessionId}
      data-companion-question={request.requestId}
    >
      <div className="mb-2.5 flex items-start gap-2.5">
        {companion && <CompanionAvatar companion={companion} state="question" size={24} labelled={false} />}
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="text-body leading-snug font-semibold text-text [overflow-wrap:anywhere]" data-companion-question-title>
            {title}
          </h3>
          {context && <p className="mt-0.5 text-ui text-muted [overflow-wrap:anywhere]">{context}</p>}
        </div>
        <Waiting since={request.createdAt} />
      </div>
      <CardLookContext.Provider value={look}>
        <PermissionBody request={request} cwd={cwd} titleId={titleId} cardRef={cardRef} />
      </CardLookContext.Provider>
    </section>
  );
}

/** An answered question, folded to one muted line with the head; a click shows the question again. */
export function AnsweredLine({ answer }: { answer: AnsweredQuestion }) {
  const companion = useCompanions((s) => s.companions.find((c) => c.sessionId === answer.sessionId) ?? null);
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="text-meta text-muted" data-companion-question-answered={answer.outcome}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 items-center gap-2 rounded-md px-1 py-0.5 hover:bg-border/45 hover:text-text">
        {companion && <CompanionAvatar companion={companion} state={answer.outcome === 'not-now' ? 'idle' : 'done'} size={16} labelled={false} />}
        <span className="truncate">{answeredLine(answer.outcome, answer.at)}</span>
        <Chevron size={12} className="shrink-0 text-faint" aria-hidden />
      </button>
      {open && (
        <div className="mt-1 ml-7" data-companion-question-again>
          <p className="text-ui font-semibold text-text">{answer.title}</p>
          {answer.context && <p className="text-ui text-muted">{answer.context}</p>}
        </div>
      )}
    </div>
  );
}
