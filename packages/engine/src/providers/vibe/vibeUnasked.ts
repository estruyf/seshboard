import { isReadOnlyTool } from '../../host/sideQuestions.ts';
import { vibeToolCard } from './vibeEvents.ts';

type Loose = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});

/**
 * The shell commands Vibe 3.2.3 runs without asking in its default config, as only reading
 * (`READ_ONLY_COMMANDS_POSIX` and `_WINDOWS` in `vibe/core/tools/builtins/_shell_command_policy.py`), less those that
 * can run a program in ways a list of options can't keep up with: `less` and `more` (a lesskey's `LESSOPEN`, from
 * `--lesskey-content`, `--lesskey-src` or `-k`), `date` (sets the clock, by option or a bare argument on macOS) and
 * `file` (`-C` writes, `-z` runs decompressors). Without them a run unasked stops the turn.
 */
const READ_COMMANDS: ReadonlySet<string> = new Set([
  'basename', 'cat', 'comm', 'cut', 'diff', 'dirname', 'du', 'find', 'fmt', 'fold', 'grep', 'head', 'join', 'jq', 'ls',
  'md5sum', 'nl', 'od', 'paste', 'pwd', 'readlink', 'sha1sum', 'sha256sum', 'shasum', 'sort', 'stat', 'sum', 'tac', 'tail', 'tr', 'uname',
  'uniq', 'wc', 'which', 'dir', 'findstr', 'type', 'ver', 'where',
]);

/**
 * The options with which one of those writes a file, runs a program or changes something. A long option is matched by
 * its shortest unique prefix, as these tools take one (`--co` is sort's `--compress-program`, which runs a program).
 */
const WRITES: Record<string, (word: string) => boolean> = {
  find: (w) => /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/.test(w),
  sort: (w) => /^-[^-]*o/.test(w) || /^--(o|co)/.test(w),
  // `uniq in out` writes `out`.
  uniq: () => false,
};

/**
 * The commands of a POSIX shell line, as words with their quotes taken off. Null for anything a shell would expand, redirect
 * or run in the background (`$`, backticks, `>`, `<`, `(`, `{`, a lone `&`), a comment (`#`: a quote in it would hide
 * the commands after it), or a quote left open. `|`, `||`, `&&`, `;`
 * and a newline split commands. `globbed` marks a command with an unquoted `*`, `?` or `[`, which could match a file named like an option.
 */
function commandsOf(line: string): Array<{ words: string[]; globbed: boolean }> | null {
  const commands: Array<{ words: string[]; globbed: boolean }> = [];
  let words: string[] = [];
  let word: string | null = null;
  let globbed = false;
  let quote: '"' | "'" | null = null;
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endCommand = () => {
    endWord();
    commands.push({ words, globbed });
    words = [];
    globbed = false;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote === "'") {
      if (c === "'") quote = null;
      else word = (word ?? '') + c;
      continue;
    }
    if (quote === '"') {
      if (c === '$' || c === '`' || c === '\\') return null;
      if (c === '"') quote = null;
      else word = (word ?? '') + c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      word ??= '';
    } else if (c === ' ' || c === '\t') endWord();
    else if (c === ';' || c === '\n' || c === '\r') endCommand();
    else if (c === '|') {
      if (line[i + 1] === '|') i++;
      endCommand();
    } else if (c === '&') {
      if (line[i + 1] !== '&') return null;
      i++;
      endCommand();
    } else if ('$`\\<>(){}#'.includes(c)) return null;
    else {
      if ('*?['.includes(c)) globbed = true;
      word = (word ?? '') + c;
    }
  }
  if (quote) return null;
  endCommand();
  return commands;
}

/**
 * On Windows Vibe's shell tool runs PowerShell (or Git Bash where it is installed, `windows_shell.py`), whose quoting,
 * escapes (a backtick) and separators differ from a POSIX shell's: there a line is taken only as one command of plain
 * words, with no quote, separator or sign either shell gives a meaning (letters, digits, spaces, `. _ - / \ : = , +`, and a glob).
 */
const WINDOWS_PLAIN = /^[A-Za-z0-9_ .\-/\\:=,+*?]+$/;

