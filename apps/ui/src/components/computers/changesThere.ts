import { REMOTE_FEATURE_CHANGES_EDIT, type Computer } from '@seshboard/protocol/client';

type Access = Pick<Computer, 'name' | 'state' | 'access' | 'features'>;

/** A computer that knows about staged files: it says which are, and Commit there takes only those (#551). */
export const knowsStaged = (computer: Access): boolean => computer.features.includes(REMOTE_FEATURE_CHANGES_EDIT);

/** A computer where files of a session's Changes can be staged and reverted from here now. */
export const editsChanges = (computer: Access): boolean => computer.state === 'connected' && computer.access === 'full' && knowsStaged(computer);

/** What Commit takes there, under the message. */
export const commitNote = (computer: Access): string =>
  knowsStaged(computer) ? `Commits what is staged on ${computer.name}, or every change when nothing is. It doesn’t push.` : `Commits every change on ${computer.name}. It doesn’t push.`;
