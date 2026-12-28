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

/** Each session's, by its row: a lost answer still counts after you looked at another session. */
const commits = new Map<string, StagedCommits>();
export function commitsOf(rowId: string): StagedCommits {
  const own = commits.get(rowId) ?? stagedCommits();
  commits.set(rowId, own);
  return own;
}
/** The session went on under another id (/clear). */
export function moveCommits(from: string, to: string): void {
  const own = commits.get(from);
  if (!own) return;
  commits.delete(from);
  commits.set(to, own);
}

/** Keeps Commit behind the files being staged there, which it would else pass: it would find nothing staged and take every change. */
export function stagesFirst() {
  const running = new Set<Promise<unknown>>();
  let stale = false;
  return {
    stage<T>(answer: Promise<T>): Promise<T> {
      stale = true;
      running.add(answer);
      const done = () => void running.delete(answer);
      answer.then(done, done);
      return answer;
    },
    /** The list came in; each stage asks for it again once it is done. */
    listed: () => void (stale = running.size > 0),
    /** Waits for them, and says whether the list on screen is from before. Rejects when one failed: what you picked isn't staged. */
    async settled(): Promise<boolean> {
      const before = stale;
      // Again for a file ticked meanwhile.
      while (running.size)
        await Promise.all(running).catch((error: Error) => {
          throw new Error(`Nothing is committed, as the files could not be staged: ${error.message}`);
        });
      return before || stale;
    },
  };
}

type Files = ReadonlyArray<{ staged?: boolean }>;
/**
 * Commit there: `shown` is the list an open panel keeps up to date. Without it (the catch-up's Commit) the list is read
 * first. An older Seshboard there doesn't know `staged` and commits everything, or `branch` and commits on any. `left`: how many changed files there are
 * after it, null when that isn't known. Only a new list says so, as this one doesn't tell that part of a file is staged.
 */
export async function commitListed<T extends { ok: boolean }>(computer: Access, commitStaged: StagedCommits, shown: { files: Files; branch: string | null } | null, read: () => Promise<{ files: Files; branch: string | null }>, commit: (params: { staged?: boolean; branch: string | null }) => Promise<T>): Promise<{ result: T; left: number | null }> {
  const { files, branch } = shown ?? (await read());
  const result = await commitStaged(files.map((f) => ({ staged: f.staged ?? false })), (staged) => commit({ ...(knowsStaged(computer) ? { staged } : {}), branch }));
  return { result, left: result.ok ? await read().then((list) => list.files.length, () => null) : null };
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

/** How many files Commit takes there. */
export const commitCount = (computer: Access, files: Files): number => (knowsStaged(computer) && files.filter((f) => f.staged).length) || files.length;

/** What Commit takes there, under the message. */
export function commitNote(computer: Access, files: Files = []): string {
  const { name } = computer;
  if (!knowsStaged(computer)) return `Commits every change on ${name}. It doesn’t push.`;
  const count = commitCount(computer, files);
  if (count < files.length) return `Commits only what is staged on ${name}: ${count} of ${files.length} files. It doesn’t push.`;
  return `Commits what is staged on ${name}, or every change when nothing is. It doesn’t push.`;
}

/** Why files can't be staged and reverted there from here; null when they can, or while it isn't connected. */
export function whyNoEdits(computer: Access): string | null {
  const { name } = computer;
  if (computer.state !== 'connected' || editsChanges(computer)) return null;
  return knowsStaged(computer) ? `To stage or revert files here, give this computer Full access on ${name}, in Settings › Remote.` : `Update Seshboard on ${name} to stage or revert files here.`;
}
