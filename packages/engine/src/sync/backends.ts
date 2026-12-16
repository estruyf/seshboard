import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { dirname, join } from 'node:path';
import { git as runGit, GitError } from '../git/gitChanges.ts';
import { firstUsefulLine, runGh, type GhCommand } from '../git/pullRequest.ts';
import { removeTree } from '../util/removeTree.ts';
import { normaliseRemote } from './projectIds.ts';

/**
 * Where the sync's files travel (docs/device-sync.md, Two backends). A folder a cloud drive syncs (the drive does the
 * transport; Seshboard writes there and watches it), or a Git repository (Seshboard keeps its own clone in the app's
 * data folder and runs the loop with the user's own `git`).
 */

/** How the last pull or push went. */
export interface BackendState {
  /** The repository couldn't be reached: commits wait here and go on the next try. */
  offline: boolean;
  /** Commits made here that haven't reached the repository yet. */
  waiting: number;
  /** What went wrong, worded for the person (sign-in, a repository gone); null when it went fine or is only offline. */
  error: string | null;
  /** The kind of problem, for the issues list: the sign-in expired or was refused. */
  signIn?: boolean;
  /** The kind of problem, for the issues list: the repository wants signed commits, or Git couldn't sign one. */
  signing?: boolean;
}

/**
 * Settles a Git clash on one file of the sync: the repository's version (`upstream`) and this device's (`mine`), either
 * null when that side deleted it. Answers the file's text (null: delete it) and other files to write with it (the
 * losing version, into history).
 */
export type ClashResolver = (path: string, upstream: string | null, mine: string | null) => { text: string | null; extra: Array<{ path: string; text: string }> };

export interface SyncBackend {
  readonly kind: 'folder' | 'git';
  /** The folder the sync's files are in. */
  readonly root: string;
  /** Makes the location ready: the folder there, or the clone made. */
  prepare(): Promise<void>;
  /** Brings in what other devices wrote (Git: fetch, then this device's commits on top, then push what waits). */
  pull(resolve: ClashResolver): Promise<BackendState>;
  /** Hands on what this device wrote (Git: commit, pull, push). */
  publish(message: string, resolve: ClashResolver): Promise<BackendState>;
  /** Calls `onChange` a moment after another device's files arrive (a folder only). Returns a stop function. */
  watch(onChange: () => void): () => void;
  /** Commits one file on its own (Git: the README), without pushing: the next `publish` or `pull` pushes it. */
  commitFile?(path: string, message: string): Promise<void>;
}

const OK: BackendState = { offline: false, waiting: 0, error: null };

/** A folder a cloud drive (iCloud Drive, Dropbox, OneDrive, Syncthing) keeps the same on every device. */
export class FolderBackend implements SyncBackend {
  readonly kind = 'folder';

  constructor(readonly root: string) {}

  async prepare(): Promise<void> {
    if (!existsSync(dirname(this.root))) throw new Error(`Folder not found: ${dirname(this.root)}`);
    mkdirSync(this.root, { recursive: true });
  }

  async pull(): Promise<BackendState> {
    if (!existsSync(this.root)) return { ...OK, error: `The sync folder isn’t there any more: ${this.root}` };
    return OK;
  }

  async publish(): Promise<BackendState> {
    return this.pull();
  }

  watch(onChange: () => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let watcher: FSWatcher | null = null;
    try {
      watcher = watch(this.root, { recursive: true, persistent: false }, (_event, file) => {
        // Our own half-written files, and a drive's own bookkeeping.
        const name = String(file ?? '').split(/[\\/]/).pop() ?? '';
        if (name.startsWith('.')) return;
        clearTimeout(timer);
        timer = setTimeout(onChange, 2_000);
        timer.unref?.();
      });
      watcher.on('error', () => watcher?.close());
    } catch {
      // A folder that can't be watched is still read on the timer.
    }
    return () => {
      clearTimeout(timer);
      watcher?.close();
    };
  }
}

