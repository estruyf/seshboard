import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { git } from './gitChanges.ts';
import { currentGithubName, findCheckout, githubPage, githubRepo, githubRepoFromUrl, githubRepos, repoPages } from './remotes.ts';

describe('githubRepoFromUrl', () => {
  it('reads the forms git accepts for GitHub', () => {
    expect(githubRepoFromUrl('git@github.com:acme/payments.git')).toBe('acme/payments');
    expect(githubRepoFromUrl('https://github.com/Acme/Payments')).toBe('acme/payments');
    expect(githubRepoFromUrl('https://user@github.com/acme/payments.git')).toBe('acme/payments');
    expect(githubRepoFromUrl('ssh://git@github.com/acme/pay.ments.git')).toBe('acme/pay.ments');
    expect(githubRepoFromUrl('git://github.com/acme/payments/')).toBe('acme/payments');
  });

  it('ignores other hosts and paths that are not owner/name', () => {
    expect(githubRepoFromUrl('git@gitlab.com:acme/payments.git')).toBeNull();
    expect(githubRepoFromUrl('https://github.com.evil.example/acme/payments')).toBeNull();
    expect(githubRepoFromUrl('https://github.com/acme/payments/tree/main')).toBeNull();
    expect(githubRepoFromUrl('/srv/git/payments.git')).toBeNull();
  });
});

describe('findCheckout', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const repoWith = async (...remotes: string[]) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-remotes-')));
    dirs.push(dir);
    await git(dir, ['init', '-q']);
    for (const [i, url] of remotes.entries()) await git(dir, ['remote', 'add', i === 0 ? 'origin' : `r${i}`, url]);
    return dir;
  };

  it('reads every remote of a real checkout', async () => {
    const dir = await repoWith('git@github.com:me/fork.git', 'https://github.com/acme/payments.git', 'git@gitlab.com:x/y.git');
    expect(await githubRepos(dir)).toEqual(['me/fork', 'acme/payments']);
    expect(await githubRepos(tmpdir())).toEqual([]);
  });

  it('says which repository a checkout is: origin’s on GitHub, else the first on GitHub', async () => {
    expect(await githubRepo(await repoWith('git@github.com:Me/Fork.git', 'https://github.com/acme/payments.git'))).toBe('me/fork');
    expect(await githubRepo(await repoWith('git@gitlab.com:x/y.git', 'https://github.com/acme/payments.git'))).toBe('acme/payments');
    expect(await githubRepo(await repoWith('git@gitlab.com:x/y.git'))).toBeNull();
  });

  it('returns the first matching folder in the order given, ignoring case and .git', async () => {
    const plain = await repoWith();
    const fork = await repoWith('git@github.com:me/payments.git', 'git@github.com:acme/payments.git');
    const clone = await repoWith('https://github.com/acme/payments');
    expect(await findCheckout([plain, fork, clone], 'Acme/Payments.git', githubRepos, 1)).toBe(fork);
    expect(await findCheckout([plain, clone, fork], 'acme/payments')).toBe(clone);
    expect(await findCheckout([plain, '/no/such/folder'], 'acme/payments')).toBeNull();
  });

  it('links the GitHub page of a checkout, at the branch only when it tracks one there', async () => {
    const dir = await repoWith('git@github.com:Acme/Payments.git', 'https://github.com/me/fork.git');
    await git(dir, ['switch', '-q', '-c', 'feature/løgin']);
    await git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'first']);
    // Not pushed: the repository itself, on origin, keeping the case the remote was written in.
    expect(await githubPage(dir)).toEqual({ repo: 'Acme/Payments', url: 'https://github.com/Acme/Payments' });
    // Tracking a branch on the fork: that remote, at that branch.
    await git(dir, ['config', 'branch.feature/løgin.remote', 'r1']);
    await git(dir, ['config', 'branch.feature/løgin.merge', 'refs/heads/feature/løgin']);
    expect(await githubPage(dir)).toEqual({ repo: 'me/fork', url: 'https://github.com/me/fork/tree/feature/l%C3%B8gin' });
    expect(await githubPage(await repoWith('git@gitlab.com:x/y.git'))).toBeNull();
    expect(await githubPage(tmpdir())).toBeNull();
  });

  it('gives a repository’s pages: origin before upstream, the branch once it is on GitHub', async () => {
    const dir = await repoWith('https://me:ghp_secret@github.com/Me/App.git', 'git@github.com:acme/app.git');
    await git(dir, ['switch', '-q', '-c', 'main']);
    await git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'first']);
    const repo = { name: 'Me/App', url: 'https://github.com/Me/App', github: true };
    const pushed = (ref: string) => git(dir, ['update-ref', `refs/remotes/${ref}`, 'HEAD']);
    await pushed('origin/main');
    expect(await repoPages(dir)).toEqual({ repo, branch: null });
    await git(dir, ['switch', '-q', '-c', 'feat/x']);
    // Not pushed, also when it follows another branch there.
    await git(dir, ['branch', '-q', '--set-upstream-to=origin/main']);
    expect(await repoPages(dir)).toEqual({ repo, branch: null });
    await pushed('r1/feat/x');
    expect(await repoPages(dir)).toEqual({ repo, branch: { name: 'feat/x', url: 'https://github.com/acme/app/tree/feat/x' } });
    await pushed('origin/feat/x');
    expect((await repoPages(dir))?.branch?.url).toBe('https://github.com/Me/App/tree/feat/x');
    // The remote says which branch is its default one.
    await git(dir, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/feat/x']);
    expect(await repoPages(dir)).toEqual({ repo, branch: null });
    // A worktree of it is the same repository, on its own branch.
    await pushed('origin/side');
    const side = join(dir, 'side');
    await git(dir, ['worktree', 'add', '-q', '-b', 'side', side]);
    expect(await repoPages(side)).toEqual({ repo, branch: { name: 'side', url: 'https://github.com/Me/App/tree/side' } });
    await git(side, ['switch', '-q', '--detach']);
    expect(await repoPages(side)).toEqual({ repo, branch: null });
  });

  it('gives no pages without a repository, a remote or a web address', async () => {
    expect(await repoPages(tmpdir())).toBeNull();
    expect(await repoPages(await repoWith())).toBeNull();
    expect(await repoPages(await repoWith('/srv/git/app.git'))).toBeNull();
    // Another host: its repository, no branch. `insteadOf` counts.
    const lab = await repoWith('lab:group/app.git');
    await git(lab, ['config', 'url.git@gitlab.com:.insteadOf', 'lab:']);
    expect(await repoPages(lab)).toEqual({ repo: { name: 'group/app', url: 'https://gitlab.com/group/app', github: false }, branch: null });
  });
});

