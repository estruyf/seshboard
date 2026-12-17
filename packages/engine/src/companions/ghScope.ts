/*
 * What a `gh` command reaches: one reading for a companion's own chat (`scopeGuard.ts`, which asks before another
 * repository) and for its runs of its own (`lookGuard.ts`, which refuses one, since nobody is there to ask). Pure.
 */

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

/**
 * `owner/name` from what `gh` takes as a repository (`o/n`, `github.com/o/n`, a URL), lowercased; null for anything
 * else. One on another host keeps its host (`ghe.example/o/n`), so it never passes for the same name on github.com.
 */
export function repoOfArg(arg: string): string | null {
  const value = arg.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const url = /^(?:https?:\/\/|git@)?(?:www\.)?github\.com[/:]([\w.-]+)\/([\w.-]+)/i.exec(value);
  if (url) return `${url[1]}/${url[2]}`.toLowerCase();
  const plain = /^(?:([\w.-]+)\/)?([\w.-]+)\/([\w.-]+)$/.exec(value);
  return plain && !value.startsWith('.') ? `${plain[1] ? `${plain[1]}/` : ''}${plain[2]}/${plain[3]}`.toLowerCase() : null;
}

// --- What a command is --------------------------------------------------------------------------------------------------

const SHELL_META = /[;&|`$<>()\\\n\r]/;
const GH_READ = /^gh (?:(?:pr|issue|run|release|repo|workflow) (?:list|view|status|checks|diff)|auth status|search \S+|api \S+)(?: |$)/;

/**
 * The command as the shell sees its operators: quoted text left out where the shell takes it literally (inside single
 * quotes, and inside double quotes without `$`, a backtick or a backslash), so `--jq '.[] | .title'` has no pipe.
 * Null when a quote is left open.
 */
function outsideQuotes(command: string): string | null {
  let out = '';
  let quoted = '';
  let open: '"' | "'" | null = null;
  for (const char of command) {
    if (open) {
      if (char !== open) quoted += char;
      else {
        // Text in double quotes that the shell would expand is kept, so the check below still sees it.
        out += open === '"' && /[`$\\]/.test(quoted) ? quoted : 'q';
        open = null;
        quoted = '';
      }
    } else if (char === '"' || char === "'") open = char;
    else out += char;
  }
  return open ? null : out;
}

/** Whether a command runs only gh: no shell operator, redirect or expansion outside quoted text. */
function ghOnly(command: string): boolean {
  const bare = outsideQuotes(command);
  return bare !== null && !SHELL_META.test(bare);
}

/** A gh command at any level: only gh, still no other shell. */
export const isGh = (command: string): boolean => /^gh[ \t]/.test(command.trim()) && ghOnly(command.trim());

/** Whether `gh api`'s words give a method, fields or a body, so it may write: `-X POST`, `-XPOST`, `-iXPOST`, `--field=…`. */
const apiWrites = (words: readonly string[]) => words.some((w) => /^-[A-Za-z]*[XfF]/.test(w) || /^--(?:method|field|raw-field|input)(?:=|$)/.test(w));

/** Whether a gh command, as its words, only lists or views: never `gh auth status --show-token`, which prints the login. */
function readsOnly(words: readonly string[]): boolean {
  if (!GH_READ.test(words.join(' '))) return false;
  if (words[1] === 'api') return !apiWrites(words);
  return !(words[1] === 'auth' && words.length > 3);
}

/**
 * A gh command GitHub's built-in source allows at Read: listing and viewing, `gh api` without a method or fields. No
 * other shell; quoted text the shell takes literally (a `--jq` filter) may hold a pipe.
 */
export function isGhRead(command: string): boolean {
  const c = command.trim();
  return ghOnly(c) && readsOnly(shellCommands(c)[0]?.map((w) => w.text) ?? []);
}

// --- What it reaches ----------------------------------------------------------------------------------------------------