/** Runs git in a folder: the engine's `git()` (never a shell); tests pass the same. */
export type GitRunner = (cwd: string, args: string[], options?: { env?: Record<string, string>; allowExitCodes?: number[]; timeout?: number }) => Promise<string>;

/** Git never asks in a terminal here (there is none): a missing sign-in fails and says so. */
const QUIET_ENV: Record<string, string> = { GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true', GCM_INTERACTIVE: 'never' };

/** What git printed that means the network or the host isn't there. */
const isOffline = (text: string) => /Could not resolve host|unable to access|Connection (timed out|refused|reset)|Network is unreachable|Operation timed out|Could not read from remote repository\.\s*$|no route to host|Temporary failure in name resolution|timed out/i.test(text) && !isSignIn(text);
const isSignIn = (text: string) => /Authentication failed|terminal prompts disabled|could not read Username|Permission denied \(publickey|HTTP 40[13]|Invalid username or password|access denied|denied to/i.test(text);

/** Git couldn't sign a commit: gpg, or the SSH signing program (1Password's op-ssh-sign, ssh-keygen), failed or was cancelled. */
const isSigningFailure = (text: string) => /gpg failed to sign|failed to write commit object|signing failed|Couldn't (load|find|get) (public )?(key|agent)|secret key not available|No secret key/i.test(text);

/** The repository's own rules refused the push (GitHub's GH013 rulesets, a protected branch, a pre-receive hook). */
export const isRuleRejection = (text: string) => /GH013|GH006|repository rule violations|push declined due to|protected branch hook declined|pre-receive hook declined/i.test(text);

/** One of those rules wants signed (verified) commits. */
const isSignatureRule = (text: string) => /verified signatures?|signed commits?|commits? must (be|have) .*sign/i.test(text);

/** What the person does when the repository wants signed commits. */
export const SIGNING_HELP =
  'The sync repository only takes signed commits. Turn on commit signing in Git (commit.gpgsign true, with your key in user.signingkey, for gpg or SSH), and add that key to your Git host as a signing key, with the email of your Git config verified there. Sync then signs its commits, the waiting ones too, on the next sync.';

/** The words for a git failure, for the person. */
export function gitProblem(error: unknown): { offline: boolean; signIn: boolean; signing: boolean; message: string } {
  const text = error instanceof Error ? error.message : String(error);
  if (isRuleRejection(text)) {
    if (isSignatureRule(text)) return { offline: false, signIn: false, signing: true, message: SIGNING_HELP };
    const rule = text.split('\n').map((line) => line.replace(/^remote:\s*/, '').trim()).find((line) => line.startsWith('- '))?.slice(2);
    return { offline: false, signIn: false, signing: false, message: `The sync repository’s rules refused the push${rule ? `: ${rule}` : ''}. Let this account push to its branch, or use another repository.` };
  }
  if (isSigningFailure(text)) return { offline: false, signIn: false, signing: true, message: 'Git couldn’t sign the sync’s commit. Check that your signing key works (gpg, or your SSH signing program such as 1Password, unlocked), then sync again.' };
  if (isSignIn(text)) return { offline: false, signIn: true, signing: false, message: 'Git asked to sign in to the sync repository. Check your Git sign-in (SSH key, credential helper or gh auth login), then sync again.' };
  if (/Repository not found|does not appear to be a git repository|not found/i.test(text)) return { offline: false, signIn: false, signing: false, message: 'The sync repository isn’t there, or this account can’t see it.' };
  if (isOffline(text)) return { offline: true, signIn: false, signing: false, message: 'Couldn’t reach the sync repository. Changes wait here until it is back.' };
  return { offline: false, signIn: false, signing: false, message: firstUsefulLine(text) || 'Git failed.' };
}

/**
 * A Git repository, through Seshboard's own clone in the app's data folder (never inside `~/.claude`). Only Seshboard
 * commits there. On a change: commit, fetch, put this device's commits on top of the repository's (a clash on a file
 * is settled by the item's timestamp, never shown as a Git conflict), push. A push that fails offline waits.
 *
 * Commits follow the person's own signing setup (commit.gpgsign, gpg.format, user.signingkey, gpg.ssh.program, from
 * their Git config): when they sign their commits, the sync's are signed too, with them as the committer (a host only
 * calls a commit verified when the committer's email is the signer's). The author stays `Seshboard (<device>)`.
 */
export class GitBackend implements SyncBackend {
  readonly kind = 'git';

  constructor(
    readonly url: string,
    /** The clone. */
    readonly root: string,
    private readonly git: GitRunner = runGit,
    /** This device's name from the registry: commits are `Seshboard (<name>)`. Read for every commit, so a rename applies to the next one. */
    private readonly deviceName: () => string = () => 'this device',
  ) {}

  /** Who the clone's commits are by: Seshboard on this device. */
  private author(): string {
    const name = this.deviceName().replace(/[\r\n<>]/g, ' ').trim();
    return name ? `Seshboard (${name})` : 'Seshboard';
  }

  /** Set by `signing()` when the person signs their commits: the committer, as them. Every run carries it, so commits, rebases and re-signing all get it. */
  private committer: Record<string, string> = {};

  private run(args: string[], options: { allowExitCodes?: number[]; timeout?: number } = {}) {
    return this.git(this.root, args, { env: { ...QUIET_ENV, ...this.committer }, timeout: 30_000, ...options });
  }

  /** A value from the person's own Git config (system, global and what they include), never the clone's own. */
  private async userConfig(key: string): Promise<string> {
    const lines = (await this.run(['config', '--show-scope', '--get-all', key], { allowExitCodes: [1] }).catch(() => '')).split('\n');
    const values = lines.map((line) => line.split('\t')).filter(([scope, value]) => value !== undefined && scope !== 'local' && scope !== 'worktree' && scope !== 'command');
    return values.at(-1)?.slice(1).join('\t').trim() ?? '';
  }

  /**
   * Whether the person signs their commits (their commit.gpgsign: the clone sets none of its own), and if so the
   * committer for this round's commits: their name and email.
   */
  private async signing(): Promise<boolean> {
    this.committer = {};
    const on = (await this.run(['config', '--bool', 'commit.gpgsign'], { allowExitCodes: [1] }).catch(() => '')).trim() === 'true';
    if (!on) return false;
    const [name, email] = await Promise.all([this.userConfig('user.name'), this.userConfig('user.email')]);
    if (email) this.committer = { GIT_COMMITTER_NAME: name || this.author(), GIT_COMMITTER_EMAIL: email };
    return true;
  }

  async prepare(): Promise<void> {
    if (existsSync(join(this.root, '.git'))) {
      const origin = (await this.run(['config', '--get', 'remote.origin.url'], { allowExitCodes: [1] }).catch(() => '')).trim();
      if (origin === this.url) return this.configure();
      // A clone of another repository (sync was moved): kept aside, never deleted.
      renameSync(this.root, `${this.root}-${Date.now()}`);
    }
    mkdirSync(dirname(this.root), { recursive: true });
    await this.git(dirname(this.root), ['clone', '--quiet', '--', this.url, this.root], { env: QUIET_ENV, timeout: 120_000 });
    // An empty repository: the first device names the branch, so every device's commits go to the same one.
    const hasCommit = await this.run(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowExitCodes: [1, 128] }).catch(() => '');
    if (!hasCommit.trim()) await this.run(['symbolic-ref', 'HEAD', 'refs/heads/main']);
    await this.configure();
  }

  /**
   * The clone's own settings, over the user's: who commits, no hooks, files as written. Signing is the person's own:
   * an older Seshboard turned it off here, which a repository that wants signed commits refuses, so that goes.
   */
  private async configure(): Promise<void> {
    const hooks = join(this.root, '.git', 'seshboard-no-hooks');
    mkdirSync(hooks, { recursive: true });
    await this.run(['config', '--unset-all', 'commit.gpgsign'], { allowExitCodes: [5] }).catch(() => '');
    const settings: Array<[string, string]> = [
      ['user.name', this.author()],
      ['user.email', 'sync@seshboard.invalid'],
      ['core.hooksPath', hooks],
      // The items are JSON with `\n`: Git for Windows' line ending conversion would only make noise.
      ['core.autocrlf', 'false'],
      ['rebase.autoStash', 'false'],
      ['pull.rebase', 'true'],
    ];
    for (const [key, value] of settings) await this.run(['config', key, value]);
  }

  private async rebasing(): Promise<boolean> {
    const gitDir = join(this.root, '.git');
    return existsSync(join(gitDir, 'rebase-merge')) || existsSync(join(gitDir, 'rebase-apply'));
  }

  /** The remote branch this clone follows (`origin/main`), set up once another device has pushed one; null before. */
  private async upstream(): Promise<string | null> {
    const set = (await this.run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { allowExitCodes: [128] }).catch(() => '')).trim();
    if (set && !set.includes('@{u}')) return set;
    const branch = (await this.run(['symbolic-ref', '--short', 'HEAD']).catch(() => 'main')).trim() || 'main';
    const remote = (await this.run(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], { allowExitCodes: [1] }).catch(() => '')).trim();
    if (!remote) return null;
    const hasCommit = (await this.run(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowExitCodes: [1, 128] }).catch(() => '')).trim();
    if (!hasCommit) {
      // Nothing here yet: start from what the repository has.
      await this.run(['reset', '--quiet', '--hard', `origin/${branch}`]);
    }
    await this.run(['branch', `--set-upstream-to=origin/${branch}`]);
    return `origin/${branch}`;
  }

  private async waiting(upstream: string | null): Promise<number> {
    const hasCommit = (await this.run(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowExitCodes: [1, 128] }).catch(() => '')).trim();
    if (!hasCommit) return 0;
    const range = upstream ? `${upstream}..HEAD` : 'HEAD';
    return Number((await this.run(['rev-list', '--count', range]).catch(() => '0')).trim()) || 0;
  }

  /** How many of the commits waiting here (not in `upstream` yet) have no signature. Reads the raw headers: no key is needed to see one. */
  private async unsigned(upstream: string | null): Promise<number> {
    const hasCommit = (await this.run(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowExitCodes: [1, 128] }).catch(() => '')).trim();
    if (!hasCommit) return 0;
    const raw = await this.run(['log', '--pretty=raw', upstream ? `${upstream}..HEAD` : 'HEAD']);
    return unsignedCommits(raw);
  }

  /**
   * Signs the commits waiting here that aren't, once the person signs commits: an older Seshboard made them unsigned,
   * or they were made before signing was set up, and a repository that wants signed commits refuses them all. They are
   * only ever the sync's own commits, not pushed yet: each is made again with the same files, message and author
   * (`rebase --force-rebase`), now signed. The commits as they were stay under `refs/seshboard/unsigned` until the
   * next re-signing, and in the reflog.
   */
  private async resign(upstream: string | null): Promise<void> {
    if ((await this.unsigned(upstream)) === 0) return;
    await this.run(['update-ref', '-m', 'seshboard: before signing', 'refs/seshboard/unsigned', 'HEAD']);
    try {
      await this.run(['rebase', '--quiet', '--force-rebase', '--gpg-sign', ...(upstream ? [upstream] : ['--root'])], { timeout: 120_000 });
    } catch (error) {
      if (await this.rebasing()) await this.run(['rebase', '--abort'], { allowExitCodes: [1, 128] }).catch(() => '');
      throw error;
    }
  }

  /** Puts this device's commits on top of `upstream`, settling every clash with `resolve`. */
  private async rebase(upstream: string, resolve: ClashResolver): Promise<void> {
    await this.run(['rebase', '--quiet', upstream], { allowExitCodes: [1, 128] });
    for (let round = 0; round < 500 && (await this.rebasing()); round++) {
      const unmerged = (await this.run(['diff', '--name-only', '-z', '--diff-filter=U'])).split('\0').filter(Boolean);
      for (const path of unmerged) {
        // In a rebase, stage 2 is the branch being built on (the repository's) and stage 3 this device's commit.
        const side = (stage: number) => this.run(['show', `:${stage}:${path}`]).then((t) => t, () => null);
        const { text, extra } = resolve(path, await side(2), await side(3));
        const full = join(this.root, ...path.split('/'));
        if (text === null) await this.run(['rm', '--quiet', '--cached', '--ignore-unmatch', '--', path]).then(() => rmSync(full, { force: true }));
        else {
          mkdirSync(dirname(full), { recursive: true });
          writeFileSync(full, text);
          await this.run(['add', '--', path]);
        }
        for (const file of extra) {
          const target = join(this.root, ...file.path.split('/'));
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, file.text);
          await this.run(['add', '--', file.path]);
        }
      }
      const staged = (await this.run(['diff', '--cached', '--name-only'])).trim();
      const next = staged ? ['rebase', '--continue'] : ['rebase', '--skip'];
      await this.run(next, { allowExitCodes: [1, 128] });
    }
    if (await this.rebasing()) {
      await this.run(['rebase', '--abort'], { allowExitCodes: [1, 128] });
      throw new GitError('The sync repository’s history couldn’t be combined with this device’s.');
    }
  }

  async pull(resolve: ClashResolver): Promise<BackendState> {
    const signs = await this.signing();
    try {
      await this.run(['fetch', '--quiet', '--prune', 'origin'], { timeout: 60_000 });
    } catch (error) {
      const problem = gitProblem(error);
      return { offline: problem.offline, waiting: await this.waiting(await this.upstream().catch(() => null)), error: problem.offline ? null : problem.message, signIn: problem.signIn };
    }
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const upstream = await this.upstream();
        if (upstream) await this.rebase(upstream, resolve);
        const waiting = await this.waiting(upstream);
        if (waiting === 0) return OK;
        if (signs) await this.resign(upstream);
        try {
          await this.run(upstream ? ['push', '--quiet', 'origin', 'HEAD'] : ['push', '--quiet', '--set-upstream', 'origin', 'HEAD'], { timeout: 60_000 });
          return OK;
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error);
          // The repository's rules refused it (signed commits, a protected branch): trying again changes nothing.
          if (isRuleRejection(text)) throw error;
          // Another device pushed in between: fetch, rebase and try again.
          if (/\[(remote )?rejected\]|non-fast-forward|fetch first|updates were rejected/i.test(text)) {
            await this.run(['fetch', '--quiet', 'origin'], { timeout: 60_000 });
            continue;
          }
          throw error;
        }
      }
      return { offline: false, waiting: await this.waiting(await this.upstream()), error: 'Other devices kept pushing at the same moment. Sync tries again shortly.' };
    } catch (error) {
      const problem = gitProblem(error);
      return { offline: problem.offline, waiting: await this.waiting(await this.upstream().catch(() => null)).catch(() => 0), error: problem.offline ? null : problem.message, signIn: problem.signIn, signing: problem.signing };
    }
  }

  async publish(message: string, resolve: ClashResolver): Promise<BackendState> {
    // The name as it is now (a renamed device): for this commit, and the ones a rebase writes again.
    await this.run(['config', 'user.name', this.author()]);
    await this.signing();
    await this.run(['add', '--all']);
    const staged = (await this.run(['diff', '--cached', '--name-only'])).trim();
    if (staged) {
      try {
        await this.run(['commit', '--quiet', '--no-verify', '-m', message], { timeout: 120_000 });
      } catch (error) {
        // Signing failed (a key that isn't there, a cancelled prompt): the files stay staged for the next try.
        const problem = gitProblem(error);
        return { offline: false, waiting: await this.waiting(await this.upstream().catch(() => null)).catch(() => 0), error: problem.message, signIn: problem.signIn, signing: problem.signing };
      }
    }
    return this.pull(resolve);
  }

  async commitFile(path: string, message: string): Promise<void> {
    await this.run(['config', 'user.name', this.author()]);
    await this.signing();
    await this.run(['add', '--', path]);
    if (!(await this.run(['diff', '--cached', '--name-only', '--', path])).trim()) return;
    // Only this file: anything else staged stays for the sync's own commit.
    await this.run(['commit', '--quiet', '--no-verify', '-m', message, '--only', '--', path], { timeout: 120_000 });
  }

  watch(): () => void {
    return () => {};
  }
}

