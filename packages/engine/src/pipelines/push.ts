import type { PushPreview, WorktreeStatus } from '@seshboard/protocol';
import { commitContext } from '../git/commitMessage.ts';
import { git, GitError, stageForCommit, worktreeStatus } from '../git/gitChanges.ts';
import { createPullRequest, draftRefusal, firstUsefulLine, isRulesetRefusal, PrFailure, readPrDraft, type GhCommand } from '../git/pullRequest.ts';

export interface PushDeps {
  env: Record<string, string>;
  gh: GhCommand;
  /** The project's base branch for pull requests, when it has one set. */
  projectBase: string | null;
}

/**
 * What Push shows before it runs: Haiku's commit message from the diff (as Ask Claude to commit writes it), how many
 * files go in it, and the branch and base. `write` asks Haiku; a run with nothing to commit but commits to push still
 * pushes them, without a message.
 */
export async function previewPush(cwd: string, write: (input: NonNullable<Awaited<ReturnType<typeof commitContext>>>) => Promise<string | null>, deps: PushDeps): Promise<PushPreview> {
  let status: WorktreeStatus;
  try {
    status = await worktreeStatus(cwd);
  } catch {
    return { message: '', files: 0, branch: null, base: null, problem: 'This folder isn’t a git repository.' };
  }
  const refusal = draftRefusal(status);
  const draft = refusal ? null : await readPrDraft(status, { projectBase: deps.projectBase }).catch(() => null);
  const base = draft?.base ?? status.baseBranch;
  const context = await commitContext(cwd).catch(() => null);
  if (!context && (draft ? pushIsEmpty({ ...draft, onRemote: await onRemote(cwd, draft) }) : status.ahead === 0)) return { message: '', files: 0, branch: status.branch, base, problem: 'There is nothing to commit or push.' };
  const message = context ? ((await write(context).catch(() => null)) ?? '') : '';
  return { message, files: context ? status.uncommitted : 0, branch: status.branch, base, problem: refusal?.message ?? null };
}

/**
 * The checkout as Push sees it: branch, last commit and what changed. A preview written for another stamp is out of
 * date (a step committed, switched branch or changed files after it was written).
 */
export async function checkoutStamp(cwd: string): Promise<string> {
  const [head, branch, changes] = await Promise.all([
    git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD'], { allowExitCodes: [1, 128] }),
    git(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowExitCodes: [1, 128] }),
    git(cwd, ['status', '--porcelain=v1', '--untracked-files=all']),
  ]);
  return [head.trim(), branch.trim(), changes].join('\n');
}

/**
 * Whether a branch has nothing for a pull request: no commits against its base, or no commit the remote doesn't have
 * while the remote has no branch of that name (a run's worktree branch that nothing was committed on: the work was
 * done somewhere else). A branch pushed by hand, with or without an upstream, still gets its pull request.
 */
export function pushIsEmpty(draft: { commits: readonly string[]; hasUpstream: boolean; ahead: number; onRemote: boolean }): boolean {
  return draft.commits.length === 0 || (!draft.hasUpstream && !draft.onRemote && draft.ahead === 0);
}

/** Whether the remote, as the last fetch or push saw it, has a branch of this name. */
async function onRemote(cwd: string, draft: { remote: string; branch: string }): Promise<boolean> {
  const out = await git(cwd, ['rev-parse', '--verify', '--quiet', `refs/remotes/${draft.remote}/${draft.branch}^{commit}`], { allowExitCodes: [1, 128] }).catch(() => '');
  return out.trim() !== '';
}

/** Whether Push would have nothing to do in `cwd`: no files to commit and nothing to push. */
export async function nothingToPush(cwd: string, deps: Pick<PushDeps, 'projectBase'>): Promise<boolean> {
  const status = await worktreeStatus(cwd).catch(() => null);
  if (!status || status.uncommitted > 0 || draftRefusal(status)) return false;
  const draft = await readPrDraft(status, { projectBase: deps.projectBase }).catch(() => null);
  return draft !== null && pushIsEmpty({ ...draft, onRemote: await onRemote(cwd, draft) });
}

