import type { Contract, EventPayload, ParamsOf, PrProgress, RemoteContract, ResultOf, RpcClient } from '@seshboard/protocol/client';
import { remoteRowId, type RemoteRef } from '../../state/remoteSelection.ts';
import type { StagedCommits } from '../computers/changesThere.ts';
import { callComputer, onComputerEvent } from '../computers/callComputer.ts';

/** A session on another computer whose git button works from here (#551): git and gh run there, with their logins there. */
export interface GitThere extends RemoteRef {
  /** That computer's name. */
  name: string;
  /** It takes these requests now. While it is away the button and the dialog keep what they show. */
  ready: boolean;
  /** Its message box; null when it has none (a read-only session). */
  draftKey: string | null;
  /** Shared with its Changes: a commit whose answer never came there counts for this button's too. */
  commits: StagedCommits;
  /** Opens a localhost page of that computer (`openPageThere`): on this one, `show`ing the address would open something else. False for any other link. */
  openPage(url: string, show: (url: string) => void): boolean;
}

type GitMethod = Extract<keyof RemoteContract['requests'], `git.${string}`>;

/** What the git button and Create pull request ask, for a session here or on another computer. */
export interface GitCalls {
  call<M extends GitMethod>(method: M, params: Omit<ParamsOf<RemoteContract, M>, 'sessionId'>): Promise<ResultOf<RemoteContract, M>>;
  /** How a pull request being created goes. */
  onPr(listener: (progress: PrProgress) => void): () => void;
  /** The id this window has for a terminal one of the calls started. */
  terminal(id: string): string;
}

export const gitThere = (client: RpcClient<Contract>, { computerId, sessionId }: RemoteRef): GitCalls => ({
  call: (method, params) => callComputer(client, computerId, method, { ...params, sessionId } as never),
  onPr: (listener) => onComputerEvent(client, computerId, 'git.pr', listener as (payload: EventPayload<RemoteContract, 'git.pr'>) => void),
  terminal: (id) => remoteRowId({ computerId, sessionId: id }),
});

/** The same for a session here: that contract's requests are the app's own, which also take the folder and the project's base. */
export const gitHere = (client: RpcClient<Contract>, sessionId: string, cwd: string, projectBase: string | null): GitCalls => ({
  call: async (method, params) => {
    // Its `readOnly` is the session's origin, which the button follows here (`useReadOnlyFork`).
    if (method === 'git.status') return { status: await client.call('worktree.status', { cwd }), readOnly: false } as never;
    return (await client.call(method, { ...params, sessionId, cwd, projectBase } as never)) as never;
  },
  onPr: (listener) => client.on('git.pr', listener),
  terminal: (id) => id,
});

/** Whether checks read after a push still count: theirs is the pull request open now, not the one when it was asked. */
export const checksOfNow = (of: number | null, asked: number | null, open: number | null): boolean => (of ?? asked) === open;

/** Opens an address git or gh gave, with `show`: one on that computer's localhost never as this computer's own. */
export const openFrom = (there: Pick<GitThere, 'openPage'> | undefined, url: string, show: (url: string) => void): void => void (there?.openPage(url, show) || show(url));

/** An error that only says no answer came: what was asked may have been done all the same. */
export const lostAnswer = (error: unknown): boolean => ['DISCONNECTED', 'TIMEOUT'].includes((error as { code?: string } | null)?.code ?? '');
/** What to say about a git step (`push on Studio Mac`) that ended in an error. A `change` without an answer may have been made, so that is not called a failure. */
export const failedText = (what: string, error: unknown, change = true): string =>
  change && lostAnswer(error)
    ? `Asked to ${what}, but no answer came. It may have gone through, so look before you try again.`
    : `Couldn't ${what}: ${error instanceof Error ? error.message : String(error)}`;

/**
 * Whether what the button shows stays when its status couldn't be read. A computer that isn't reached takes nothing away,
 * nor a dialog you are writing in. Git itself saying no does, as for a session here: mostly the folder is gone, or no
 * repository any more. So does a session without a folder.
 */
export const keepsStatus = (error: unknown, there: boolean): boolean => there && !['GIT_FAILED', 'NOT_FOUND'].includes((error as { code?: string } | null)?.code ?? '');
