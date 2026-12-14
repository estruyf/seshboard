import { isReadOnlyTool } from '../../host/sideQuestions.ts';
import { vibeToolCard } from './vibeEvents.ts';

type Loose = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});

/**
 * The shell commands Vibe 3.2.3 runs without asking in its default config, as only reading
 * (`READ_ONLY_COMMANDS_POSIX` and `_WINDOWS` in `vibe/core/tools/builtins/_shell_command_policy.py`).
 */
const READ_COMMANDS: ReadonlySet<string> = new Set([
  'basename', 'cat', 'comm', 'cut', 'date', 'diff', 'dirname', 'du', 'file', 'find', 'fmt', 'fold', 'grep', 'head', 'join', 'jq', 'less', 'ls',
  'md5sum', 'more', 'nl', 'od', 'paste', 'pwd', 'readlink', 'sha1sum', 'sha256sum', 'shasum', 'sort', 'stat', 'sum', 'tac', 'tail', 'tr', 'uname',
  'uniq', 'wc', 'which', 'dir', 'findstr', 'type', 'ver', 'where',
]);

/** The options with which one of those writes a file, runs a command or changes something. */
const WRITES: Record<string, (word: string) => boolean> = {
  find: (w) => /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/.test(w),
  sort: (w) => /^-[^-]*o/.test(w) || w.startsWith('--o'),
  less: (w) => /^-[^-]*[oO]/.test(w) || /^--(log-file|LOG-FILE)/.test(w),
  file: (w) => /^-[^-]*C/.test(w) || w.startsWith('--compile'),
  date: (w) => /^-[^-]*s/.test(w) || w.startsWith('--set'),
  // `uniq in out` writes `out`.
  uniq: () => false,
};

/**
 * The commands of a shell line, as words with their quotes taken off. Null for anything a shell would expand, redirect
 * or run in the background (`$`, backticks, `>`, `<`, `(`, `{`, a lone `&`), or a quote left open. `|`, `||`, `&&`, `;`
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
    } else if ('$`\\<>(){}'.includes(c)) return null;
    else {
      if ('*?['.includes(c)) globbed = true;
      word = (word ?? '') + c;
    }
  }
  if (quote) return null;
  endCommand();
  return commands;
}

/** Whether a shell line only reads: each of its commands one of Vibe's own readers without an option that writes, or a git status, diff, log or show. */
export function vibeCommandReadsOnly(line: string): boolean {
  const commands = commandsOf(line.trim());
  if (!commands) return isReadOnlyTool('Bash', { command: line });
  const run = commands.filter((c) => c.words.length > 0);
  return run.length > 0 && run.every(({ words, globbed }) => {
    const [name, ...args] = words;
    if (!name) return false;
    if (name === 'git') return isReadOnlyTool('Bash', { command: words.join(' ') }) && !globbed;
    if (!READ_COMMANDS.has(name)) return false;
    const writes = WRITES[name];
    if (!writes) return true;
    if (globbed) return false;
    if (name === 'uniq' && args.filter((a) => !a.startsWith('-')).length > 1) return false;
    return !args.some(writes);
  });
}

/**
 * Whether a tool, as its card shows it, only reads: Read, Grep, a shell line of readers, and what Vibe runs by
 * default that touches no file of the project (its to-do list, loading a skill, a question to you, its read-only
 * `explore` subagent). Anything else, an unknown tool included, does not.
 */
export function vibeReadsOnly(card: { name: string; input: Loose }): boolean {
  if (card.name === 'Bash') return vibeCommandReadsOnly(str(card.input.command) ?? '');
  if (isReadOnlyTool(card.name, card.input)) return true;
  if (card.name === 'TodoWrite' || card.name === 'Skill' || card.name === 'AskUserQuestion') return true;
  return card.name === 'Agent' && card.input.subagent_type === 'explore';
}

/** How Vibe says a tool went ahead with no callback: its config allows it, its config bypasses asking, or Smart Approve let it through. */
const UNASKED_SOURCES: ReadonlySet<string> = new Set(['config', 'bypass', 'smart']);

/**
 * Vibe lets a tool run with no `callback/call` when its own config allows it (`[tools.<name>] permission = "always"`,
 * an allowlist, `bypass_tool_permissions`), whatever the session's `ask` policy says, so a read-only guard that sits
 * in the callback never sees it. Its entry says so once it ran (`state.approvalSource`, `state.decision: execute`).
 * The card name of an `effect` entry that ran that way and that `allows` doesn't let through; null for anything else.
 */
export function vibeRanUnasked(entry: Loose, allows: (toolName: string, card: { name: string; input: Loose }) => boolean = (_tool, card) => vibeReadsOnly(card)): string | null {
  if (entry.type !== 'effect') return null;
  const state = obj(entry.state);
  if (!UNASKED_SOURCES.has(str(state.approvalSource) ?? '') || state.decision === 'skip') return null;
  const detail = obj(entry.detail);
  const toolName = str(detail.toolName)?.trim() ?? str(entry.title) ?? '';
  const card = vibeToolCard(toolName, obj(detail.input), { kind: str(detail.kind), agentName: str(detail.agentName) });
  return allows(toolName, card) ? null : card.name;
}

/** What a read-only session says when Vibe ran a tool unasked. */
export const unaskedMessage = (toolName: string, what = 'this read-only step') => `Vibe ran ${toolName} without asking (its own config allows it), so ${what} was stopped.`;