/** What a gh command reaches, as far as its words say. */
export interface GhReach {
  /** The repositories it names (`owner/name`, lowercased). */
  repos: string[];
  /** It reads across repositories, in a few words (`gh search across repositories`). */
  across: string | null;
  /** Why the words don't settle which repository it reaches: the chat leaves that to its mode, a run of its own refuses. */
  unclear: string | null;
}

/** The flags that take a value, so the value is never read as a word of the command. */
const VALUE_FLAGS = /^(?:--repo|-R|-X|--method|-H|--header|-f|-F|--field|--raw-field|-q|--jq|-t|--template)$/;
/** `gh api`'s own: an endpoint must not be mistaken for one of their values, nor the other way round. */
const API_VALUE_FLAGS = /^(?:--input|--cache|--hostname|--preview|-p)$/;
/** Flags whose value is text a person reads, where a link to another repository reaches nothing. */
const TEXT_FLAGS = /^(?:--body|-b|--title|--notes|--subject|--jq|-q|--json)$/;
/** Flags that name a repository. */
const REPO_FLAG = /^(?:--repo|-R|--branch-repo)(?:=(.*))?$/;
/** The commands that work on one repository, the one `--repo` or a link names. */
const REPO_GROUPS = ['pr', 'issue', 'run', 'release', 'workflow', 'label', 'cache', 'secret', 'variable', 'ruleset'];
/** `gh repo`'s commands that take the repository as their first word. */
const REPO_TARGETS = ['view', 'clone', 'fork', 'edit', 'sync', 'archive', 'unarchive', 'rename', 'delete', 'set-default'];
/** `gh search`'s switches: what follows one is a search word, not its value. */
const SEARCH_SWITCHES = /^--(?:draft|archived|merged|locked|no-assignee|no-label|no-milestone|no-project|include-prs|web)$/;

/** The words of a `gh` command that are no flag or flag value. */
const positional = (args: readonly string[], api = false) => args.filter((a, i) => !a.startsWith('-') && !VALUE_FLAGS.test(args[i - 1] ?? '') && !(api && API_VALUE_FLAGS.test(args[i - 1] ?? '')));

/** The endpoint of `gh api …`: its first word after `api` that is no flag or flag value. Undefined for other commands. */
export function ghEndpoint(args: readonly string[]): string | undefined {
  const [group, endpoint] = positional(args, true);
  return group === 'api' ? endpoint : undefined;
}

/** What a search's words limit it to: each `repo:`, and whether `org:`, `user:`, OR or brackets may widen it again. */
function searchLimits(texts: readonly string[]): { repos: string[]; wide: boolean; unclear: boolean } {
  const out = { repos: [] as string[], wide: false, unclear: false };
  for (const text of texts) {
    // A quoted phrase is searched for as text: `repo:` in one limits nothing.
    const bare = text.replace(/"[^"]*"/g, '""');
    for (const m of bare.matchAll(/(^|\s)(-?)(repo|org|user|owner):(\S*)/gi)) {
      if (m[2]) continue;
      if (m[3]!.toLowerCase() === 'repo') out.repos.push(m[4]!);
      else out.wide = true;
    }
    if (/(?:^|\s)(?:OR|NOT)(?:\s|$)|[()]/.test(bare)) out.unclear = true;
  }
  return out;
}

/** The repositories a GraphQL query names (`repository(owner: "o", name: "n")`, also through its fields); null when it may reach others. */
function graphqlRepos(args: readonly string[]): string[] | null {
  const fields = new Map(args.flatMap((a) => (/^[\w]+=/.test(a) ? [[a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] as const] : [])));
  const query = fields.get('query') ?? '';
  if (/\bmutation\b|\bviewer\b|\b(?:search|nodes?|organization|user|repositoryOwner)\s*\(/.test(query)) return null;
  const repos = [...query.matchAll(/\brepository\s*\(([^)]*)\)/g)].map((m) => {
    const value = (key: string) => {
      const found = new RegExp(`\\b${key}\\s*:\\s*(?:"([\\w.-]+)"|\\$(\\w+))`).exec(m[1]!);
      return found?.[1] ?? fields.get(found?.[2] ?? '') ?? null;
    };
    const [owner, name] = [value('owner'), value('name')];
    return owner && name ? `${owner}/${name}` : null;
  });
  return repos.length && repos.every((r): r is string => r !== null) ? repos : null;
}

