import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git } from '../git/gitChanges.ts';
import { isRulesetRefusal, type GhCommand } from '../git/pullRequest.ts';
import { commitAndOpen, conventionalBranch, nothingToPush, previewPush, pushIsEmpty } from './push.ts';

describe('Push helpers', () => {
  it('names a refused worktree branch after its oldest conventional commit, else chore', () => {
    expect(conventionalBranch('worktree-curious-maple', ['Tidy up', 'fix(git): keep the base', 'feat: more'])).toBe('fix/curious-maple');
    expect(conventionalBranch('worktree-curious-maple', ['feat!: drop the old API'])).toBe('feat/curious-maple');
    expect(conventionalBranch('worktree-curious-maple', ['Tidy up'])).toBe('chore/curious-maple');
    expect(conventionalBranch('feat/x', ['fix: y'])).toBeNull();
    expect(conventionalBranch('worktree-', [])).toBeNull();
  });

  it('counts a branch as empty with no commits against its base, or with nothing the remote lacks and no upstream', () => {
    expect(pushIsEmpty({ commits: [], hasUpstream: true, ahead: 0, onRemote: true })).toBe(true);
    expect(pushIsEmpty({ commits: ['dev’s own'], hasUpstream: false, ahead: 0, onRemote: false })).toBe(true);
    expect(pushIsEmpty({ commits: ['mine'], hasUpstream: false, ahead: 1, onRemote: false })).toBe(false);
    // Pushed by hand without a pull request, with or without -u: Push still opens one.
    expect(pushIsEmpty({ commits: ['mine'], hasUpstream: true, ahead: 0, onRemote: true })).toBe(false);
    expect(pushIsEmpty({ commits: ['mine'], hasUpstream: false, ahead: 0, onRemote: true })).toBe(false);
  });

  it('tells a ruleset refusal from other rejections', () => {
    expect(isRulesetRefusal('remote: error: GH013: Repository rule violations found for refs/heads/worktree-x.')).toBe(true);
    expect(isRulesetRefusal(' ! [remote rejected] worktree-x -> worktree-x (push declined due to repository rule violations)')).toBe(true);
    expect(isRulesetRefusal(' ! [rejected] feat/x -> feat/x (non-fast-forward)')).toBe(false);
  });
});

