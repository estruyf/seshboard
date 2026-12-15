/**
 * A short label for a command Codex ran, for its card's line. Claude Code's Bash calls carry a `description`; Codex's
 * commands carry none, so a card showed the raw command: settings in front (`COREPACK_HOME=… pnpm lint`), a script in a
 * heredoc, a login shell around it all. The label is only what the card's line says: the card keeps the command as it
 * ran, and opening the card shows it whole. Reading here is loose on purpose (no shell is ever run on it): when in
 * doubt a part keeps its own text.
 */

/** A login shell around a command, with its quotes: `/bin/zsh -lc '…'`. */
const LOOSE_WRAP = /^\/(?:usr\/)?bin\/(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/;

/** `NAME=value` in front of a command, as one word (quoted or not). */
const SETTING = /^[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"(?:[^"\\]|\\.)*"|[^\s'"]*)+\s+/;

/** The interpreters a heredoc is often a script for, by the name the label gives the script. */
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

/** How many parts a label names before it says how many more there are. */
const MAX_PARTS = 3;

/** The last part of a path, of either platform's form. */
const fileName = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;

/** A shell word without its quotes, loosely (`'a b'` is `a b`). */
const unquote = (word: string) => word.replace(/^(['"])([\s\S]*)\1$/, '$2');

/** The command inside any login shells, loosely unquoted: enough for a label, never for running. */
function unwrap(command: string): string {
  let current = command.trim();
  for (let depth = 0; depth < 8; depth++) {
    const m = LOOSE_WRAP.exec(current);
    if (!m) break;
    current = (m[1] === "'" ? m[2]!.replace(/'\\''/g, "'") : m[2]!.replace(/\\(["\\$`])/g, '$1')).trim();
  }
  return current;
}

/**
 * The command's parts, in order: each line outside a heredoc's body, split at `&&`, `||` and `;` outside quotes. A
 * part that starts a heredoc keeps its `<<` so the label can say what it is for.
 */
function parts(command: string): string[] {
  const out: string[] = [];
  // A backslash before a newline joins the two lines.
  const lines = command.replace(/\\\n/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    out.push(...splitLine(line));
    // Skip a heredoc's body, to the line with its tag alone (`<<-` allows tabs before it).
    const heredoc = /<<(-?)\s*(['"]?)([A-Za-z_][\w-]*)\2/.exec(line);
    if (heredoc) {
      const tag = heredoc[3]!;
      while (i + 1 < lines.length && (heredoc[1] ? lines[i + 1]!.replace(/^\t+/, '') : lines[i + 1]!).trim() !== tag) i++;
      i++;
    }
  }
  return out.map((p) => p.trim()).filter(Boolean);
}

/** One line split at `&&`, `||` and `;` outside quotes. */
function splitLine(line: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === '\\' && quote === '"' && i + 1 < line.length) {
        current += c + line[++i];
        continue;
      }
      if (c === quote) quote = null;
      current += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      current += c;
    } else if (c === '\\' && i + 1 < line.length) {
      current += c + line[++i];
    } else if (c === ';' || ((c === '&' || c === '|') && line[i + 1] === c)) {
      out.push(current);
      current = '';
      if (c !== ';') i++;
    } else {
      current += c;
    }
  }
  out.push(current);
  return out;
}

/** A part with the settings in front of it dropped (`A=1 B=2 pnpm lint` is `pnpm lint`, also after `env`). */
function withoutSettings(part: string): string {
  let current = part.replace(/^env\s+(?=[A-Za-z_][A-Za-z0-9_]*=)/, '');
  for (let m = SETTING.exec(current); m; m = SETTING.exec(current)) current = current.slice(m[0].length);
  // A part that is only settings sets them for later parts: keep it as it is.
  return current.trim() ? current : part;
}

/** A redirect of noise only: `2>&1`, to `/dev/null` or to a `.log` file. Any other redirect writes a file, so it stays. */
const REDIRECT = /\s+(?:\d*>&\d+|[&\d]?>>?\s*(?:\/dev\/null|['"]?[^\s'"]+\.log['"]?))$/;

/** A part's noise redirects at its end dropped (`pnpm test > t.log 2>&1` is `pnpm test`). */
function withoutRedirects(text: string): string {
  let current = text;
  for (let m = REDIRECT.exec(current); m && m.index > 0; m = REDIRECT.exec(current)) current = current.slice(0, m.index);
  return current;
}

/** A file word as a label says it: its name, without quotes. */
const named = (word: string) => fileName(unquote(word));

/** A file word: quoted, or plain with nothing a shell expands (`$F`, `*.ts`, `=ls`), and not only dots. */
const FILE = String.raw`("[^"]+"|'[^']+'|(?!\.+(?:\s|$))[^\s|;&<>'"=$*?\x60\\-][^\s|;&<>$*?\x60\\]*)`;

/** What a read of a file says (`cat`, `sed -n 'a,bp'`, `head`, `tail`), or null for anything else. */
function readLabel(text: string): string | null {
  const file = FILE;
  const cat = new RegExp(String.raw`^cat((?:\s+${file})+)$`).exec(text);
  if (cat) return `Read ${cat[1]!.trim().split(/\s+/).map(named).join(', ')}`;
  const sed = new RegExp(String.raw`^sed\s+-n\s+['"]?(\d+),(\d+)p['"]?\s+${file}$`).exec(text);
  if (sed) return `Read lines ${sed[1]}-${sed[2]} of ${named(sed[3]!)}`;
  const ends = new RegExp(String.raw`^(head|tail)\s+(?:-n\s*(\d+)|-(\d+))\s+${file}$`).exec(text);
  if (ends) return `Read the ${ends[1] === 'head' ? 'first' : 'last'} ${ends[2] ?? ends[3]} lines of ${named(ends[4]!)}`;
  return null;
}

/**
 * What one part does, in a few words, or the part itself. `short`: the part shares the label with others, so a
 * command it does not name otherwise is cut to its program and subcommands (`gh pr view 12 --json x` is `gh pr view`).
 */
function partLabel(part: string, short: boolean): string {
  // Redirects stay for the heredoc and the reads: `cat a > b` writes, so it is no read.
  const text = withoutSettings(part);
  const words = text.split(/\s+/);
  const program = fileName(words[0] ?? '');
  const heredoc = text.indexOf('<<');
  if (heredoc >= 0 && text[heredoc + 2] !== '<') {
    // The file a heredoc goes to: `cat > f <<X`, `cat <<X > f`, `tee [-a] f <<X`.
    const target = /(>>?)\s*("[^"]+"|'[^']+'|[^\s<>|;&]+)/.exec(text);
    if (program === 'cat' && target) return `${target[1] === '>>' ? 'Append to' : 'Write'} ${named(target[2]!)}`;
    const teeFile = program === 'tee' ? words.slice(1).find((w) => !w.startsWith('-') && !w.startsWith('<')) : undefined;
    if (teeFile) return `${words.includes('-a') ? 'Append to' : 'Write'} ${named(teeFile)}`;
    const script = SCRIPTS[program.replace(/\d+(\.\d+)*$/, '')] ?? SCRIPTS[program];
    if (script) return `Run a ${script} script`;
    return text.slice(0, heredoc).trim() || text;
  }
  const read = readLabel(text);
  if (read) return read;
  const bare = withoutRedirects(text);
  if (!short) return bare;
  if (program === 'rg' || program === 'grep') return 'Search';
  // The program and the plain words after it, up to two (`git status`, `pnpm biome:lint`), never a file (`a.ts`). Flags before them are
  // skipped (`git -C repo status`, `pnpm --filter x build`), and the first path or other word ends them.
  const plain: string[] = [];
  for (let i = 1; i < words.length && plain.length < 2; i++) {
    const w = words[i]!;
    if (w.startsWith('-')) {
      if (!w.includes('=') && FLAG_WITH_VALUE.has(w)) i++;
      continue;
    }
    if (!/^[a-z][\w:-]*$/.test(w)) break;
    plain.push(w);
  }
  return [program, ...plain].join(' ');
}

/** Flags of common programs that take the next word as their value (`git -C repo`, `pnpm --filter app`). */
const FLAG_WITH_VALUE = new Set(['-C', '-c', '--filter', '-F', '--dir', '--prefix', '--repo', '-R', '--cwd', '-w', '--workspace']);

/** Parts that only set up the shell for the rest (`cd x`, `set -e`, `source env.sh`), which a label leaves out when more follows. */
const SETUP = /^(?:cd(?:\s+\S+)?|set\s+[-+][\w\s-]*|export\s+[A-Za-z_]\w*=\S*|(?:source|\.)\s+\S+)$/;

/**
 * The description for a command's card (Claude Code's Bash `description`), or null when the command reads well as it is. `command` is the command as Codex
 * reports it (a login shell around it is fine).
 */
export function commandDescription(command: string): string | null {
  const all = parts(unwrap(command));
  if (all.length === 0) return null;
  const doing = all.filter((p) => !SETUP.test(p));
  const kept = doing.length > 0 ? doing : all;
  const labels = kept.map((p) => partLabel(p, kept.length > 1));
  // Nothing said differently: the command is its own best label.
  if (kept.length === all.length && labels.every((l, i) => l === kept[i])) return null;
  // The step line reads a description as a sentence that starts with its verb ("Running …"), so a command comes after Run.
  if (!SENTENCE.test(labels[0]!)) labels[0] = `Run ${labels[0]}`;
  const shown = labels.slice(0, MAX_PARTS).join(', then ');
  const more = labels.length - MAX_PARTS;
  return more > 0 ? `${shown}, and ${more} more` : shown;
}

/** A part's label that is already a sentence, with its verb first. */
const SENTENCE = /^(?:Read|Write|Append to|Run|Search)\b/;
