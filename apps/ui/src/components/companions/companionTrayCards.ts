import type { FollowUpAction } from '@seshboard/protocol/client';
import type { ChatJob } from './companionReplyState.ts';

/*
 * The actions on a session's card in a thread (#424, board 17): its next step first (the primary button), then the
 * rest, outlined. Each has a full label for screen readers, naming the job. Pure, so tests import it.
 */

export type TrayActionKind = 'allow' | 'answer' | 'commit' | 'follow-up';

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

/**
 * A job card's own buttons by its state. The card itself opens the thread (a click anywhere on it, or Enter on it), so
 * Open thread is no button of its own:
 * - Needs you: what it needs (Allow, or Answer);
 * - In review: Commit… when it has uncommitted changes;
 * - To follow up: its pending step (Commit…, Create PR…, Open session);
 * - else none.
 */
export function trayJobActions(job: Pick<ChatJob, 'state' | 'title' | 'pending'>, ask: TrayAsk = null): TrayAction[] {
  const { title } = job;
  switch (job.state) {
    case 'needs-you':
      if (ask === 'allow') return [{ kind: 'allow', label: 'Allow', aria: `Allow what ${title} asks`, primary: true }];
      if (ask === 'answer') return [{ kind: 'answer', label: 'Answer', aria: `Answer ${title}`, primary: true }];
      return [];
    case 'review':
      return job.pending?.kind === 'uncommitted' ? [{ kind: 'commit', label: 'Commit…', aria: `Commit ${title}`, primary: false, followUp: 'commit' }] : [];
    case 'follow-up':
      if (!job.pending) return [];
      return [{ kind: 'follow-up', label: job.pending.actionLabel, aria: FOLLOW_UP_ARIA[job.pending.action](title), primary: true, followUp: job.pending.action }];
    default:
      return [];
  }
}
