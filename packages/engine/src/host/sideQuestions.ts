import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { ASK_THREADS_KEPT, threadTitle, type AskEvent, type AskItem, type AskThread, type AskThreadList, type LogLevel, type TokenCounts } from '@seshboard/protocol';
import { git, onePath } from '../git/gitChanges.ts';

/*
 * Ask about this session (and `/btw`, which asks the same way): questions about a session that Claude answers from
 * its conversation and the project, with read-only tools, without anything reaching the conversation.
 *
 * Claude Code's own side question (`Query.askSideQuestion`, spike 13) has no tools, doesn't stream and reports no
 * tokens, so a question is answered by a short-lived fork of the session instead (spike 14): `resume` with
 * `forkSession` and `persistSession: false`, so nothing is written to the session or anywhere else, with the
 * question as its prompt. It keeps the session's tools (so the prompt cache still matches) and a PreToolUse hook
 * lets only reading through.
 */

/** An earlier question and its answer in the same thread, sent along with a follow-up. */
export interface AskExchange {
  question: string;
  answer: string;
}

/** Earlier exchanges of a thread that go along with a follow-up. */
export const ASK_HISTORY = 20;

/** Tools that only read. */
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS']);
/** `git status`, `diff`, `log` or `show`, without anything a shell would run or redirect (`git -c` included). */
const READ_GIT = /^git[ \t]+(?:--no-pager[ \t]+)?(?:status|diff|log|show)(?:[ \t]+[^;&|`$<>()\\\n\r]*)?$/;

/**
 * Options that write a file or can run a program the check of the config doesn't look for: the manual's viewer
 * (`--help`; `-h` only prints), a merge driver, and what the config of a submodule names, also of one that is only in
 * the history. Git takes no shorter form of these.
 */
const REFUSED_WORDS: ReadonlySet<string> = new Set(['--output', '--help', '--remerge-diff', '--diff-merges', '--submodule=diff']);

/**
 * Whether a tool call only reads: Read, Grep, Glob, or a git status, diff, log or show that writes no file, in a
 * folder whose repository config doesn't make git run a program (`repoConfigRunsPrograms`). `cwd` is the folder the
 * call runs in; without one, no git command counts as a read.
 */
export async function isReadOnlyTool(name: string, input: Record<string, unknown>, cwd: string | null): Promise<boolean> {
  if (READ_TOOLS.has(name)) return true;
  if (name !== 'Bash' || typeof input.command !== 'string' || !isReadGit(input.command)) return false;
  return cwd !== null && !(await repoConfigRunsPrograms(cwd));
}

/** Whether a command is a git status, diff, log or show without the options of `REFUSED_WORDS`, by its words alone (not the repository's config). */
export function isReadGit(command: string): boolean {
  const trimmed = command.trim();
  if (!READ_GIT.test(trimmed)) return false;
  const words = shellWords(trimmed);
  // `--output` writes the diff or log to a file. It is looked for in the words the shell hands git, so quotes
  // (`"--output=x"`) don't hide it.
  return words !== null && !words.some((word) => REFUSED_WORDS.has(word) || word.startsWith('--output=') || word.startsWith('--diff-merges='));
}

/** What a gate says when it refuses a git read for the repository's own config, or for a folder that isn't one (`refusalFor`). */
export const GIT_CONFIG_REASON = 'Git commands are off here: this repository’s own git config (or a hook) makes git status, diff, log and show run a program, or the folder is not a git repository. Read the files instead.';

/**
 * The message for a tool call a read-only gate refused: `reason`, or `GIT_CONFIG_REASON` for a git read, which the gate
 * only refuses for the folder's repository.
 */
export function refusalFor(name: string, input: Record<string, unknown>, reason: string): string {
  return name === 'Bash' && typeof input.command === 'string' && isReadGit(input.command) ? GIT_CONFIG_REASON : reason;
}

/**
 * Keys that make status, diff, log or show run a program: a diff tool or textconv, a filter (status and diff run its
 * clean), a pager, a signature check's program, a hook, and what a partial clone's
 * fetch of a missing object runs (its transport, credentials, alternates, and the clean-up after a fetch). As
 * `git config --list` names them (section and key in lower case, subsection as written: with any character but a line
 * break, so `s`). Gone through against `git help --config` of git 2.98: the other keys that name a program belong to
 * commands that aren't reads (difftool, commit, push, `--help`), or count only in the user's own config.
 */
const RISKY_KEY = /^(?:core\.(?:pager|sshcommand|gitproxy|askpass|alternaterefscommand)|pager\..+|diff\.external|diff\..+\.(?:command|textconv)|filter\..+\.(?:clean|smudge|process)|hook\..+\.command|gpg\.(?:.+\.)?program|credential\.(?:.+\.)?helper|remote\..+\.(?:uploadpack|vcs)|protocol\.(?:.+\.)?allow|gc\.recentobjectshook)$/s;
/** The hooks a read runs: when it refreshes the index, and when it writes a ref (a partial clone's fetch, a textconv's cache). */
const READ_HOOKS = ['post-index-change', 'reference-transaction'];
/** In a partial clone also the one of the clean-up after a fetch. Not in any other: husky writes a `pre-auto-gc` in every repository. */
const PARTIAL_CLONE_HOOKS = [...READ_HOOKS, 'pre-auto-gc'];
/** What makes a repository a partial clone. */
const PARTIAL_CLONE_KEY = /^(?:extensions\.partialclone|remote\..+\.(?:promisor|partialclonefilter))$/s;
/** `core.fsmonitor` as a boolean is git's own daemon; any other value is a program it runs. */
const GIT_BOOL = /^(?:true|false|yes|no|on|off|1|0|)$/i;
/** Folders checked lately: when the check started, and its answer. A later call never gets one from before `CONFIG_CHECK_MS`, also while it still runs. */
const configChecks = new Map<string, { at: number; risky: Promise<boolean> }>();
// shortcut: a change to the config shows up only after this (or after the check, when that takes longer), upgrade to watching the config files if a gate needs it at once.
const CONFIG_CHECK_MS = 2000;
// Long enough that a git read isn't refused because the computer (or the engine's thread) is busy.
const GIT_TIMEOUT_MS = 5000;
/** For the whole check, with its submodules: an answer older than this vouches for nothing. */
const CHECK_TIMEOUT_MS = 20_000;
/** More submodules than this count as running a program: each one takes four git calls. */
const MAX_SUBMODULES = 20;

/**
 * Whether the repository at `cwd` makes a git read run a program, through its own config (`.git/config`, a worktree's
 * `config.worktree` and the files they include) or a hook (`READ_HOOKS`). Its submodules count the same way, each checked in its own folder: git status goes into each one checked out.
 * Someone else, or an agent's earlier write, can put these there. The user's own global and system config
 * are their choices (git-lfs's filter, a global difftastic) and don't count. Reading the config runs nothing. A folder
 * that can't be read, or isn't in a repository, counts as one that does.
 */
export function repoConfigRunsPrograms(cwd: string): Promise<boolean> {
  const seen = configChecks.get(cwd);
  if (seen && Date.now() - seen.at < CONFIG_CHECK_MS) return seen.risky;
  // Not a repository, no git, a config git can't parse: not a read we can vouch for.
  const at = Date.now();
  const risky = readRepoConfigRuns(cwd, { submodules: MAX_SUBMODULES, until: at + CHECK_TIMEOUT_MS }).catch(() => true);
  configChecks.set(cwd, { at, risky });
  return risky;
}

/** A repository's config entries as `git config --list --show-scope -z` gives them. */
function configEntries(output: string): Array<{ scope: string; key: string; value: string }> {
  // `-z`: each entry is its scope, then the key and value split by a newline.
  const fields = output.split('\0');
  const entries: Array<{ scope: string; key: string; value: string }> = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const entry = fields[i + 1]!;
    const newline = entry.indexOf('\n');
    entries.push({ scope: fields[i]!, key: newline < 0 ? entry : entry.slice(0, newline), value: newline < 0 ? '' : entry.slice(newline + 1) });
  }
  return entries;
}

/** The index's gitlinks are its submodules, with each one's path from the top of the work tree. */
const GITLINK = /^160000 [0-9a-f]+ \d\t/;

async function readRepoConfigRuns(cwd: string, left: { submodules: number; until: number }): Promise<boolean> {
  const read = (args: string[], where = cwd) => {
    const timeout = Math.min(GIT_TIMEOUT_MS, left.until - Date.now());
    if (timeout <= 0) throw new Error('The check took too long');
    return git(where, args, { timeout, maxBuffer: 64 * 1024 * 1024 });
  };
  let hooksScope: string | null = null;
  let hookNames = READ_HOOKS;
  let mergeDriver = false;
  // Any value counts, the user's own too: git runs what the repository or its submodules name, and a later value it
  // doesn't know, or one that means "as it was" (`on`), leaves the earlier one.
  let remerges = false;
  let submoduleDiffs = false;
  for (const { scope, key, value } of configEntries(await read(['config', '--list', '--show-scope', '--includes', '-z']))) {
    const own = scope === 'local' || scope === 'worktree';
    if (own && (RISKY_KEY.test(key) || (key === 'core.fsmonitor' && !GIT_BOOL.test(value)))) return true;
    if (own && /^merge\..+\.driver$/s.test(key)) mergeDriver = true;
    if (key === 'core.hookspath') hooksScope = scope;
    else if (key === 'log.diffmerges') remerges ||= /^r(?:emerge)?$/.test(value);
    else if (key === 'diff.submodule') submoduleDiffs ||= value === 'diff';
    else if (PARTIAL_CLONE_KEY.test(key)) hookNames = PARTIAL_CLONE_HOOKS;
  }
  // Refused as words too (`REFUSED_WORDS`). A merge driver alone is fine: only a remerge runs it.
  if (submoduleDiffs || (mergeDriver && remerges)) return true;
  const [top, hooks] = await Promise.all([
    read(['rev-parse', '--show-toplevel']).then(onePath),
    read(['rev-parse', '--git-path', 'hooks']).then(onePath),
  ]);
  // A hooks folder the user's own config names is theirs; the repository's own, or one its config names, is not. Git on Windows also takes a hook as `.exe`.
  if (hooksScope !== 'global' && hooksScope !== 'system' && hooksScope !== 'command' && hookNames.some((hook) => existsSync(resolve(cwd, hooks, hook)) || existsSync(resolve(cwd, hooks, `${hook}.exe`)))) return true;
  // Each checked-out submodule in its own folder, so its worktree's git folder, a git folder kept in place and its
  // `includeIf` are git's own answer, and its submodules in turn.
  for (const line of (await read(['ls-files', '--stage', '-z'], top)).split('\0')) {
    if (!GITLINK.test(line)) continue;
    // A name that isn't text can't be looked into.
    if (line.includes('\ufffd')) return true;
    const path = join(top, line.slice(line.indexOf('\t') + 1));
    if (!existsSync(join(path, '.git'))) continue;
    if (--left.submodules < 0 || (await readRepoConfigRuns(path, left))) return true;
  }
  return false;
}

/**
 * The words a shell makes of a command that `READ_GIT` let through (no `$`, backtick or backslash, so nothing inside
 * quotes expands), with their quotes taken off. Null when the shell could make other words of it: a quote left open,
 * an unquoted `{` (brace expansion turns `{--output=x,-1}` into `--output=x -1`), or an unquoted `*`, `?` or `[`
 * before `--`, which a file named like an option could match.
 */
function shellWords(command: string): string[] | null {
  const words: string[] = [];
  let word: string | null = null;
  let open: '"' | "'" | null = null;
  let paths = false;
  const end = () => {
    if (word === null) return;
    if (word === '--') paths = true;
    words.push(word);
    word = null;
  };
  for (const char of command) {
    if (open) {
      if (char === open) open = null;
      else word += char;
      continue;
    }
    if (char === ' ' || char === '\t') {
      end();
      continue;
    }
    word ??= '';
    if (char === '"' || char === "'") open = char;
    else if (char === '{' || (!paths && (char === '*' || char === '?' || char === '['))) return null;
    else word += char;
  }
  if (open) return null;
  end();
  return words;
}

/** What a read-only pipeline step (#179) is told when it tries anything else. */
/** What a provider's session in Don't ask reads for a request it refused: nobody is asked, so it does without. */
export const DONT_ASK_REASON = 'This session runs in Don’t ask mode: reads, and what your own settings already allow, run without asking. Nobody answers a request for anything else. Do the task without this tool call, or say what it needs.';

export const READ_ONLY_STEP_REASON = 'This step is read only: read files, search, and run git status, diff, log or show. Don’t try to change anything; say what should change instead.';

/** What a step in plan mode hears when you approve its plan: the next step builds it (the pipeline runner's). */
export const PLAN_APPROVED_MESSAGE = 'The user approved this plan. Don’t start building it: the next step of the pipeline does that. Reply with one line that says the plan is ready, and stop.';

/** What Claude is told when it tries anything else. */
export const READ_ONLY_REASON = 'Questions about the session can only read: read files, search, and run git status, diff, log or show. Nothing else is allowed.';

/** What a one-question helper (`answerOnce`, a provider's too) is told if it tries a tool: it has none. */
export const NO_TOOLS_REASON = 'No tools are available here. Answer from the prompt alone.';

/**
 * The prompt the fork gets: the session's conversation is already in it, so this frames the question as one asked
 * on the side (and says that a turn may still be running), with the thread's earlier questions and answers.
 */
export function askPrompt(question: string, history: readonly AskExchange[]): string {
  const parts = [
    '<side-question>',
    'The user is asking a question about this session on the side, in a panel next to the conversation. Answer it from the conversation so far and the project. Claude may still be working on a turn: a tool call without a result is still running, not interrupted.',
    'You can read files, search, and run git status, diff, log or show. Do not change anything, do not run other commands, and do not carry on with the task. Answer the question directly and keep it short.',
  ];
  if (history.length) {
    parts.push('', 'Earlier questions in this thread, with your answers:');
    for (const exchange of history) parts.push('', `Question: ${exchange.question}`, `Answer: ${exchange.answer}`);
  }
  parts.push('</side-question>', '', question);
  return parts.join('\n');
}

interface ThreadRow {
  id: string;
  title: string;
  created_at: number;
}

interface ItemRow {
  id: string;
  thread_id: string;
  question: string;
  answer: string;
  at: number;
  error: string | null;
}

const toItem = (row: ItemRow): AskItem => ({ id: row.id, question: row.question, answer: row.answer, at: row.at, ...(row.error ? { error: row.error } : {}) });

/**
 * Threads per session, kept in `ask_threads` and `side_questions` (your own questions, not derived from ~/.claude)
 * so they survive a reload and a restart. Only the last `ASK_THREADS_KEPT` threads of a session stay.
 */
export class AskStore {
  private readonly statements;

  constructor(private readonly db: DatabaseSync) {
    this.statements = {
      threads: db.prepare('SELECT id, title, created_at FROM ask_threads WHERE session_id = ? ORDER BY created_at DESC, rowid DESC'),
      thread: db.prepare('SELECT session_id FROM ask_threads WHERE id = ?'),
      items: db.prepare('SELECT id, thread_id, question, answer, at, error FROM side_questions WHERE session_id = ? ORDER BY at, rowid'),
      threadItems: db.prepare('SELECT id, thread_id, question, answer, at, error FROM side_questions WHERE thread_id = ? ORDER BY at, rowid'),
      addThread: db.prepare('INSERT OR IGNORE INTO ask_threads (id, session_id, title, created_at) VALUES (?, ?, ?, ?)'),
      addItem: db.prepare('INSERT OR REPLACE INTO side_questions (id, session_id, thread_id, question, answer, at, error) VALUES (?, ?, ?, ?, ?, ?, ?)'),
      removeItem: db.prepare('DELETE FROM side_questions WHERE id = ? AND thread_id = ?'),
      old: db.prepare('SELECT id FROM ask_threads WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?'),
      dropThread: db.prepare('DELETE FROM ask_threads WHERE id = ?'),
      dropItems: db.prepare('DELETE FROM side_questions WHERE thread_id = ?'),
      forgetThreads: db.prepare('DELETE FROM ask_threads WHERE session_id = ?'),
      forgetItems: db.prepare('DELETE FROM side_questions WHERE session_id = ?'),
      usage: db.prepare(
        'INSERT OR REPLACE INTO side_question_usage (id, scope, session_id, at, model, input, output, cache_read, cache_write) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ),
    };
  }

  /** A session's threads with their questions, newest thread first. */
  threads(sessionId: string): AskThread[] {
    const items = new Map<string, AskItem[]>();
    for (const row of this.statements.items.all(sessionId) as unknown as ItemRow[]) {
      const list = items.get(row.thread_id) ?? [];
      list.push(toItem(row));
      items.set(row.thread_id, list);
    }
    return (this.statements.threads.all(sessionId) as unknown as ThreadRow[]).map((row) => ({ id: row.id, title: row.title, createdAt: row.created_at, items: items.get(row.id) ?? [] }));
  }

  /** Whether a thread exists for this session. */
  has(sessionId: string, threadId: string): boolean {
    return (this.statements.thread.get(threadId) as { session_id: string } | undefined)?.session_id === sessionId;
  }

  /** Starts a thread; the oldest go once the session has more than it keeps. */
  addThread(sessionId: string, thread: { id: string; title: string; createdAt: number }): void {
    this.statements.addThread.run(thread.id, sessionId, thread.title, thread.createdAt);
    for (const { id } of this.statements.old.all(sessionId, ASK_THREADS_KEPT) as Array<{ id: string }>) {
      this.statements.dropItems.run(id);
      this.statements.dropThread.run(id);
    }
  }

  /** Keeps an answered (or failed) question in its thread. */
  addItem(sessionId: string, threadId: string, item: AskItem): void {
    this.statements.addItem.run(item.id, sessionId, threadId, item.question, item.answer, item.at, item.error ?? null);
  }

  /** Drops a failed question that is asked again. */
  removeItem(threadId: string, id: string): void {
    this.statements.removeItem.run(id, threadId);
  }

  /** The thread's last answered exchanges, oldest first, to send along with a follow-up. */
  history(threadId: string): AskExchange[] {
    return (this.statements.threadItems.all(threadId) as unknown as ItemRow[])
      .filter((row) => !row.error && row.answer)
      .slice(-ASK_HISTORY)
      .map((row) => ({ question: row.question, answer: row.answer }));
  }

  /**
   * Keeps what an answer used, on the usage scope of the session's profile: the fork that answers leaves no
   * transcript, so the Usage scanner never sees these tokens, and Usage shows them as their own row. Kept after the
   * session is deleted, like any tokens already used. Fit with AI keeps its tokens here too, without a session.
   */
  recordUsage(scope: string, sessionId: string | null, id: string, at: number, usage: readonly AskUsage[]): void {
    for (const { model, tokens } of usage) this.statements.usage.run(`${id}:${model}`, scope, sessionId, at, model, tokens.input, tokens.output, tokens.cacheRead, tokens.cacheWrite);
  }

  forget(sessionId: string): void {
    this.statements.forgetItems.run(sessionId);
    this.statements.forgetThreads.run(sessionId);
  }
}

/**
 * The answer the smoke test and the screenshots get instead of asking Claude Code: they must never call a model.
 * A few words in the question pick an answer that fits the demo world's conversations.
 */
export function stubAnswer(question: string): string {
  if (/\bcent\b|round/i.test(question)) {
    return 'Tax was added to the subtotal as a fraction of a cent and never rounded, so `59.97 × 1.21` came to `7256.37` cents. Claude now rounds the tax once per invoice, half up, in `src/invoice.ts`, and is running the PAY-212 test.';
  }
  if (/which test/i.test(question)) {
    return 'PAY-212 in `src/invoice.test.ts`: a cart of `59.97` at 21% tax must come to `72.56`. Claude added it in this turn and is running it now.';
  }
  if (/flag/i.test(question)) {
    return 'It was `--cleanStart`. You added it in the first turn so the beta publish skips the cache, and #210 confirmed it works with beta `3746232`.';
  }
  if (/release script|and the release/i.test(question)) {
    return 'The release script is not touched. `scripts/release.ts` still reads the version from `apps/desktop/package.json`, so the new preferences need no change there.';
  }
  if (/left to do|what is left/i.test(question)) {
    return 'Two things are left: the scheduler in `packages/engine/src/archive.ts`, which Claude is writing now, and a test for the 30 day limit.';
  }
  return [
    'Three files changed since the last commit:',
    '',
    '- `apps/ui/src/state/sidebarRows.ts`: archive days instead of 48 hours',
    '- `packages/protocol/src/bridge.ts`: the two new preferences',
    '- `apps/ui/src/components/SettingsView.tsx`: the Sessions page',
    '',
    'The engine changes are not made yet. Claude is still working on the scheduler in this turn, so check again when it ends.',
  ].join('\n');
}

/** Splits a stubbed answer into word-sized pieces, so it comes in the way a streamed one would. */
export function stubPieces(answer: string): string[] {
  return answer.match(/\S+\s*|\s+/g) ?? [answer];
}

/** Text coming in while Claude answers: more of the answer, or `reset` when it went on to read something first. */
export type AskText = { delta: string } | { reset: true };

/** What a fork's answer used, per model (one question can use more than one, a subagent's for instance). */
export interface AskUsage {
  model: string;
  tokens: TokenCounts;
}

/** How the fork's run ended. */
export interface AskResult {
  answer: string | null;
  /** Why there is no answer. */
  error?: string;
  usage: AskUsage[];
  /** The agent reported no tokens (another provider's look): `usage` is empty because they are unknown, not none. */
  usageUnknown?: boolean;
  /** A companion's run of its own: the tool calls its hook refused, in order. */
  refused?: WorkToolCall[];
  /** A companion's run of its own: the last tool it called, refused or not. */
  lastTool?: WorkToolCall | null;
}

/** A tool call of a companion's run of its own, as the agent made it. */
export interface WorkToolCall {
  name: string;
  input: Record<string, unknown>;
}

/** Steps (model calls) a question gets: enough to read a few files and the git history, not to wander off. */
export const ASK_MAX_TURNS = 12;
/** How long an answer may take, start included (a long conversation takes a while to load). */
export const ASK_TIMEOUT_MS = 300_000;

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * One API response's tokens from an assistant message the SDK streams, keyed by its message id; null without usage
 * or for a message Claude Code wrote itself (`<synthetic>`).
 */
export function readUsage(message: unknown): { key: string; model: string; tokens: TokenCounts } | null {
  const m = message as { id?: unknown; model?: unknown; usage?: Record<string, unknown> | null } | null;
  if (!m || typeof m.id !== 'string' || typeof m.model !== 'string' || m.model === '<synthetic>' || !m.usage) return null;
  const u = m.usage;
  return { key: m.id, model: m.model, tokens: { input: count(u.input_tokens), output: count(u.output_tokens), cacheRead: count(u.cache_read_input_tokens), cacheWrite: count(u.cache_creation_input_tokens) } };
}

/** Responses added up per model, leaving out models that used nothing. */
export function sumByModel(responses: readonly AskUsage[]): AskUsage[] {
  const totals = new Map<string, TokenCounts>();
  for (const { model, tokens } of responses) {
    const total = totals.get(model) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    total.input += tokens.input;
    total.output += tokens.output;
    total.cacheRead += tokens.cacheRead;
    total.cacheWrite += tokens.cacheWrite;
    totals.set(model, total);
  }
  return [...totals].filter(([, t]) => t.input + t.output + t.cacheRead + t.cacheWrite > 0).map(([model, tokens]) => ({ model, tokens }));
}

export interface AskerDeps {
  store: AskStore;
  /** Asks Claude Code: a short-lived fork of the session that writes nothing (`HostManager.ask`). */
  ask(sessionId: string, prompt: string, onText: (text: AskText) => void): Promise<AskResult>;
  /** Sends an answer's progress to the windows. */
  emit(event: AskEvent): void;
  /** Keeps what an answer used, for Usage's Side questions row. */
  recordUsage(sessionId: string, id: string, usage: readonly AskUsage[]): void;
  /** Answer with `stubAnswer` instead of asking Claude Code (the smoke test and the screenshots). */
  stub?: boolean;
  /** Time between the stub's pieces. */
  stubDelayMs?: number;
  log(level: LogLevel, message: string): void;
}

/**
 * Asks questions about a session beside whatever it is doing and keeps them in threads. Nothing here touches the
 * session's turn, its Up next, its transcript, its title or its status, and no notification follows an answer.
 */
export class Asker {
  constructor(private readonly deps: AskerDeps) {}

  /**
   * Starts answering, in `threadId` (a new thread without one, or when it is gone); the answer comes through
   * `emit` with the returned ids. `replaces` is a failed question in the thread that is asked again.
   */
  ask(sessionId: string, question: string, threadId?: string, replaces?: string): { threadId: string; id: string; at: number } {
    const id = randomUUID();
    const at = Date.now();
    let thread = threadId && this.deps.store.has(sessionId, threadId) ? threadId : null;
    if (!thread) {
      thread = randomUUID();
      this.deps.store.addThread(sessionId, { id: thread, title: threadTitle(question), createdAt: at });
    }
    if (replaces) this.deps.store.removeItem(thread, replaces);
    // Read now: a question asked right after this one doesn't wait for this answer.
    const history = this.deps.store.history(thread);
    void this.answer(sessionId, thread, id, question, at, history);
    return { threadId: thread, id, at };
  }

  /** A session's threads, newest first. */
  list(sessionId: string): AskThreadList {
    return { threads: this.deps.store.threads(sessionId) };
  }

  private async answer(sessionId: string, threadId: string, id: string, question: string, at: number, history: AskExchange[]): Promise<void> {
    let result: AskResult;
    const onText = (text: AskText) => this.deps.emit({ sessionId, threadId, id, ...text });
    try {
      result = this.deps.stub ? { answer: await this.stream(onText, stubAnswer(question)), usage: [] } : await this.deps.ask(sessionId, askPrompt(question, history), onText);
    } catch (error) {
      result = { answer: null, error: error instanceof Error ? error.message : String(error), usage: [] };
    }
    if (result.usage.length) {
      try {
        this.deps.recordUsage(sessionId, id, result.usage);
      } catch (error) {
        this.deps.log('warn', `Keeping a side question's tokens failed: ${(error as Error).message}`);
      }
    }
    const answer = result.answer?.trim() ?? '';
    const error = answer ? undefined : (result.error ?? 'Claude had nothing to answer.');
    if (error) this.deps.log('warn', `Side question in ${sessionId} failed: ${error}`);
    try {
      this.deps.store.addItem(sessionId, threadId, { id, question, answer, at, ...(error ? { error } : {}) });
    } catch (e) {
      // The answer is still shown; it just won't be there after a restart.
      this.deps.log('warn', `Keeping a side question failed: ${(e as Error).message}`);
    }
    this.deps.emit(error ? { sessionId, threadId, id, done: true, error } : { sessionId, threadId, id, done: true, answer });
  }

  /** Sends the stub's answer in pieces, as a streamed answer would come. */
  private async stream(onText: (text: AskText) => void, answer: string): Promise<string> {
    for (const piece of stubPieces(answer)) {
      await new Promise((resolve) => setTimeout(resolve, this.deps.stubDelayMs ?? 30));
      onText({ delta: piece });
    }
    return answer;
  }
}