describe('currentGithubName', () => {
  /** A github.com that answers each path with a status and maybe a Location, and counts the asks. */
  const github = (answers: Record<string, [number, string?]>) => {
    const asked: string[] = [];
    const request = (async (url: string | URL | Request) => {
      const path = new URL(String(url)).pathname.slice(1);
      asked.push(path);
      const [status, location] = answers[path] ?? [404];
      return new Response(null, { status, headers: location ? { location } : {} });
    }) as typeof fetch;
    return { request, asked };
  };

  it('follows a renamed repository to its new name, and keeps a repository that wasn’t renamed', async () => {
    const { request } = github({ 'rename-test/old': [301, 'https://github.com/Rename-Test/New'], 'rename-test/same': [200] });
    expect(await currentGithubName('rename-test/old', request)).toBe('rename-test/new');
    expect(await currentGithubName('Rename-Test/Same', request)).toBe('rename-test/same');
  });

  it('can’t tell for a repository GitHub doesn’t show, or an odd name', async () => {
    const { request, asked } = github({});
    expect(await currentGithubName('rename-test/private', request)).toBeNull();
    expect(await currentGithubName('not a repo', request)).toBeNull();
    expect(asked).toEqual(['rename-test/private']);
  });

  it('asks once per repository, but again after a failed request', async () => {
    const { request, asked } = github({ 'rename-test/once': [200] });
    await currentGithubName('rename-test/once', request);
    await currentGithubName('rename-test/once', request);
    expect(asked).toEqual(['rename-test/once']);
    let calls = 0;
    const offline = (async () => (calls++, Promise.reject(new Error('offline')))) as typeof fetch;
    expect(await currentGithubName('rename-test/offline', offline)).toBeNull();
    expect(await currentGithubName('rename-test/offline', offline)).toBeNull();
    expect(calls).toBe(2);
  });
});
