import type { FormEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { MAX_OWN_ANSWER } from '@seshboard/protocol/client';
import { Button } from '../ui/Button.tsx';
import { FIELD } from '../ui/fieldStyles.ts';

const stopCardClick = (event: MouseEvent): void => event.stopPropagation();

/*
 * A companion's question in the job tray (#424, board 17), closed and open in place. One button covers the card (named
 * with the whole question) and opens or closes it; its choices, See where it was asked, its job's chip and the answer
 * field sit above that button as its siblings, so using one never opens or closes the card. No stores and no hooks
 * here, so tests render it.
 */

/** The answer's text as it is sent, or null while the field holds nothing. */
export const ownAnswer = (draft: string): string | null => draft.trim() || null;

export function TrayQuestionFrame({
  id,
  question,
  context,
  openThread,
  by,
  face,
  open,
  onToggle,
  choices,
  onSee,
  job,
  draft,
  onDraft,
  onOwnAnswer,
  busy,
  later,
  lane,
}: {
  /** The question's id: the hooks and the id the card's button controls. */
  id: string;
  question: string;
  context?: string | undefined;
  openThread?: (() => void) | undefined;
  /** "Nova asks · 2h". */
  by: string;
  face: ReactNode;
  open: boolean;
  onToggle(): void;
  /** Its choices and Not now. */
  choices: ReactNode;
  /** Scrolls the chat to the message it was asked in; null when the chat doesn't hold it. */
  onSee: (() => void) | null;
  /** The chip of the job it is about, or null. */
  job: ReactNode;
  /** The answer in your own words, as typed so far. */
  draft: string;
  onDraft(text: string): void;
  onOwnAnswer(text: string): void;
  busy: boolean;
  later: boolean;
  lane?: ReactNode;
}) {
  const detailId = `tray-question-${id}`;
  // Esc anywhere in the open card closes it, before it reaches the session view (which would close a thread or stop the agent).
  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>) => {
    if (!open || event.key !== 'Escape' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.querySelector<HTMLElement>('[data-job-tray-question-open]')?.focus();
    onToggle();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = ownAnswer(draft);
    if (text && !busy) onOwnAnswer(text);
  };
  return (
    // It wraps: the buttons go under the question when they don't fit beside 15rem of it.
    <li
      onKeyDown={onKeyDown}
      className="relative flex min-h-14 min-w-0 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-warn/35 bg-card p-2.5 pl-3"
      data-job-tray-question={id}
      data-job-tray-question-later={later || undefined}
      data-job-tray-question-state={open ? 'open' : 'closed'}
    >
      {lane}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={open ? detailId : undefined}
        aria-label={question}
        data-tooltip={open ? undefined : question}
        className={`absolute inset-0 cursor-pointer rounded-[10px] ${open ? '' : 'hover:bg-border/45'}`}
        data-job-tray-question-open
      />
      <span className={`pointer-events-none relative flex min-w-0 items-start gap-2 ${open ? 'basis-full' : 'flex-[1_1_15rem]'}`}>
        {face}
        <span className="flex min-w-0 flex-1 flex-col">
          {openThread ? (
            <button type="button" onClick={openThread} className="pointer-events-auto min-w-0 text-left text-ui font-semibold wrap-break-word text-text hover:underline" data-job-tray-question-text data-tooltip="Open thread">{question}</button>
          ) : (
            <span className={`min-w-0 text-ui font-semibold wrap-break-word text-text ${open ? '' : 'line-clamp-2'}`} data-job-tray-question-text>{question}</span>
          )}
          {context && <span className="text-ui wrap-break-word text-muted" data-inbox-question-context>{context}</span>}
          <span className="flex min-w-0 items-center gap-1 text-meta text-muted">
            <span className="truncate">{by}</span>
            <ChevronDown size={12} aria-hidden className={`shrink-0 text-faint ${open ? 'rotate-180' : ''}`} />
          </span>
        </span>
      </span>
      {open && (onSee || job) && (
        <span className="pointer-events-none relative flex min-w-0 basis-full flex-wrap items-center gap-1.5 pl-7" data-job-tray-question-about>
          {job && (
            <span className="pointer-events-auto flex min-w-0" onClick={stopCardClick}>
              {job}
            </span>
          )}
          {onSee && (
            <span className="pointer-events-auto flex shrink-0" onClick={stopCardClick}>
              <Button variant="quiet" size="sm" onClick={onSee} data-tooltip="Show the message it was asked in" data-job-tray-question-see>
                See where it was asked
              </Button>
            </span>
          )}
        </span>
      )}
      <span className={`pointer-events-none relative flex min-w-0 flex-wrap items-center gap-1 ${open ? 'basis-full pl-7' : 'ml-auto justify-end'}`}>
        <span className="pointer-events-auto flex min-w-0 flex-wrap items-center gap-1" onClick={stopCardClick} data-job-tray-actions>
          {choices}
        </span>
      </span>
      {open && (
        <form id={detailId} onSubmit={submit} onClick={stopCardClick} className="relative flex min-w-0 basis-full items-center gap-1 pl-7" data-job-tray-question-own>
          <input
            value={draft}
            onChange={(event) => onDraft(event.target.value)}
            maxLength={MAX_OWN_ANSWER}
            aria-label={`Answer in your own words: ${question}`}
            placeholder="Answer in your own words"
            className={`${FIELD} h-7 min-w-0 flex-1 px-2.5 text-ui`}
            data-job-tray-question-field
          />
          <Button type="submit" size="sm" disabled={busy || !ownAnswer(draft)} aria-label={`Send your answer: ${question}`} data-job-tray-question-send>
            Send
          </Button>
        </form>
      )}
    </li>
  );
}
