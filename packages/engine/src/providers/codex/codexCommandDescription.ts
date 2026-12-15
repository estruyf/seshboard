/**
 * A short description for a command Codex ran, for its card's line. Claude Code's Bash calls carry a `description`;
 * Codex's commands carry none, so a card showed the raw command: settings in front (`COREPACK_HOME=… pnpm lint`), a
 * script in a heredoc, a login shell around it all. The description is only what the card's line says: the card keeps
 * the command as it ran, and opening the card shows it whole. Reading here is loose (no shell ever runs it), so when in
 * doubt a part keeps its own text: a label may be long, but it never hides a pipe, a write or a delete.
 */

/** A login shell around a command, with its quotes: `/bin/zsh -lc '…'`. */
const LOOSE_WRAP = /^\/(?:usr\/)?bin\/(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/;

/**
 * `NAME=value` in front of a command, then the space after it. Each branch starts with a different character and the
 * unquoted one takes one character at a time, so the match is linear on any input (no nested quantifier).
 */
const SETTING = /^[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"(?:[^"\\]|\\.)*"|[^\s'"])*\s+/;

/** The interpreters a heredoc is often a script for, by the name the description gives the script. */
const SCRIPTS: Record<string, string> = {
  python: 'Python',
  python3: 'Python',
  node: 'Node',
  bun: 'Bun',
  deno: 'Deno',
  ruby: 'Ruby',
  perl: 'Perl',
  php: 'PHP',
  bash: 'shell',
  sh: 'shell',
  zsh: 'shell',
  osascript: 'AppleScript',
  psql: 'SQL',
  sqlite3: 'SQL',
};

/** Programs whose part is never cut short, because their arguments say what they remove, move or kill. */
const NEVER_SHORT = new Set(['rm', 'rmdir', 'mv', 'dd', 'sudo', 'kill', 'pkill', 'killall', 'shred', 'truncate', 'chmod', 'chown']);

/** Flags a short part keeps, because they make a command destructive (`git push --force`, `git reset --hard`, `rm -rf`). */
const KEPT_FLAG = /^(?:--force(?:-with-lease)?|--hard|--delete|--no-verify|--mirror|-D|-[A-Za-z]*f[A-Za-z]*)$/;

/** Flags of common programs that take the next word as their value (`git -C repo`, `pnpm --filter app`). */
const FLAG_WITH_VALUE = new Set(['-C', '-c', '--filter', '-F', '--dir', '--prefix', '--repo', '-R', '--cwd', '-w', '--workspace']);

/** How many parts a description names before it says how many more there are. */
const MAX_PARTS = 3;

/** How much of one line is read: enough for any description, and it keeps the regexes fast on a huge line. */
const MAX_LINE = 2000;

/** The last part of a path, of either platform's form. */
const fileName = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;

