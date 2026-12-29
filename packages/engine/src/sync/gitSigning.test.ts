import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git as runGit } from '../git/gitChanges.ts';
import { GitBackend, gitProblem, SIGNING_HELP, unsignedCommits, type ClashResolver, type GitRunner } from './backends.ts';

/**
 * The sync's commits follow the person's own signing setup, and a repository that wants signed commits (GitHub's
 * "Commits must have verified signatures" ruleset) gets them: real git, a throwaway SSH signing key, and a bare
 * repository whose pre-receive hook refuses unsigned commits with GitHub's own words.
 */

const GH013 = [
  'remote: error: GH013: Repository rule violations found for refs/heads/main.',
  'remote: Review all repository rules at https://github.com/acme/sync/rules?ref=refs%2Fheads%2Fmain',
  'remote: ',
  'remote: - Commits must have verified signatures.',
  'remote:   Found 1 violation:',
  'remote: ',
  'remote:   5c9253d80fd8978a5ef87fe517857c31add14c3d',
  'remote: ',
  'To github.com:acme/sync.git',
  ' ! [remote rejected] main -> main (push declined due to repository rule violations)',
  "error: failed to push some refs to 'github.com:acme/sync.git'",
].join('\n');

describe('the words for a refused push', () => {
  it('says to set up signing when the repository wants signed commits, and marks it as a signing problem', () => {
    expect(gitProblem(new Error(GH013))).toEqual({ offline: false, signIn: false, signing: true, message: SIGNING_HELP });
    expect(SIGNING_HELP).toMatch(/commit\.gpgsign/);
    expect(SIGNING_HELP).toMatch(/signing key/);
  });

  it('names another rule, without calling it a signing problem', () => {
    const text = ['remote: error: GH013: Repository rule violations found for refs/heads/main.', 'remote: - Changes must be made through a pull request.', ' ! [remote rejected] main -> main (push declined due to repository rule violations)'].join('\n');
    expect(gitProblem(new Error(text))).toMatchObject({ signing: false, signIn: false, offline: false, message: expect.stringContaining('Changes must be made through a pull request.') });
  });

  it('tells a commit that couldn’t be signed', () => {
    expect(gitProblem(new Error('error: gpg failed to sign the data\nfatal: failed to write commit object'))).toMatchObject({ signing: true, message: expect.stringMatching(/couldn’t sign/) });
    expect(gitProblem(new Error('error: 1Password: failed to fill whole buffer\n\nfatal: failed to write commit object'))).toMatchObject({ signing: true });
  });
});

describe('counting unsigned commits', () => {
  it('reads the gpgsig header, not a line of the message', () => {
    const raw = [
      'commit aaa\ntree t\nauthor A <a> 1 +0000\ncommitter A <a> 1 +0000\ngpgsig -----BEGIN SSH SIGNATURE-----\n U1NIU0lH\n -----END SSH SIGNATURE-----\n\n    signed\n',
      'commit bbb\ntree t\nauthor A <a> 1 +0000\ncommitter A <a> 1 +0000\n\n    unsigned\n    gpgsig in the message\n',
      'commit ccc\ntree t\nauthor A <a> 1 +0000\ncommitter A <a> 1 +0000\ngpgsig-sha256 -----BEGIN PGP SIGNATURE-----\n x\n\n    sha256 signed\n',
    ].join('\n');
    expect(unsignedCommits(raw)).toBe(1);
    expect(unsignedCommits('')).toBe(0);
  });
});