/** What `gh`'s words (without `gh` itself) reach. Pure, and the one reading of them. */
export function ghReach(all: readonly string[]): GhReach {
  const named: string[] = [];
  const reach: GhReach = { repos: [], across: null, unclear: null };
  const unclear = (why: string) => void (reach.unclear ??= why);
  const across = (what: string) => void (reach.across ??= what);
  // After `--` nothing is a flag.
  const end = all.indexOf('--');
  const args = end === -1 ? all : all.slice(0, end);
  const rest = end === -1 ? [] : all.slice(end + 1);
  const api = positional(args)[0] === 'api';
  const words = [...positional(args, api), ...rest];
  const [group, sub, target] = words;
  const endpoint = group === 'api' ? sub : undefined;

  for (const [i, arg] of [...args, ...rest].entries()) {
    const flag = i < args.length ? (REPO_FLAG.exec(arg) ?? /^-[A-Za-z]*R(.+)?$/.exec(arg)) : null;
    if (flag) {
      const value = flag[1] ?? args[i + 1];
      // `gh search` takes several, also as one list.
      if (value !== undefined) named.push(...value.split(','));
      continue;
    }
    if (arg === endpoint) continue;
    const before = args[i - 1] ?? '';
    if (i < args.length && TEXT_FLAGS.test(before) && !(args[i - 2] ?? '').startsWith('-')) continue;
    if (/^https?:\/\//i.test(arg)) {
      const link = URL.canParse(arg) ? new URL(arg) : null;
      const parts = link?.pathname.split('/').filter(Boolean) ?? [];
      if (link && /^(?:www\.)?github\.com$/i.test(link.hostname) && parts.length >= 2) named.push(`${parts[0]}/${parts[1]}`);
      else unclear('a link that is no repository on github.com');
    } else if (/^(?:git@)?(?:www\.)?github\.com[/:]/i.test(arg)) named.push(arg);
  }
  const searches = args.flatMap((a, i) => (/^(?:--search|-S)$/.test(args[i - 1] ?? '') ? [a] : (/^(?:--search=|-S)(.+)$/.exec(a)?.slice(1) ?? [])));

  if (group === 'search') {
    const limits = searchLimits(words.slice(2));
    // A word right after a flag may be that flag's value: it is checked, but doesn't limit the search.
    const limiting = searchLimits([...args.filter((a, i) => !a.startsWith('-') && (!(args[i - 1] ?? '').startsWith('-') || SEARCH_SWITCHES.test(args[i - 1]!))), ...rest]);
    if (limits.wide || args.some((a) => /^--owner(?:=|$)/.test(a)) || (!named.length && !limits.repos.length)) across('gh search across repositories');
    else if (!named.length && !limiting.repos.length) unclear('gh search without --repo');
    if (limits.unclear) unclear('a search with OR, NOT or brackets');
    named.push(...limits.repos);
  } else if (group === 'status') across('gh status across repositories');
  else if (group === 'repo') {
    if (sub === 'list') across('gh repo list');
    else if (sub && REPO_TARGETS.includes(sub)) {
      // Any word that looks like a repository counts; the one it works on must come right after the command.
      named.push(...words.slice(2).filter((w) => !/^https?:/i.test(w) && repoOfArg(w) !== null));
      const at = args.indexOf(sub);
      if (target === undefined || args[at + 1] !== target) unclear('no repository right after the command');
      else if (repoOfArg(target) === null) unclear(`“${target}” without its owner`);
      for (const [i, a] of args.entries()) if (args[i - 1] === '--source') named.push(a);
        else if (a.startsWith('--source=')) named.push(a.slice('--source='.length));
      if (sub === 'fork') unclear('a fork is a new repository');
    } else if (sub === 'create' || !named.length) unclear('no repository named');
  } else if (group === 'api') apiReach();
  else if (group && REPO_GROUPS.includes(group)) {
    if (['secret', 'variable', 'ruleset'].includes(group) && args.some((a) => /^(?:--org|--user|-o|-u)(?:=|$)/.test(a) || /^-[ou]./.test(a))) unclear('an organization’s or a user’s settings');
    if (group === 'issue' && sub === 'transfer') {
      if (words.length === 4) named.push(words[3]!);
      else unclear('where the issue goes');
    }
    if (group === 'label' && sub === 'clone' && target) named.push(target);
    if (!named.length) unclear('no repository named');
    const limits = searchLimits(searches);
    if (limits.wide || limits.unclear) unclear('a search that may reach other repositories');
    named.push(...limits.repos);
  } else if (!(group === 'auth' && sub === 'status' && args.length === 2)) unclear(`gh ${group ?? ''}`.trim());

  function apiReach(): void {
    if (words.length !== 2) unclear('no single endpoint');
    if (args.some((a) => /^--hostname(?:=|$)/.test(a))) unclear('another host');
    let value = endpoint ?? '';
    if (/^https?:\/\//i.test(value)) {
      const full = /^https:\/\/api\.github\.com(\/.*)$/i.exec(value);
      if (!full) return unclear('a link that is no repository on github.com');
      value = full[1]!;
    }
    value = value.replace(/^\//, '');
    const [path = '', query = ''] = [value.split('?')[0], value.slice(value.indexOf('?') + 1 || value.length)];
    // GitHub may read `repos/a/b/../../c/d` as another repository.
    if (/%|\/\/|(?:^|\/)\.\.?(?:\/|$)/.test(path)) unclear('an unusual endpoint');
    if (path === 'graphql') {
      const repos = graphqlRepos(args);
      if (repos) named.push(...repos);
      else across('gh api graphql');
      // A query can go from one repository to any other, through its owner or its forks.
      return unclear('GraphQL can reach any repository; use gh api repos/owner/name/…');
    }
    if (/^search\//.test(path)) {
      const texts = [...new URLSearchParams(query).getAll('q'), ...args.flatMap((a) => (/^q=/.test(a) ? [a.slice(2)] : []))];
      const limits = searchLimits(texts);
      if (limits.wide || !limits.repos.length) across('gh api search');
      if (limits.unclear || texts.length > 1) unclear('a search with OR, NOT or brackets');
      named.push(...limits.repos);
      return;
    }
    if (/^(?:user|users\/[^/]+|orgs\/[^/]+)\/repos\b/.test(path) || path === 'repositories') return across('gh api across repositories');
    const repo = /^repos\/([^/]+)\/([^/]+)/.exec(path);
    if (repo && !repo[1]!.includes('{') && !repo[2]!.includes('{') && !repo[1]!.startsWith(':')) named.push(`${repo[1]}/${repo[2]}`);
    // Who is signed in, and what is left of the rate limit: no repository at all.
    else if (!(['user', 'rate_limit'].includes(path) && !apiWrites(args))) unclear(`gh api ${path || 'without an endpoint'}`);
  }

  for (const value of named) {
    const repo = repoOfArg(value);
    // A name without its owner (`gh repo view app`) can't be told apart.
    if (repo === null) unclear(`“${value}” is no owner/name`);
    else if (!reach.repos.includes(repo)) reach.repos.push(repo);
  }
  return reach;
}

/** Why a `gh` command (its words without `gh`) reaches outside `repos`, or null when it doesn't, or the words don't say. */
export function ghOutside(args: readonly string[], repos: readonly string[]): string | null {
  const reach = ghReach(args);
  const other = reach.repos.find((r) => !repos.includes(r));
  return reach.across ?? (other ? `gh on ${other}` : null);
}

// --- A run of its own ---------------------------------------------------------------------------------------------------

/** The repositories a run may use through gh. */
export interface GithubScope {
  /** `owner/name`, lowercased, with a renamed repository's old and new name: what it may read and, at Act, change. */
  repos: readonly string[];
  /** Reading goes to any repository you can access (All I can access). Never widens what it may change. */
  readAll: boolean;
}

/** How many repositories a refusal lists: the run's prompt has them all. */
const LISTED = 30;

/** What a refusal says back: the repositories it may use, so the agent corrects itself in one step. */
function refusal(why: string, scope: GithubScope, writes: boolean): string {
  if (!scope.repos.length) return `Refused: ${why}. None of your projects has a GitHub repository, so there is none you may ${scope.readAll ? 'change' : 'use'}. Do not search wider: say so in your result.`;
  const names = scope.repos.slice(0, LISTED).join(', ') + (scope.repos.length > LISTED ? ` and ${scope.repos.length - LISTED} more, named in your prompt` : '');
  return `Refused: ${why}. ${scope.readAll && writes ? 'You may read any repository, but change only' : 'GitHub covers only'} these here: ${names}. Name one, such as gh pr list --repo ${scope.repos[0]}. Do not try others.`;
}

const ONE_COMMAND = 'Refused: run gh by itself, one command per call, without pipes, redirects, variables or brackets. Filter with --json and --jq.';
const READS_ONLY = 'Refused: GitHub is for reading in this run (list, view, status, checks, diff, search, and gh api without a method or fields). Say what you would change instead.';

/** Why one gh command (its words without `gh`) may not run at `level`, or null when it may. */
function wordsRefusal(args: readonly string[], level: 'read' | 'act', scope: GithubScope): string | null {
  const reads = readsOnly(['gh', ...args]);
  if (level === 'read' && !reads) return READS_ONLY;
  if (reads && scope.readAll) return null;
  const reach = ghReach(args);
  const other = reach.repos.find((r) => !scope.repos.includes(r));
  const why = reach.across ?? (other ? `${other} is not one of them` : reach.unclear);
  return why ? refusal(why, scope, !reads) : null;
}

/**
 * Why a run of its own may not run this gh command, or null when it may: one gh command, that only reads at `read`, and
 * only on the repositories of `scope`. A command whose repository can't be told is refused: nobody is there to ask.
 */
export function ghRefusal(command: string, level: 'read' | 'act', scope: GithubScope): string | null {
  const c = command.trim();
  // Brackets outside quotes expand to more words than these (`--repo {a/b,c/d}`).
  if (!isGh(c) || /[{}]/.test(outsideQuotes(c) ?? '{')) return ONE_COMMAND;
  return wordsRefusal(shellCommands(c)[0]!.slice(1).map((w) => w.text), level, scope);
}

/** gh as a word of a command line, wherever it stands (`xargs gh`, `$(gh …)`, `/opt/homebrew/bin/gh`). */
const GH_WORD = /(?:^|[\s;&|(`"'=/])gh(?=\s)/g;

/**
 * The same for a skill's shell, where gh may be one command of several (`gh … | jq …`): each is checked by itself, and a
 * gh that is not a command of its own (`xargs gh`, `$(gh …)`) is refused, since its words can't be read. Null too for a
 * command line without gh.
 */
export function shellGhRefusal(command: string, level: 'read' | 'act', scope: GithubScope): string | null {
  const runs = shellCommands(command).filter((words) => words[0]?.text === 'gh');
  if (runs.length !== (command.match(GH_WORD) ?? []).length) return ONE_COMMAND;
  // `shellCommands` reads no escaped quote, so the words after one may not be what gh gets.
  if (runs.length && command.includes('\\"')) return ONE_COMMAND;
  for (const words of runs) {
    if (words.some((w) => /[$`]/.test(w.text) || (!w.quoted && /[{}()]/.test(w.text)))) return ONE_COMMAND;
    const why = wordsRefusal(words.slice(1).map((w) => w.text), level, scope);
    if (why) return why;
  }
  return null;
}