// Real pushes with hooks: slow when the whole suite runs at once.
describe('commitAndOpen', { timeout: 30_000 }, () => {
  let repo: string;
  let remote: string;
  let scratch: string;
  let gh: GhCommand;
  const run = (...args: string[]) => git(repo, args);
  const deps = () => ({ env: { HOME: process.env.HOME ?? '', PATH: process.env.PATH ?? '' }, gh, projectBase: null });
  const request = { message: 'feat: add two', title: 'Add two', body: 'Two.', draft: false };
  const remoteBranches = async () => (await git(remote, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).split('\n').filter(Boolean).sort();
  const branch = async () => (await run('branch', '--show-current')).trim();

  beforeEach(async () => {
    repo = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-push-')));
    remote = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-push-remote-')));
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-push-gh-')));
    const script = join(scratch, 'gh.mjs');
    writeFileSync(script, "process.stdout.write('https://github.com/o/r/pull/7\\n');\n");
    gh = { file: process.execPath, args: [script] };
    await git(remote, ['init', '-q', '--bare', '-b', 'main']);
    // The repositories' own hooks run, whatever hooks folder the global config names.
    await git(remote, ['config', 'core.hooksPath', join(remote, 'hooks')]);
    await run('init', '-q', '-b', 'main');
    await run('config', 'core.hooksPath', join(repo, '.git', 'hooks'));
    await run('config', 'user.email', 'test@example.com');
    await run('config', 'user.name', 'Test');
    await run('config', 'core.autocrlf', 'false');
    writeFileSync(join(repo, 'a.txt'), 'one\n');
    await run('add', '.');
    await run('commit', '-qm', 'initial');
    await run('remote', 'add', 'origin', remote);
    await run('push', '-q', '-u', 'origin', 'main');
    await run('remote', 'set-head', 'origin', 'main');
    // A run's worktree branch, as makeWorktreeFrom makes it: from main, tracking nothing.
    await run('switch', '-q', '--no-track', '-c', 'worktree-curious-maple', 'origin/main');
  });

  afterEach(() => {
    for (const dir of [repo, remote, scratch]) rmSync(dir, { recursive: true, force: true });
  });

  /** The remote refuses branch names without a conventional prefix, as GitHub's branch-name rulesets do. */
  const addRuleset = () => {
    const hook = join(remote, 'hooks', 'pre-receive');
    writeFileSync(
      hook,
      `#!/bin/sh
while read old new ref; do
  case "$ref" in
    refs/heads/main|refs/heads/feat/*|refs/heads/fix/*|refs/heads/chore/*) ;;
    *) echo "error: GH013: Repository rule violations found for $ref." >&2; exit 1 ;;
  esac
done
`,
    );
    chmodSync(hook, 0o755);
  };

  it('does nothing when the worktree has nothing to commit or push', async () => {
    addRuleset();
    expect(await nothingToPush(repo, deps())).toBe(true);
    expect((await previewPush(repo, async () => 'unused', deps())).problem).toBe('There is nothing to commit or push.');
    expect(await commitAndOpen(repo, request, deps())).toEqual({ kind: 'nothing' });
    expect(await remoteBranches()).toEqual(['main']);
  });

  it('does nothing on a branch started from another branch the remote has, with no commits of its own', async () => {
    await run('switch', '-q', 'main');
    await run('switch', '-q', '-c', 'dev');
    writeFileSync(join(repo, 'a.txt'), 'one\ndev\n');
    await run('commit', '-qam', 'dev’s own');
    await run('push', '-q', 'origin', 'dev');
    await run('switch', '-q', '--no-track', '-c', 'worktree-from-dev', 'origin/dev');
    // dev is ahead of main, but nothing here is new to the remote.
    expect(await commitAndOpen(repo, request, deps())).toEqual({ kind: 'nothing' });
    expect(await remoteBranches()).toEqual(['dev', 'main']);
  });

  it('opens the pull request for a branch the agent pushed itself without -u', async () => {
    writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n');
    await run('commit', '-qam', 'feat: add two');
    await run('push', '-q', 'origin', 'HEAD');
    expect(await nothingToPush(repo, deps())).toBe(false);
    expect(await commitAndOpen(repo, request, deps())).toMatchObject({ kind: 'pushed', pr: { number: 7 } });
  });

  it('keeps the new name and says so when it was pushed but gh then failed', async () => {
    addRuleset();
    writeFileSync(join(scratch, 'gh.mjs'), "process.stderr.write('something broke\\n'); process.exit(1);\n");
    writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n');
    await expect(commitAndOpen(repo, request, deps())).rejects.toThrow("The remote's rules refused worktree-curious-maple, so it was pushed as feat/curious-maple.");
    expect(await branch()).toBe('feat/curious-maple');
    expect(await remoteBranches()).toEqual(['feat/curious-maple', 'main']);
  });

  it('pushes worktree-* as it is when the remote takes it', async () => {
    writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n');
    expect(await nothingToPush(repo, deps())).toBe(false);
    expect(await commitAndOpen(repo, request, deps())).toEqual({ kind: 'pushed', pr: { number: 7, url: 'https://github.com/o/r/pull/7' }, renamed: null });
    expect(await remoteBranches()).toEqual(['main', 'worktree-curious-maple']);
  });

  it('renames a worktree-* branch the remote’s rules refuse, and pushes it again', async () => {
    addRuleset();
    writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n');
    const outcome = await commitAndOpen(repo, request, deps());
    expect(outcome).toEqual({ kind: 'pushed', pr: { number: 7, url: 'https://github.com/o/r/pull/7' }, renamed: { from: 'worktree-curious-maple', to: 'feat/curious-maple' } });
    expect(await branch()).toBe('feat/curious-maple');
    expect(await remoteBranches()).toEqual(['feat/curious-maple', 'main']);
    expect((await run('rev-parse', '--abbrev-ref', '@{upstream}')).trim()).toBe('origin/feat/curious-maple');
  });

  it('gives the branch its old name back when the new name is refused too', async () => {
    addRuleset();
    // Only main is allowed now.
    writeFileSync(join(remote, 'hooks', 'pre-receive'), '#!/bin/sh\necho "error: GH013: Repository rule violations found." >&2\nexit 1\n');
    writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n');
    await expect(commitAndOpen(repo, request, deps())).rejects.toThrow(/GH013|rule violations|rejected/);
    expect(await branch()).toBe('worktree-curious-maple');
    expect(await remoteBranches()).toEqual(['main']);
  });

  it('never renames a branch that is not a worktree branch', async () => {
    addRuleset();
    await run('branch', '-m', 'mine');
    writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n');
    await expect(commitAndOpen(repo, request, deps())).rejects.toThrow();
    expect(await branch()).toBe('mine');
  });
});
