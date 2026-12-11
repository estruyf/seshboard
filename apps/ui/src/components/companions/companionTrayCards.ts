import type { FollowUpAction } from '@seshboard/protocol/client';
import type { ChatJob } from './companionReplyState.ts';

/*
 * The actions on a card in the job tray (#424, board 17): its next step first (the primary button), then the rest,
 * outlined. Each has a full label for screen readers, naming the job. Pure, so tests import it.
 */

export type TrayActionKind = 'allow' | 'answer' | 'open' | 'commit' | 'follow-up';

export interface TrayAction {
  kind: TrayActionKind;
  /** The words on the button. */
  label: string;
  /** Its accessible name, with the job's title. */
  aria: string;
  primary: boolean;
  /** For `follow-up`: the app's action for the pending step. */
  followUp?: FollowUpAction;
}

/** What a job's session asks you, as the card answers it: Allow on the card, or Answer in its thread. */
export type TrayAsk = 'allow' | 'answer' | null;

const FOLLOW_UP_ARIA: Record<FollowUpAction, (title: string) => string> = {
  commit: (title) => `Commit ${title}`,
  'create-pr': (title) => `Create a pull request for ${title}`,
  open: (title) => `Open the session ${title}`,
};

const openThread = (title: string, primary: boolean): TrayAction => ({ kind: 'open', label: 'Open thread', aria: `Open the thread of ${title}`, primary });

/**
 * A job card's actions by its state:
 * - Needs you: what it needs (Allow, or Answer), then Open thread;
 * - Working and Done: Open thread;
 * - In review: Open thread, plus Commit when it has uncommitted changes;
 * - To follow up: its pending step (Commit…, Create PR…, Open session), then Open thread.
 */
export function trayJobActions(job: Pick<ChatJob, 'state' | 'title' | 'pending'>, ask: TrayAsk = null): TrayAction[] {
  const { title } = job;
  switch (job.state) {
    case 'needs-you':
      if (ask === 'allow') return [{ kind: 'allow', label: 'Allow', aria: `Allow what ${title} asks`, primary: true }, openThread(title, false)];
      if (ask === 'answer') return [{ kind: 'answer', label: 'Answer', aria: `Answer ${title}`, primary: true }, openThread(title, false)];
      return [openThread(title, true)];
    case 'review':
      return job.pending?.kind === 'uncommitted' ? [openThread(title, true), { kind: 'commit', label: 'Commit…', aria: `Commit ${title}`, primary: false, followUp: 'commit' }] : [openThread(title, true)];
    case 'follow-up':
      if (!job.pending) return [openThread(title, true)];
      return [{ kind: 'follow-up', label: job.pending.actionLabel, aria: FOLLOW_UP_ARIA[job.pending.action](title), primary: true, followUp: job.pending.action }, openThread(title, false)];
    default:
      return [openThread(title, true)];
  }
}

/** A question card's buttons: its choices (the first is the default, primary), then Not now unless it waits under Later. */
export function trayQuestionActions(question: { question: string; choices: readonly string[] }, later: boolean): Array<{ choice: string | null; label: string; aria: string; primary: boolean }> {
  const choices = question.choices.map((choice, i) => ({ choice, label: choice, aria: `${choice}: ${question.question}`, primary: i === 0 }));
  return later ? choices : [...choices, { choice: null, label: 'Not now', aria: `Not now: ${question.question}`, primary: false }];
}

/** The row height of a card in the tray, its gap included (px): `trayHeight` multiplies it. */
export const TRAY_ROW = 60;

/** How tall the fade at the bottom of the tray's list is (px): it covers the lower part of the last row in view. */
export const TRAY_FADE = 48;

/**
 * Where the tray's list is scrolled. `more` is true while something is below its bottom edge, so the fade and "+n more"
 * show only then (never at the end, never when the list fits). `below` counts the rows whose bottom is past that edge,
 * from each row's bottom in the list's content (px), so "+n more" says what is left, not what the list holds.
 */
export function trayScroll(view: { scrollTop: number; clientHeight: number; scrollHeight: number }, rowBottoms: readonly number[]): { more: boolean; below: number } {
  const edge = view.scrollTop + view.clientHeight;
  const more = view.scrollHeight - edge > 2;
  return { more, below: more ? rowBottoms.filter((bottom) => bottom > edge + 2).length : 0 };
}

/** The scroll container's mask while more is below: its content fades to transparent, so the tray's own colour shows through. */
export function trayFadeMask(more: boolean): string | undefined {
  return more ? `linear-gradient(to bottom, #000 calc(100% - ${TRAY_FADE}px), transparent)` : undefined;
}
