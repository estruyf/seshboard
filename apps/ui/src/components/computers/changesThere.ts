import { REMOTE_FEATURE_CHANGES_EDIT, type Computer } from '@seshboard/protocol/client';

type Access = Pick<Computer, 'name' | 'state' | 'access' | 'features'>;

/** A computer that knows about staged files: it says which are, and Commit there takes only those (#551). */
export const knowsStaged = (computer: Access): boolean => computer.features.includes(REMOTE_FEATURE_CHANGES_EDIT);

/** A computer where files of a session's Changes can be staged and reverted from here now. */
export const editsChanges = (computer: Access): boolean => computer.state === 'connected' && computer.access === 'full' && knowsStaged(computer);

/** The errors that say no commit ran: it was refused, or never sent. After any other one it may have gone through. */
const REFUSED = new Set(['SESSION_BUSY', 'NOT_FOUND', 'NOT_A_REPO', 'CHANGED', 'FORBIDDEN', 'UNAVAILABLE', 'INVALID_PARAMS']);

/**
 * Tells each commit there whether staged files were seen (`changes.commit`'s `staged`). After one whose answer never
 * came, the next is of staged files only, whatever the list says: that one may have gone through, and pressing Commit
 * again must not take the rest. Also when none were seen, as the list doesn't say that part of a file is staged.
 */
export function stagedCommits() {
  let unsure = false;
  return async <T>(files: ReadonlyArray<{ staged: boolean }>, commit: (staged: boolean) => Promise<T>): Promise<T> => {
    const before = unsure;
    const staged = before || files.some((f) => f.staged);
    unsure = true;
    try {
      const result = await commit(staged);
      unsure = false;
      return result;
    } catch (error) {
      const { code = '' } = error as { code?: string };
      if (REFUSED.has(code)) unsure = before;
      // The git button's Commit: it looked, and said so.
      if (code === 'NOTHING_TO_COMMIT') unsure = false;
      throw error;
    }
  };
}
export type StagedCommits = ReturnType<typeof stagedCommits>;

type Files = ReadonlyArray<{ staged?: boolean }>;
/**
 * Commit there: `shown` is the list an open panel keeps up to date. Without it (the catch-up's Commit) the list is read
 * first. An older Seshboard there doesn't know `staged` and commits everything, or `branch` and commits on any.
 */
export async function commitListed<T>(computer: Access, commitStaged: StagedCommits, shown: { files: Files; branch: string | null } | null, read: () => Promise<{ files: Files; branch: string | null }>, commit: (params: { staged?: boolean; branch: string | null }) => Promise<T>): Promise<T> {
  const { files, branch } = shown ?? (await read());
  return commitStaged(files.map((f) => ({ staged: f.staged ?? false })), (staged) => commit({ ...(knowsStaged(computer) ? { staged } : {}), branch }));
}

/** Passes on only the newest question's answer, so a slow one never comes over what was asked after it. */
export function newestAnswer() {
  let asked = 0;
  return {
    /** The one on its way doesn't count any more. */
    drop: () => void asked++,
    ask: <T>(answer: Promise<T>, got: (result: T) => void, failed: (error: Error) => void): void => {
      const mine = ++asked;
      void answer.then(
        (result) => mine === asked && got(result),
        (error: Error) => mine === asked && failed(error),
      );
    },
  };
}

/** What Commit takes there, under the message. */
export const commitNote = (computer: Access): string =>
  knowsStaged(computer) ? `Commits what is staged on ${computer.name}, or every change when nothing is. It doesn’t push.` : `Commits every change on ${computer.name}. It doesn’t push.`;