const CONVENTIONAL_TYPE = /^(feat|fix|chore|docs|refactor|perf|test|build|ci|style|revert)(\([^)]*\))?!?:/i;

/**
 * The name a `worktree-<name>` branch gets when the remote's rules refuse it: `<type>/<name>`, with the type of the
 * oldest commit that has one (`feat: …` gives `feat/`), else `chore/`. Null for any other branch.
 */
export function conventionalBranch(branch: string, commits: readonly string[]): string | null {
  const name = branch.startsWith('worktree-') ? branch.slice('worktree-'.length) : '';
  if (!name) return null;
  const type = commits.map((subject) => CONVENTIONAL_TYPE.exec(subject.trim())?.[1]?.toLowerCase()).find(Boolean) ?? 'chore';
  return `${type}/${name}`;
}

/** What Push did: nothing (nothing to commit or push), or pushed, with the pull request and the branch's new name. */
export type PushOutcome = { kind: 'nothing' } | { kind: 'pushed'; pr: { number: number; url: string } | null; renamed: { from: string; to: string } | null };

/**
 * Commits everything with `message` (when there is anything to commit), pushes, and opens the pull request. With
 * nothing to commit or push it does nothing. When the remote's rules (a branch-name ruleset) refuse a run's
 * `worktree-*` branch that was never pushed, the branch is renamed to a conventional name and pushed again; if that
 * push fails too, it gets its old name back.
 */
export async function commitAndOpen(cwd: string, request: { message: string; title: string; body: string; draft: boolean }, deps: PushDeps): Promise<PushOutcome> {
  const files = await stageForCommit(cwd);
  if (files > 0) {
    if (!request.message.trim()) throw new Error('Write a commit message first.');
    try {
      // Commit hooks can run tests: give them time.
      await git(cwd, ['commit', '-m', request.message.trim()], { env: deps.env, timeout: 10 * 60_000 });
    } catch (error) {
      throw new Error(`The commit failed: ${firstUsefulLine(error instanceof GitError ? error.message : String(error))}`);
    }
  }
  const status = await worktreeStatus(cwd);
  const refusal = draftRefusal(status);
  if (refusal) throw new Error(refusal.message);
  const draft = await readPrDraft(status, { projectBase: deps.projectBase });
  if (pushIsEmpty({ ...draft, onRemote: await onRemote(cwd, draft) })) return { kind: 'nothing' };
  const open = async (at: WorktreeStatus) => {
    const result = await createPullRequest(at, { title: request.title, body: request.body, base: draft.base, draft: request.draft, web: false }, { env: deps.env, gh: deps.gh, onStep: () => {} });
    return 'pr' in result ? { number: result.pr.number, url: result.pr.url } : null;
  };
  const plain = (error: unknown) => (error instanceof PrFailure ? new Error(error.error.message) : error);
  try {
    return { kind: 'pushed', pr: await open(status), renamed: null };
  } catch (error) {
    const from = status.branch!;
    const to = error instanceof PrFailure && isRulesetRefusal(error.error.output ?? '') && !status.upstream ? conventionalBranch(from, draft.commits) : null;
    if (!to) throw plain(error);
    try {
      await git(cwd, ['branch', '-m', from, to]);
    } catch (renameError) {
      throw new Error(`The remote's rules refused ${from}, and it couldn't be renamed to ${to}: ${firstUsefulLine(renameError instanceof GitError ? renameError.message : String(renameError))}`);
    }
    try {
      return { kind: 'pushed', pr: await open(await worktreeStatus(cwd)), renamed: { from, to } };
    } catch (retryError) {
      // Pushed, but no pull request (gh failed): the remote has the new name, so it stays.
      const pushed = (await worktreeStatus(cwd).catch(() => null))?.upstream;
      if (!pushed) await git(cwd, ['branch', '-m', to, from]).catch(() => '');
      const reason = plain(retryError);
      if (pushed && reason instanceof Error) throw new Error(`The remote's rules refused ${from}, so it was pushed as ${to}. ${reason.message}`);
      throw reason;
    }
  }
}
