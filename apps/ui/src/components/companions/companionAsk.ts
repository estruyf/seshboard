import { COMPANION_COLORS, type AvatarState, type CompanionAsk, type CompanionColor, type CompanionAskState } from '@seshboard/protocol/client';
import type { CSSProperties } from 'react';

/*
 * `@Nova …` in a session (#424): the rules the question row and the companion's message box share. Pure, so tests
 * import it.
 */

/** The face its message box shows: done eyes for an answer, error eyes when it failed, working while it works. */
export const ASK_FACE: Record<CompanionAskState, AvatarState> = { waiting: 'working', working: 'working', answered: 'done', failed: 'error', stopped: 'idle' };

/** What the box says while there is no answer to show (null: the answer is the content). */
export function askLine(ask: Pick<CompanionAsk, 'state' | 'answer' | 'error'>, name: string): string | null {
  switch (ask.state) {
    case 'waiting':
      return `${name} will get to it after its current turn`;
    case 'working':
      return `${name} is on it…`;
    case 'failed':
      return `${name} couldn't answer: ${ask.error ?? 'something went wrong.'}`;
    case 'stopped':
      return `${name} stopped before answering.`;
    case 'answered':
      return ask.answer?.trim() ? null : `${name} finished without an answer.`;
  }
}

/**
 * The companion colour on its message box, as CSS variables: its light and dark values, which styles.css picks from by
 * the mode (`--companion`), so switching it needs no render. Tint and border are mixed from it there.
 */
export function companionColorVars(color: CompanionColor): CSSProperties {
  const { light, dark } = COMPANION_COLORS[color];
  return { '--companion-light': light, '--companion-dark': dark } as CSSProperties;
}

/** Lines of an answer shown before Show all. */
export const ANSWER_LINES = 12;