/** A shell word without its quotes, loosely (`'a b'` is `a b`). */
const unquote = (word: string) => word.replace(/^(['"])([\s\S]*)\1$/, '$2');

/** The command inside any login shells, loosely unquoted: enough for a description, never for running. */
function unwrap(command: string): string {
  let current = command.trim();
  for (let depth = 0; depth < 8; depth++) {
    const m = LOOSE_WRAP.exec(current);
    if (!m) break;
    current = (m[1] === "'" ? m[2]!.replace(/'\\''/g, "'") : m[2]!.replace(/\\(["\\$`])/g, '$1')).trim();
  }
  return current;
}

/** Calls `visit` with each index of `text` outside quotes (a backslash escapes the next character), until it returns true. */
function outsideQuotes(text: string, visit: (i: number) => boolean | void): void {
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if (c === "'" || c === '"') {
      quote = c;
    } else if (c === '\\') {
      i++;
    } else if (visit(i)) {
      return;
    }
  }
}

/** Whether `text` has any of `chars` outside quotes. */
function hasUnquoted(text: string, chars: string): boolean {
  let found = false;
  outsideQuotes(text, (i) => (found = chars.includes(text[i]!)));
  return found;
}

/** A heredoc's start in a line, outside quotes, not a here-string (`<<<`) and not a shift: where it is, its tag and whether it is `<<-`. */
function heredocAt(line: string): { index: number; tag: string; dash: boolean } | null {
  let found: { index: number; tag: string; dash: boolean } | null = null;
  outsideQuotes(line, (i) => {
    if (line[i] !== '<' || line[i + 1] !== '<' || line[i - 1] === '<' || line[i + 2] === '<') return false;
    // A shift in arithmetic (`$((1 << n))`) is no heredoc.
    const before = line.slice(0, i);
    if (before.split('$((').length > before.split('))').length) return false;
    const m = /^<<(-?)\s*(['"]?)([A-Za-z_][\w-]*)\2/.exec(line.slice(i, i + 80));
    if (m) found = { index: i, tag: m[3]!, dash: m[1] === '-' };
    return !!m;
  });
  return found;
}

/**
 * The command's parts, in order: each line outside a heredoc's body, split at `&&`, `||` and `;` outside quotes. A
 * body is skipped only up to its closing tag; with none, no line is skipped, so a `<<` that was no heredoc hides nothing.
 */
function parts(command: string): string[] {
  const out: string[] = [];
  // A backslash before a newline joins the two lines.
  const lines = command.replace(/\\\n/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.slice(0, MAX_LINE);
    out.push(...splitLine(line));
    const heredoc = heredocAt(line);
    if (!heredoc) continue;
    const end = lines.findIndex((l, j) => j > i && (heredoc.dash ? l.replace(/^\t+/, '') : l).trim() === heredoc.tag);
    if (end > i) i = end;
  }
  return out.map((p) => p.trim()).filter(Boolean);
}

/** One line split at `&&`, `||` and `;` outside quotes. */
function splitLine(line: string): string[] {
  const out: string[] = [];
  let start = 0;
  outsideQuotes(line, (i) => {
    const c = line[i]!;
    if (c === ';' || ((c === '&' || c === '|') && line[i + 1] === c)) {
      out.push(line.slice(start, i));
      start = c === ';' ? i + 1 : i + 2;
    }
  });
  out.push(line.slice(start));
  return out;
}

/**
 * A part with the settings in front of it dropped (`A=1 B=2 pnpm lint` is `pnpm lint`, also after `env`). A setting
 * that runs a command (`X=$(…)`) stays, and so does a part that is only settings.
 */
function withoutSettings(part: string): string {
  let current = part.replace(/^env\s+(?=[A-Za-z_][A-Za-z0-9_]*=)/, '');
  for (let m = SETTING.exec(current); m; m = SETTING.exec(current)) {
    if (m[0].includes('$(') || m[0].includes('`')) return part;
    current = current.slice(m[0].length);
  }
  return current.trim() ? current : part;
}

/** A part that only sets up the shell for the rest (`cd x`, `set -e`, `source env.sh`, `ROOT=/x`). */
const isSetup = (part: string) =>
  /^(?:cd(?:\s+\S+)?|set\s+[-+][\w\s-]*|export\s+[A-Za-z_]\w*=\S*|(?:source|\.)\s+\S+)$/.test(part) ||
  (/^[A-Za-z_]\w*=/.test(part) && withoutSettings(part) === part && !part.includes('$(') && !part.includes('`'));

/** A redirect of noise only: `2>&1`, to `/dev/null` or to a `.log` file. Any other redirect writes a file, so it stays. */
const REDIRECT = /\s+(?:\d*>&\d+|[&\d]?>>?\s*(?:\/dev\/null|['"]?[^\s'"]+\.log['"]?))$/;

/** A part's noise redirects at its end dropped (`pnpm test > t.log 2>&1` is `pnpm test`). */
function withoutRedirects(text: string): string {
  let current = text;
  for (let m = REDIRECT.exec(current); m && m.index > 0; m = REDIRECT.exec(current)) current = current.slice(0, m.index);
  return current;
}

/** A file word as a description says it: its name, without quotes. */
const named = (word: string) => fileName(unquote(word));

/** A file word: quoted, or plain with nothing a shell expands (`$F`, `*.ts`, `=ls`), and not only dots. */
const FILE = String.raw`("[^"]+"|'[^']+'|(?!\.+(?:\s|$))[^\s|;&<>'"=$*?\x60\\-][^\s|;&<>$*?\x60\\]*)`;
const CAT = new RegExp(String.raw`^cat((?:\s+${FILE})+)$`);
const SED = new RegExp(String.raw`^sed\s+-n\s+['"]?(\d+),(\d+)p['"]?\s+${FILE}$`);
const ENDS = new RegExp(String.raw`^(head|tail)\s+(?:-n\s*(\d+)|-(\d+))\s+${FILE}$`);

/** What a read of a file says (`cat`, `sed -n 'a,bp'`, `head`, `tail`), or null for anything else (a pipe, a redirect). */
function readLabel(text: string): string | null {
  const cat = CAT.exec(text);
  if (cat) return `Read ${cat[1]!.trim().split(/\s+/).map(named).join(', ')}`;
  const sed = SED.exec(text);
  if (sed) return `Read lines ${sed[1]}-${sed[2]} of ${named(sed[3]!)}`;
  const ends = ENDS.exec(text);
  if (ends) return `Read the ${ends[1] === 'head' ? 'first' : 'last'} ${ends[2] ?? ends[3]} lines of ${named(ends[4]!)}`;
  return null;
}

/** What a part with a heredoc says: the file it writes or the script it runs, or its first line. */
function heredocLabel(text: string, program: string, words: string[], index: number): string {
  // Piped on (`cat <<X | bash`, `cat <<X | tee f`): the first line says where it goes, so it stays whole.
  if (hasUnquoted(text, '|')) return text;
  // The file a heredoc goes to: `cat > f <<X`, `cat <<X >> f` (not `2> f`, `&> f` or `/dev/null`).
  const target = /(?<![\d&>])(>>?)(?!&)\s*("[^"]+"|'[^']+'|[^\s<>|;&]+)/.exec(text);
  const file = target && unquote(target[2]!);
  if (program === 'cat' && file && file !== '/dev/null') return `${target![1] === '>>' ? 'Append to' : 'Write'} ${fileName(file)}`;
  const teeFile = program === 'tee' ? words.slice(1).find((w) => !w.startsWith('-') && !w.startsWith('<') && !w.startsWith('>')) : undefined;
  if (teeFile) return `${words.includes('-a') ? 'Append to' : 'Write'} ${named(teeFile)}`;
  const script = SCRIPTS[program] ?? SCRIPTS[program.replace(/\d+(\.\d+)*$/, '')];
  if (script && !target) return `Run a ${script} script`;
  return text.slice(0, index).trim() || text;
}

/**
 * What one part does, in a few words, or the part itself. `short`: the part shares the description with others, so a
 * plain command is cut to its program, its subcommands and the flags that make it destructive (`gh pr view 12 --json
 * x` is `gh pr view`, `git push --force origin` is `git push --force`). A part with a pipe, a redirect, a command
 * substitution, or a program that removes or moves things is never cut.
 */
function partLabel(part: string, short: boolean): string {
  const text = withoutSettings(part);
  const words = text.split(/\s+/);
  const program = fileName(words[0] ?? '');
  const heredoc = heredocAt(text);
  if (heredoc) return heredocLabel(text, program, words, heredoc.index);
  const read = readLabel(text);
  if (read) return read;
  const bare = withoutRedirects(text);
  if (!short || NEVER_SHORT.has(program) || hasUnquoted(bare, '|<>`') || bare.includes('$(')) return bare;
  if (program === 'rg' || program === 'grep') return 'Search';
  const kept: string[] = [];
  let subcommands = 0;
  for (let i = 1; i < words.length; i++) {
    const w = words[i]!;
    if (KEPT_FLAG.test(w)) kept.push(w);
    else if (w.startsWith('-')) {
      if (!w.includes('=') && FLAG_WITH_VALUE.has(w)) i++;
    } else if (subcommands < 2 && kept.length === subcommands && /^[a-z][\w:-]*$/.test(w)) {
      // Up to two plain words before any other argument (`git status`, `pnpm biome:lint`), never a file (`a.ts`).
      kept.push(w);
      subcommands++;
    } else {
      subcommands = 2;
    }
  }
  return [program, ...kept].join(' ');
}

/**
 * The description for a command's card (Claude Code's Bash `description`), or null when the command reads well as it
 * is. `command` is the command as Codex reports it (a login shell around it is fine).
 */
export function commandDescription(command: string): string | null {
  const all = parts(unwrap(command));
  if (all.length === 0) return null;
  const doing = all.filter((p) => !isSetup(p));
  const kept = doing.length > 0 ? doing : all;
  const labels = kept.map((p) => partLabel(p, kept.length > 1));
  // Nothing said differently: the command is its own best description.
  if (kept.length === all.length && labels.every((l, i) => l === kept[i])) return null;
  // The step line reads a description as a sentence that starts with its verb ("Running …"), so a command comes after Run.
  if (!SENTENCE.test(labels[0]!)) labels[0] = `Run ${labels[0]}`;
  const shown = labels.slice(0, MAX_PARTS).join(', then ');
  const more = labels.length - MAX_PARTS;
  return more > 0 ? `${shown}, and ${more} more` : shown;
}

/** A part's description that is already a sentence, with its verb first. */
const SENTENCE = /^(?:Read|Write|Append to|Run|Search)\b/;