/** How many commits in `git log --pretty=raw` output have no signature header (`gpgsig`, or `gpgsig-sha256`). */
export function unsignedCommits(raw: string): number {
  return raw
    .split(/^commit /m)
    .filter((block) => block.trim())
    .filter((block) => !/^gpgsig(-sha256)? /m.test(block.split(/\n\n/)[0] ?? '')).length;
}

/** Whether a repository can be read without signing in: `public`, `private`, or `local` (a folder on this computer). */
export type RepoVisibility = 'public' | 'private' | 'local' | 'unknown';

/**
 * Whether anyone can read a repository. With gh on github.com, GitHub says; otherwise an `ls-remote` over https with
 * every credential turned off: a public repository answers it. A repository on this computer is `local`.
 */
export async function repoVisibility(url: string, deps: { git?: GitRunner; gh?: GhCommand | null; env?: Record<string, string>; cwd: string }): Promise<RepoVisibility> {
  const id = normaliseRemote(url);
  if (!id) return 'local';
  const [host, ...rest] = id.split('/');
  if (host === 'github.com' && rest.length >= 2 && deps.gh) {
    const result = await runGh(deps.gh, ['api', `repos/${rest[0]}/${rest[1]}`, '--jq', '.private'], { cwd: deps.cwd, env: deps.env ?? {}, timeout: 15_000 });
    if (result.code === 0) return result.stdout.trim() === 'true' ? 'private' : result.stdout.trim() === 'false' ? 'public' : 'unknown';
  }
  const git = deps.git ?? runGit;
  try {
    await git(deps.cwd, ['-c', 'credential.helper=', 'ls-remote', '--quiet', `https://${id}.git`, 'HEAD'], {
      // Without the user's own Git settings too: an `insteadOf` there could turn the https address back into SSH, which
      // signs in with their key and would make a private repository look public.
      env: { ...QUIET_ENV, GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(deps.cwd, '.seshboard-no-gitconfig') },
      timeout: 20_000,
    });
    return 'public';
  } catch (error) {
    return gitProblem(error).offline ? 'unknown' : 'private';
  }
}

/** Whether a folder has nothing in it (hidden files of a drive aside). */
export function isEmptyFolder(path: string): boolean {
  try {
    return readdirSync(path).filter((name) => !name.startsWith('.')).length === 0;
  } catch {
    return true;
  }
}

/**
 * Moves the sync's Git clone from where an older Seshboard kept it to where it goes now, once: only when the old one
 * is there and nothing is at the new place yet. A rename on the same disk; on another one a copy, then the old one
 * taken away (it is Seshboard's own clone, and the copy has all of it). Answers whether it moved.
 */
export function moveClone(from: string, to: string): boolean {
  if (from === to || !existsSync(join(from, '.git')) || existsSync(to)) return false;
  mkdirSync(dirname(to), { recursive: true });
  try {
    renameSync(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    cpSync(from, to, { recursive: true, verbatimSymlinks: true });
    removeTree(from);
  }
  return true;
}
