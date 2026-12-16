import { AlertCircle, Check, CircleHelp, ShieldCheck, type LucideIcon } from 'lucide-react';
import { ATTENTION_LABEL, waitedText, type AttentionState } from '@seshboard/protocol/client';

/**
 * How each attention state looks (Settings › Attention), from the theme's `state-*` tokens: a tint behind the row, the
 * ink for its word, time, bar and icon square. Written out whole, so Tailwind finds every class.
 */
export const STATE_TINT: Record<AttentionState, string> = {
  question: 'bg-state-question-tint',
  permission: 'bg-state-permission-tint',
  review: 'bg-state-review-tint',
  error: 'bg-state-error-tint',
};
export const STATE_TEXT: Record<AttentionState, string> = {
  question: 'text-state-question-ink',
  permission: 'text-state-permission-ink',
  review: 'text-state-review-ink',
  error: 'text-state-error-ink',
};
export const STATE_FILL: Record<AttentionState, string> = {
  question: 'bg-state-question-ink',
  permission: 'bg-state-permission-ink',
  review: 'bg-state-review-ink',
  error: 'bg-state-error-ink',
};
export const STATE_RING: Record<AttentionState, string> = {
  question: 'ring-state-question-ink',
  permission: 'ring-state-permission-ink',
  review: 'ring-state-review-ink',
  error: 'ring-state-error-ink',
};
export const STATE_BORDER: Record<AttentionState, string> = {
  question: 'border-state-question-ink',
  permission: 'border-state-permission-ink',
  review: 'border-state-review-ink',
  error: 'border-state-error-ink',
};

/** Each state's icon: a question mark, a shield (an OK), a check (to review), an alert (an error). */
export const STATE_ICON: Record<AttentionState, LucideIcon> = { question: CircleHelp, permission: ShieldCheck, review: Check, error: AlertCircle };

/** The state's icon on a rounded square in its ink. The glyph takes the canvas colour, so it reads in both modes. */
export function StateSquare({ state, size = 22 }: { state: AttentionState; size?: number }) {
  const Icon = STATE_ICON[state];
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-md text-bg ${STATE_FILL[state]}`} style={{ width: size, height: size }} aria-hidden data-state-square={state}>
      <Icon size={Math.round(size * 0.6)} strokeWidth={2.4} aria-hidden />
    </span>
  );
}

/** The chip next to a session's title: "Question · waited 31m" in the state's colours. Without a time, the word only. */
export function AttentionChip({ state, waitedMs, className = '' }: { state: AttentionState; waitedMs: number | null; className?: string }) {
  const text = waitedMs === null ? ATTENTION_LABEL[state] : `${ATTENTION_LABEL[state]} · waited ${waitedText(waitedMs)}`;
  return (
    <span className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-ui font-semibold whitespace-nowrap ${STATE_TINT[state]} ${STATE_TEXT[state]} ${className}`} data-attention-chip={state}>
      {text}
    </span>
  );
}

/** What a waiting session does, after its title: "has a question", "needs your OK". */
export const STATE_PHRASE: Record<AttentionState, string> = { question: 'has a question', permission: 'needs your OK', review: 'is ready to review', error: 'stopped with an error' };

/** The label over a question or permission card, in the state's ink. */
export const CARD_LABEL: Record<'question' | 'permission', string> = { question: 'Question for you', permission: 'Needs your OK' };
