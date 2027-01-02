import { REMOTE_FEATURE_READ_DONE, type RemoteSessionLookup } from '@seshboard/protocol/remote-client';

/*
 * A session the phone's list doesn't have: in Done on its computer, or gone. The list leaves Done out on purpose, so the view asks
 * that computer (`session.lookup`) instead of guessing. Pure, with tests.
 */

/** Whether this computer opens a session its list doesn't have. One before `REMOTE_FEATURE_READ_DONE` reads none in Done. */
export const readsDone = (features: readonly string[]): boolean => features.includes(REMOTE_FEATURE_READ_DONE);

/** Whether a companion's session opens here: one in the list, or one in Done on a computer that reads those. Not one on another computer. */
export const opensJob = (job: { listed: boolean; where: string | null; cantSend?: string | null | undefined }, features: readonly string[]): boolean => job.listed || (!job.where && job.cantSend !== 'gone' && readsDone(features));

/** What the view says in place of the conversation; null while there is nothing to say (it opens, or it isn't known yet). */
export function notHereLine(found: RemoteSessionLookup['state'] | null, features: readonly string[], computer: string | null): string | null {
  const name = computer ?? 'your computer';
  if (!readsDone(features)) return `This session isn’t in the list of ${name}. It is in Done there, or deleted. Update Seshboard there to see which.`;
  if (found === 'gone') return `This session is no longer on ${name}. It was deleted there.`;
  if (found === 'hidden') return `This session is still on ${name}, but ${name} doesn’t share it with this phone.`;
  return null;
}