/** One command, as words, only reads: one of Vibe's own readers without an option that writes, or a git status, diff, log or show in `cwd` (a git read counts only where the repository's config runs no program, so no folder refuses it). */
async function commandReadsOnly(words: string[], globbed: boolean, cwd: string | null): Promise<boolean> {
  const [name, ...args] = words;
  if (!name) return false;
  if (name === 'git') return !globbed && isReadOnlyTool('Bash', { command: words.join(' ') }, cwd);
  if (!READ_COMMANDS.has(name)) return false;
  const writes = WRITES[name];
  if (!writes) return true;
  if (globbed) return false;
  // After `--` an output file may start with `-`, so `--` is refused rather than counted.
  if (name === 'uniq' && (args.includes('--') || args.filter((a) => !a.startsWith('-')).length > 1)) return false;
  // A backslash hides an option from the check but not from bash (Git Bash on Windows lets one through): `\-delete` is `-delete`.
  return !args.some((a) => writes(a) || writes(a.replace(/\\/g, '')));
}

/** Whether a shell line only reads: each of its commands one that `commandReadsOnly` takes. `platform` says which shell runs it, `cwd` the folder it runs in. */
export async function vibeCommandReadsOnly(line: string, platform: NodeJS.Platform = process.platform, cwd: string | null = null): Promise<boolean> {
  const trimmed = line.trim();
  if (platform === 'win32') return WINDOWS_PLAIN.test(trimmed) && commandReadsOnly(trimmed.split(/\s+/), /[*?]/.test(trimmed), cwd);
  const commands = commandsOf(trimmed);
  if (!commands) return false;
  const run = commands.filter((c) => c.words.length > 0);
  for (const { words, globbed } of run) if (!(await commandReadsOnly(words, globbed, cwd))) return false;
  return run.length > 0;
}

/**
 * Whether a tool, as its card shows it, only reads: Read, Grep, a shell line of readers, and what Vibe runs by
 * default that touches no file of the project (its to-do list, loading a skill, a question to you, its read-only
 * `explore` subagent). Anything else, an unknown tool included, does not.
 */
export async function vibeReadsOnly(card: { name: string; input: Loose }, cwd: string | null, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  if (card.name === 'Bash') return vibeCommandReadsOnly(str(card.input.command) ?? '', platform, cwd);
  if (await isReadOnlyTool(card.name, card.input, cwd)) return true;
  if (card.name === 'TodoWrite' || card.name === 'Skill' || card.name === 'AskUserQuestion') return true;
  return card.name === 'Agent' && card.input.subagent_type === 'explore';
}

/** How Vibe says a callback was answered (`approval_source` in Vibe 3.2.3's `app_server/models.py`: `config`, `smart`, `user`, `bypass`, `never`): every other value means no callback was. */
const ANSWERED = 'user';

/**
 * Vibe lets a tool run with no `callback/call` when its own config allows it (`[tools.<name>] permission = "always"`,
 * an allowlist, `bypass_tool_permissions`), whatever the session's `ask` policy says, so a read-only guard that sits
 * in the callback never sees it. Its entry says so once it ran (`state.approvalSource`, `state.decision: execute`).
 * The card name of an `effect` entry that ran that way and that `allows` doesn't let through; null for anything else.
 */
export async function vibeRanUnasked(entry: Loose, allows: (toolName: string, card: { name: string; input: Loose }) => Promise<boolean> = (_tool, card) => vibeReadsOnly(card, null)): Promise<string | null> {
  if (entry.type !== 'effect') return null;
  const state = obj(entry.state);
  // Not there yet: it comes in the patch that ends the call (`history/entryUpdated`).
  const source = str(state.approvalSource);
  if (!source || source === ANSWERED || state.decision === 'skip') return null;
  const detail = obj(entry.detail);
  const toolName = str(detail.toolName)?.trim() ?? str(entry.title) ?? '';
  const card = vibeToolCard(toolName, obj(detail.input), { kind: str(detail.kind), agentName: str(detail.agentName) });
  return (await allows(toolName, card)) ? null : card.name;
}

/** What a read-only session says when Vibe ran a tool unasked. */
export const unaskedMessage = (toolName: string, what = 'this read-only step') => `Vibe ran ${toolName} without asking (its own config allows it), so ${what} was stopped.`;