const hasSshKeygen = (() => {
  try {
    execFileSync('ssh-keygen', ['-?'], { stdio: 'ignore' });
    return true;
  } catch (error) {
    // `-?` exits non-zero with its usage; only a missing program is ENOENT.
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
})();

/** Real Git that signs and pushes: 2-5s here, past the 5s default on a busy computer. Windows as in syncService.test.ts. */
const GIT = { timeout: process.platform === 'win32' ? 180_000 : 60_000 };

describe.skipIf(!hasSshKeygen)('signed sync commits', GIT, () => {
  let dir: string;
  let saved: Record<string, string | undefined>;
  const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  /** The clone's own value of a setting; '' when it has none (git exits 1). */
  const localConfig = (cwd: string, key: string) => {
    try {
      return gitIn(cwd, 'config', '--local', '--get-all', key).trim();
    } catch {
      return '';
    }
  };
  const keep: ClashResolver = (_path, _upstream, mine) => ({ text: mine, extra: [] });

  /** The person's Git config: signing on or off, with a throwaway SSH key. */
  const userConfig = (signs: boolean) => {
    const lines = ['[user]', '\tname = Pat Doe', '\temail = pat@example.com', `\tsigningkey = ${join(dir, 'key').replace(/\\/g, '/')}`, '[gpg]', '\tformat = ssh', '[commit]', `\tgpgsign = ${signs}`, '[init]', '\tdefaultBranch = main'];
    writeFileSync(join(dir, 'gitconfig'), `${lines.join('\n')}\n`);
  };

  /** A bare repository that refuses any pushed commit without a signature, as GitHub's ruleset does; counts its pushes. */
  const strictRepo = () => {
    const url = join(dir, 'remote.git');
    gitIn(dir, 'init', '--quiet', '--bare', url);
    const hook = join(url, 'hooks', 'pre-receive');
    writeFileSync(
      hook,
      [
        '#!/bin/sh',
        `echo push >> "${join(dir, 'pushes').replace(/\\/g, '/')}"`,
        'while read old new ref; do',
        '  for c in $(git rev-list "$new" --not --all); do',
        "    if ! git cat-file commit \"$c\" | sed '/^$/q' | grep -q '^gpgsig'; then",
        '      echo "error: GH013: Repository rule violations found for $ref." >&2',
        '      echo "- Commits must have verified signatures." >&2',
        '      echo "  Found 1 violation:" >&2',
        '      echo "  $c" >&2',
        '      exit 1',
        '    fi',
        '  done',
        'done',
        '',
      ].join('\n'),
    );
    chmodSync(hook, 0o755);
    return url;
  };

  const pushes = () => (existsSync(join(dir, 'pushes')) ? readFileSync(join(dir, 'pushes'), 'utf8').trim().split('\n').length : 0);
  const write = (root: string, name: string, text: string) => writeFileSync(join(root, name), text);
  const rawLog = (cwd: string, range: string) => gitIn(cwd, 'log', '--pretty=raw', range);

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'sb-sync-signing-')));
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'sync-test', '-f', join(dir, 'key')]);
    saved = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
    process.env.GIT_CONFIG_GLOBAL = join(dir, 'gitconfig');
    process.env.GIT_CONFIG_NOSYSTEM = '1';
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  it('signs as the person when they sign, never turning signing off, and stays Seshboard as the author', async () => {
    userConfig(true);
    const url = strictRepo();
    const calls: Array<{ args: string[]; env?: Record<string, string> }> = [];
    const spy: GitRunner = (cwd, args, options) => {
      calls.push({ args, env: options?.env });
      return runGit(cwd, args, options);
    };
    const clone = join(dir, 'clone');
    const backend = new GitBackend(url, clone, spy, () => 'Laptop');
    await backend.prepare();
    write(clone, 'a.json', '{"a":1}\n');
    expect(await backend.publish('Laptop: 1 change', keep)).toEqual({ offline: false, waiting: 0, error: null });

    // Nothing Seshboard runs turns signing off.
    const all = calls.map((c) => c.args.join(' '));
    expect(all.some((a) => /--no-gpg-sign|commit\.gpgsign\s+false|gpgsign=false/.test(a))).toBe(false);
    expect(all).toContain('config --unset-all commit.gpgsign');
    const commit = calls.find((c) => c.args[0] === 'commit')!;
    expect(commit.env).toMatchObject({ GIT_COMMITTER_NAME: 'Pat Doe', GIT_COMMITTER_EMAIL: 'pat@example.com' });
    expect(localConfig(clone, 'commit.gpgsign')).toBe('');

    const raw = rawLog(url, 'main');
    expect(unsignedCommits(raw)).toBe(0);
    expect(gitIn(url, 'log', '-1', '--format=%an <%ae>|%cn <%ce>', 'main').trim()).toBe('Seshboard (Laptop) <sync@seshboard.invalid>|Pat Doe <pat@example.com>');
  });

  it('commits unsigned, as Seshboard, when the person doesn’t sign, and drops an older Seshboard’s signing switch', async () => {
    userConfig(false);
    const url = join(dir, 'plain.git');
    gitIn(dir, 'init', '--quiet', '--bare', url);
    const clone = join(dir, 'clone');
    const backend = new GitBackend(url, clone, runGit, () => 'Laptop');
    await backend.prepare();
    // An older Seshboard wrote this into its clone.
    gitIn(clone, 'config', 'commit.gpgsign', 'false');
    await backend.prepare();
    expect(localConfig(clone, 'commit.gpgsign')).toBe('');
    write(clone, 'a.json', '{"a":1}\n');
    expect(await backend.publish('Laptop: 1 change', keep)).toEqual({ offline: false, waiting: 0, error: null });
    expect(unsignedCommits(rawLog(url, 'main'))).toBe(1);
    expect(gitIn(url, 'log', '-1', '--format=%cn <%ce>', 'main').trim()).toBe('Seshboard (Laptop) <sync@seshboard.invalid>');
  });

  it('stops at a repository that wants signed commits, says why, and signs the waiting commits once signing is on', async () => {
    const url = strictRepo();
    const clone = join(dir, 'clone');
    const backend = new GitBackend(url, clone, runGit, () => 'Laptop');

    // The first commit goes in signed.
    userConfig(true);
    await backend.prepare();
    write(clone, 'a.json', '{"a":1}\n');
    expect((await backend.publish('Laptop: 1 change', keep)).error).toBeNull();
    const before = pushes();

    // Signing off (an older Seshboard did this itself): two commits wait, refused once, not tried again and again.
    userConfig(false);
    write(clone, 'b.json', '{"b":1}\n');
    const refused = await backend.publish('Laptop: 1 change', keep);
    expect(refused).toEqual({ offline: false, waiting: 1, error: SIGNING_HELP, signIn: false, signing: true });
    expect(pushes()).toBe(before + 1);
    write(clone, 'c.json', '{"c":1}\n');
    expect(await backend.publish('Laptop: 2 changes', keep)).toMatchObject({ waiting: 2, signing: true });
    const unsignedHead = gitIn(clone, 'rev-parse', 'HEAD').trim();
    const tree = gitIn(clone, 'rev-parse', 'HEAD^{tree}').trim();
    const messages = gitIn(clone, 'log', '--format=%s|%an', 'origin/main..HEAD');

    // Signing on: the next sync makes the waiting commits again, signed, with the same files and messages, and pushes.
    userConfig(true);
    expect(await backend.pull(keep)).toEqual({ offline: false, waiting: 0, error: null });
    expect(unsignedCommits(rawLog(url, 'main'))).toBe(0);
    expect(gitIn(url, 'rev-parse', 'main^{tree}').trim()).toBe(tree);
    expect(gitIn(url, 'log', '--format=%s|%an', 'main~2..main')).toBe(messages);
    expect(gitIn(url, 'show', 'main:c.json')).toBe('{"c":1}\n');
    // The commits as they were are kept aside.
    expect(gitIn(clone, 'rev-parse', 'refs/seshboard/unsigned').trim()).toBe(unsignedHead);
  });

  it('signs a waiting first commit of an empty repository too', async () => {
    const url = strictRepo();
    const clone = join(dir, 'clone');
    const backend = new GitBackend(url, clone, runGit, () => 'Laptop');
    userConfig(false);
    await backend.prepare();
    write(clone, 'a.json', '{"a":1}\n');
    expect(await backend.publish('Laptop: 1 change', keep)).toMatchObject({ waiting: 1, signing: true, error: SIGNING_HELP });
    userConfig(true);
    expect(await backend.pull(keep)).toEqual({ offline: false, waiting: 0, error: null });
    expect(unsignedCommits(rawLog(url, 'main'))).toBe(0);
    expect(gitIn(url, 'show', 'main:a.json')).toBe('{"a":1}\n');
  });
});
