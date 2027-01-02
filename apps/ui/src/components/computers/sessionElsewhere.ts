import { REMOTE_FEATURE_READ_DONE, type Computer, type RemoteSession, type RemoteSessionLookup } from '@seshboard/protocol/client';

/*
 * A session that its computer's list doesn't have, opened from something that still names it (a companion's job, a link, a
 * message): where that computer says it is, and what the view says when there is no conversation to show. The list leaves
 * out Done on purpose, so "not listed" alone says nothing about why. Pure, so tests import it.
 */

export type Elsewhere =
  /** Asked, no answer yet. */
  | { kind: 'asking' }
  /** In Done there: it opens, and stays in Done. */
  | { kind: 'done'; session: RemoteSession }
  /** A pipeline run's own row in Done: it has no conversation to open. */
  | { kind: 'done-run' }
  /** There, but that computer doesn't share it with this one. */
  | { kind: 'hidden' }
  /** Deleted there. */
  | { kind: 'gone' }
  /** An older Seshboard there, which reads nothing in Done. `inDone`: its Done lists the session. */
  | { kind: 'older'; inDone: boolean }
  | { kind: 'failed'; message: string };

export function elsewhereOf(found: RemoteSessionLookup): Elsewhere {
  // Listed again since: its list comes with it, and the view follows that.
  if (found.state === 'listed') return { kind: 'asking' };
  if (found.state === 'done') return found.session ? { kind: 'done', session: found.session } : { kind: 'done-run' };
  return { kind: found.state };
}

/** What can be said without asking: a computer from before `REMOTE_FEATURE_READ_DONE` only tells what its Done lists. Null: ask it. */
export function olderElsewhere(computer: Pick<Computer, 'features'>, sessionId: string, done: readonly { id: string }[] | undefined): Elsewhere | null {
  return computer.features.includes(REMOTE_FEATURE_READ_DONE) ? null : { kind: 'older', inDone: done?.some((s) => s.id === sessionId) ?? false };
}

/** The line in place of the conversation. */
export function elsewhereLine(name: string, where: Elsewhere): string {
  switch (where.kind) {
    case 'asking':
    case 'done':
      return `Opening the session on ${name}…`;
    case 'done-run':
      return `This pipeline run is in Done on ${name}. Reopen it there to see its steps.`;
    case 'hidden':
      return `This session is still on ${name}, but ${name} doesn’t share it with this computer. Open it there.`;
    case 'gone':
      return `This session is no longer on ${name}. It was deleted there.`;
    case 'older':
      return where.inDone
        ? `This session is in Done on ${name}. Update Seshboard there to read it from here, or reopen it.`
        : `${name} no longer lists this session. It is in Done there, or deleted. Update Seshboard there to see which.`;
    case 'failed':
      return `Couldn’t open this session on ${name}: ${where.message}`;
  }
}
