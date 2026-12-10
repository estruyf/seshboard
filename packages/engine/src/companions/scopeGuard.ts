import { posix, win32 } from 'node:path';
import { isSameOrInside, type CompanionReach, type RuleChoice } from '@seshboard/protocol';
import { inTempFolder, type TempScope } from './tempFolders.ts';

/**
 * What the companion's scope hook says about one tool call: refuse it, show its card whatever the settings say, or go
 * on. `outside` is the full path that made it refuse or ask, when a path did (not a `gh` repository, not `~` without a
 * home folder): the companion turns it into the card's "Always allow" folder (`reachFolders.ts`). `folder` is that
 * offer, set by the companion, never by this pure check.
 */
export type ScopeCheck = { decision: 'deny' | 'ask'; reason: string; outside?: string; folder?: string } | null;

/** The tools that take a file or folder, and the fields they take it in. */
const PATH_FIELDS: Record<string, readonly string[]> = {
  Read: ['file_path'],
  Write: ['file_path'],
  Edit: ['file_path'],
  MultiEdit: ['file_path'],
  NotebookRead: ['notebook_path'],
  NotebookEdit: ['notebook_path'],
  Grep: ['path'],
  Glob: ['path', 'pattern'],
  LS: ['path'],
};

/** Said when a companion reaches for a folder outside its projects. */
export const OUT_OF_SCOPE_REASON = 'That folder is outside your projects. Work only in the projects you reach (list_projects names them) and your own folder. If the user needs another project, say so: they add it in Settings › Companions.';
/** Said on the card of a file tool outside its projects and folders, when the card can offer to always allow its folder. */
export const outsideFileReason = (folder: string) => `This reaches outside the companion’s projects and folders. Allow it once, or always allow ${folder}.`;
/** Said on the card of each of its shell commands while its Run shell commands rule is Ask (the default). */
export const SHELL_REASON = 'A companion asks before every command it runs, also read-only ones, until Run shell commands is allowed in its Rules.';
/** Said when its Run shell commands rule is Block. */
export const SHELL_BLOCKED_REASON = 'The user blocked shell commands for you in your Rules. Use your tools, or start a session in the project for the work.';
/** Said on the card of a command that reaches outside its projects while its rule allows commands (its reach is Its projects). */
export const shellOutsideReason = (what: string) => `This command reaches outside the companion’s projects (${what}), so it asks even though shell commands are allowed.`;

/** What the companion's own shell may do: its Run shell commands rule, and its projects' GitHub repositories (`owner/name`, lowercased). */
export interface ShellScope {
  rule: RuleChoice;
  repos: readonly string[];
}

/** The folder a glob pattern starts in: its part before the first wildcard. */
function globBase(pattern: string): string {
  const wild = pattern.search(/[*?[{]/);
  if (wild === -1) return pattern;
  const head = pattern.slice(0, wild);
  return head.slice(0, Math.max(head.lastIndexOf('/'), head.lastIndexOf('\\')) + 1) || head;
}

/**
 * A companion's own session reaches only its projects (as they are now), the folders you chose (its reach `folders`,
 * passed in `roots` like projects) and its own folder: a tool that takes a path
 * outside them is refused, whether it reads or writes. Its shell commands follow its Run shell commands rule: Ask (the
 * default) puts every one on its card, also one your settings or Claude Code would let through (a read-only `gh` or
 * `git` can still read any repository); Block refuses them; Allow leaves them to the chat's mode, except a command that
 * plainly reaches outside its projects, which still asks. `roots` are the folders it may use, `cwd` its own folder
 * (relative paths start there). Pure: the platform and home folder are parameters.
 *
 * With its reach set to `anywhere`, the folders are no limit: path tools go on to the usual permissions wherever they
 * point, and an allowed command is left to the chat's mode whatever it reaches. Ask and Block on its shell stay.
 *
 * The system's temporary folders (`temp`, plus `/tmp` and the like on POSIX) and `/dev/null` and its kind always
 * count as within reach, for path tools and commands alike: a build log in `/tmp` reaches no other project.
 */
export function companionScopeCheck(name: string, input: Record<string, unknown>, cwd: string, roots: readonly string[], platform: string = process.platform, home = '', shell: ShellScope = { rule: 'ask', repos: [] }, reach: CompanionReach = 'projects', temp: TempScope = { folders: [] }): ScopeCheck {
  if (name === 'Bash' || name === 'PowerShell') {
    if (shell.rule === 'block') return { decision: 'deny', reason: SHELL_BLOCKED_REASON };
    if (shell.rule === 'ask') return { decision: 'ask', reason: SHELL_REASON };
    if (reach === 'anywhere') return null;
    // Allowed: the chat's own mode decides, unless the command plainly reaches outside its projects.
    const command = typeof input.command === 'string' ? input.command : '';
    const outside = shellOutside(command, cwd, roots, shell.repos, name === 'PowerShell' ? 'win32' : platform, home, temp);
    return outside ? { decision: 'ask', reason: shellOutsideReason(outside.what), ...(outside.path ? { outside: outside.path } : {}) } : null;
  }
  const fields = PATH_FIELDS[name];
  if (!fields || reach === 'anywhere') return null;
  const path = platform === 'win32' ? win32 : posix;
  for (const field of fields) {
    const raw = input[field];
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let value = raw.trim();
    if (HARMLESS_PATHS.includes(value)) continue;
    // A Glob pattern without a folder of its own searches under `path`, or the session's folder: that is checked as `path`.
    if (field === 'pattern') {
      value = globBase(value);
      if (!path.isAbsolute(value) && !value.startsWith('~')) continue;
    }
    if (value === '~' || value.startsWith('~/') || value.startsWith('~\\')) {
      if (!home) return { decision: 'deny', reason: OUT_OF_SCOPE_REASON };
      value = path.join(home, value.slice(1));
    }
    // Resolved, so `..` can't climb out of a project that the folder seems to start in.
    const full = path.resolve(cwd, value);
    const inside = (p: string) => roots.some((root) => isSameOrInside(p, root));
    if (!inside(full) && !inTempFolder(full, platform, temp, inside)) return { decision: 'deny', reason: OUT_OF_SCOPE_REASON, outside: full };
  }
  return null;
}

// --- Its shell, once allowed ------------------------------------------------------------------------------------------

/** One word of a command line, and whether it was quoted (a quoted word is often a pattern, not a path). */
interface Word {
  text: string;
  quoted: boolean;
}

/**
 * The simple commands of a command line, each as its words: split on `;`, `&&`, `||`, `|`, `&` and new lines, with
 * quotes kept together. Deliberately simple: no expansions, no subshells. What it can't read stays unchecked.
 */
export function shellCommands(line: string, backslashEscapes = true): Word[][] {
  const commands: Word[][] = [];
  let words: Word[] = [];
  let text = '';
  let quoted = false;
  let started = false;
  const endWord = () => {
    if (started) words.push({ text, quoted });
    text = '';
    quoted = false;
    started = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "'" || c === '"') {
      const close = line.indexOf(c, i + 1);
      const end = close === -1 ? line.length : close;
      text += line.slice(i + 1, end);
      quoted = true;
      started = true;
      i = end;
    } else if (backslashEscapes && c === '\\' && i + 1 < line.length && line[i + 1] !== '\n') {
      text += line[++i];
      started = true;
    } else if (c === ';' || c === '|' || c === '&' || c === '\n') {
      endCommand();
    } else if (c === ' ' || c === '\t' || c === '\r') {
      endWord();
    } else {
      text += c;
      started = true;
    }
  }
  endCommand();
  return commands;
}

/** `owner/name` from what `gh` takes as a repository (`o/n`, `github.com/o/n`, a URL), lowercased; null for anything else. */
export function repoOfArg(arg: string): string | null {
  const value = arg.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const url = /^(?:https?:\/\/|git@)?(?:www\.)?github\.com[/:]([\w.-]+)\/([\w.-]+)/i.exec(value);
  if (url) return `${url[1]}/${url[2]}`.toLowerCase();
  const plain = /^(?:[\w.-]+\/)?([\w.-]+)\/([\w.-]+)$/.exec(value);
  return plain && !value.startsWith('.') ? `${plain[1]}/${plain[2]}`.toLowerCase() : null;
}

/** Paths that are no one's files: reading or writing them reaches no other project. */
const HARMLESS_PATHS = ['/dev/null', '/dev/stdin', '/dev/stdout', '/dev/stderr', 'NUL', '$null'];
/** Commands whose first word that is no flag is a pattern or a script, not a path (and so is the word after `-e`). */
const PATTERN_COMMANDS = ['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'sed', 'awk', 'jq', 'Select-String'];
/** The commands that change the shell's folder. */
const CD_COMMANDS = ['cd', 'pushd', 'chdir', 'Set-Location', 'sl', 'Push-Location'];

/**
 * Why a command plainly reaches outside a companion's projects, in a few words, or null when nothing in it does (or the
 * check can't tell: then the chat's mode decides, and its system text tells it to stay in its projects). Looks for an
 * absolute, `~` or `..` path outside `roots`, a `cd` (or `git -C`) outside them, and `gh` naming a repository that is
 * none of `repos`, or reading across repositories (`gh search`, `gh repo list`, `gh status`, `gh api` on search or a
 * list of repositories). Pure.
 */
export function shellReachesOutside(line: string, cwd: string, roots: readonly string[], repos: readonly string[], platform: string = process.platform, home = '', temp: TempScope = { folders: [] }): string | null {
  return shellOutside(line, cwd, roots, repos, platform, home, temp)?.what ?? null;
}

/**
 * `shellReachesOutside`, with the full path that reaches outside when a path does (a word, or a `cd` or `git -C`
 * target): null for `~` without a home folder and for `gh` on another repository, which no folder stands for. The
 * system's temporary folders (`temp`, plus `/tmp` and the like on POSIX) count as inside.
 */
export function shellOutside(line: string, cwd: string, roots: readonly string[], repos: readonly string[], platform: string = process.platform, home = '', temp: TempScope = { folders: [] }): { what: string; path: string | null } | null {
  const path = platform === 'win32' ? win32 : posix;
  const inRoots = (full: string) => roots.some((root) => isSameOrInside(full, root));
  const inside = (full: string) => inRoots(full) || inTempFolder(full, platform, temp, inRoots);
  /** A word as a full path, when it plainly is one: absolute, `~`, `$HOME`, or a relative one that climbs with `..`. */
  const asPath = (raw: string, from: string, always = false): string | null => {
    let value = raw.replace(/^\d*>>?|^</, '').replace(/^--?[\w-]+=/, '');
    if (!value || HARMLESS_PATHS.includes(value) || /^[a-z][\w+.-]*:\/\//i.test(value)) return null;
    value = globBase(value);
    const homeLike = /^(?:~|\$HOME|\$\{HOME\}|\$env:USERPROFILE)(?=$|[\\/])/i.exec(value);
    if (homeLike) {
      if (!home) return '~';
      value = path.join(home, value.slice(homeLike[0].length) || '.');
    }
    const climbs = /(?:^|[\\/])\.\.(?:$|[\\/])/.test(value);
    if (!always && !homeLike && !path.isAbsolute(value) && !climbs) return null;
    return path.resolve(from, value);
  };
  let here = cwd;
  // PowerShell and cmd keep backslashes: they are Windows' folder separators there.
  for (const words of shellCommands(line, platform !== 'win32')) {
    // Leading `NAME=value` settings are not the command.
    let start = 0;
    while (start < words.length && !words[start]!.quoted && /^[A-Za-z_]\w*=/.test(words[start]!.text)) start++;
    const [command, ...args] = words.slice(start);
    if (!command) continue;
    const name = command.text;
    if (CD_COMMANDS.some((cd) => cd.toLowerCase() === name.toLowerCase())) {
      const target = args.find((a) => !a.text.startsWith('-'));
      if (target?.text === '-') continue;
      const full = target ? asPath(target.text, here, true) : home ? home : null;
      if (full === '~' || (full !== null && !inside(full))) return { what: `cd to ${target?.text ?? '~'}`, path: full === '~' ? null : full };
      if (full) here = full;
      continue;
    }
    // gh api's endpoint (`/repos/o/n`) is no folder: gh's own check reads it.
    const endpoint = name === 'gh' ? ghEndpoint(args.map((a) => a.text)) : undefined;
    const pattern = PATTERN_COMMANDS.includes(name) ? args.findIndex((a, i) => !a.text.startsWith('-') && !/^(?:-e|--regexp|-f|--file)$/.test(args[i - 1]?.text ?? '')) : -1;
    for (const [i, word] of args.entries()) {
      if (word.text === endpoint || i === pattern || (pattern !== -1 && /^(?:-e|--regexp)$/.test(args[i - 1]?.text ?? ''))) continue;
      // A quoted word with spaces or pattern characters is text (a regex, a message), not a path.
      if (word.quoted && /[\s^$|()[\]{}+]/.test(word.text)) continue;
      const always = name === 'git' && args[i - 1]?.text === '-C';
      const full = asPath(word.text, here, always);
      if (full === '~' || (full !== null && !inside(full))) return { what: word.text, path: full === '~' ? null : full };
    }
    if (name === 'gh') {
      const outside = ghOutside(args.map((a) => a.text), repos);
      if (outside) return { what: outside, path: null };
    }
  }
  return null;
}

/** The words of a `gh` command that are no flag or flag value. */
const ghPositional = (args: readonly string[]) => args.filter((a, i) => !a.startsWith('-') && !/^(?:--repo|-R|-X|--method|-H|--header|-f|-F|--field|--raw-field|-q|--jq|-t|--template)$/.test(args[i - 1] ?? ''));

/** The endpoint of `gh api …`: its first word after `api` that is no flag or flag value. Undefined for other commands. */
function ghEndpoint(args: readonly string[]): string | undefined {
  const [group, endpoint] = ghPositional(args);
  return group === 'api' ? endpoint : undefined;
}

/** Why a `gh` command reaches outside `repos`, or null. */
function ghOutside(args: readonly string[], repos: readonly string[]): string | null {
  const named: string[] = [];
  for (const [i, arg] of args.entries()) {
    const flag = /^(?:--repo|-R)(?:=(.*))?$/.exec(arg) ?? /^-R(.+)$/.exec(arg);
    if (flag) {
      const value = flag[1] ?? args[i + 1];
      if (value !== undefined) named.push(value);
    } else if (/github\.com[/:][\w.-]+\/[\w.-]+/i.test(arg)) named.push(arg);
  }
  const [group, sub, target] = ghPositional(args);
  if (group === 'search' && named.length === 0) return 'gh search across repositories';
  if (group === 'status') return 'gh status across repositories';
  if (group === 'repo' && sub === 'list') return 'gh repo list';
  if (group === 'repo' && sub && target && ['view', 'clone', 'fork', 'edit', 'sync', 'archive', 'unarchive', 'rename', 'delete', 'set-default'].includes(sub)) named.push(target);
  const endpointArg = ghEndpoint(args);
  if (endpointArg) {
    const endpoint = endpointArg.replace(/^\//, '').split('?')[0]!;
    if (/^search\//.test(endpoint)) return 'gh api search';
    if (/^(?:user|users\/[^/]+|orgs\/[^/]+)\/repos\b/.test(endpoint) || endpoint === 'repositories') return 'gh api across repositories';
    const repo = /^repos\/([^/]+)\/([^/]+)/.exec(endpoint);
    if (repo && !repo[1]!.includes('{') && !repo[2]!.includes('{') && !repo[1]!.startsWith(':')) named.push(`${repo[1]}/${repo[2]}`);
  }
  // A name without its owner (`gh repo view app`) can't be told apart: the chat's mode decides it.
  for (const value of named) {
    const repo = repoOfArg(value);
    if (repo !== null && !repos.includes(repo)) return `gh on ${repo}`;
  }
  return null;
}
