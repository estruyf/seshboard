/**
 * Files named in a conversation: which text has the shape of a path, and asking (in batches) whether the file is there.
 * Shared by the app and the remote app. Plain TypeScript, without `node:path`.
 */

/** A file a reply points at: the path as written, the line to open it at, and the last line of a range (`a.ts:10-14`). */
export interface FileRef {
  path: string;
  line?: number;
  /** Only after `line`, and only when it is past it. */
  endLine?: number;
}

/** `:69`, `:69:5`, `:69-80`, or GitHub's `#L69`, `#L69C5`, `#L69-L80` after a path. Groups: the line and the range's end, for each form. */
const LINE_SUFFIX = /(?::(\d+)(?::\d+)?(?:-(\d+)(?::\d+)?)?(?:[:-]\d+)*|#L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?)$/;
/** What a path may be made of: `/` and, for Windows paths, `\` between the parts. */
const PATH_CHARS = /^[\p{L}\p{N}_~./\\@+-]+$/u;
/** `C:\` or `C:/` at the start: a Windows drive path, whose colon is not a line number. */
const DRIVE = /^[A-Za-z]:[\\/]/;
/** A file name ending: `.ts`, `.xml`, `.gitignore`, but not the `.1` of a version number. */
const EXTENSION = /\.(?=[\p{N}_-]*\p{L})[\p{L}\p{N}_-]{1,12}$/u;

/** The path without its line suffix, and the lines it named: a line of 0 is none, and a range's end counts only past its start. */
function splitLine(value: string): FileRef {
  const suffix = LINE_SUFFIX.exec(value);
  if (!suffix) return { path: value };
  const path = value.slice(0, suffix.index);
  const line = Number(suffix[1] ?? suffix[3]);
  const endLine = Number(suffix[2] ?? suffix[4] ?? 0);
  return line <= 0 ? { path } : endLine > line ? { path, line, endLine } : { path, line };
}

/**
 * The file that inline code in a reply names (`src/a.ts`, `src/a.ts:69`, `~/notes.md`, `Root.xml`),
 * or null when it doesn't look like a path. Only the shape is checked: whether the file exists is
 * the engine's to say, so `item.Description` passes here and is dropped there.
 */
export function parseFileRef(text: string): FileRef | null {
  let value = text.trim();
  if (!value || value.length > 1024 || /\s/.test(value)) return null;
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) return null;
  const { path, line, endLine } = splitLine(value);
  value = path;
  const drive = DRIVE.exec(value)?.[0] ?? '';
  const rest = value.slice(drive.length);
  if (!value || !PATH_CHARS.test(rest) || /^\.+$/.test(value) || /^[\\/]+$/.test(value)) return null;
  const base = value.slice(Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\')) + 1);
  if (!/[\\/]/.test(value) && !EXTENSION.test(base)) return null;
  return { path: value, ...(line ? { line } : {}), ...(endLine ? { endLine } : {}) };
}

/**
 * A path written in a sentence: absolute on either platform (`/…`, `C:\…`, `C:/…`) or from the home folder (`~/…`). It
 * starts the text or follows a space or an opening bracket or quote, so `https://a/b.md` and `src/a.ts` are none. Spaces end it.
 */
const PATH_IN_TEXT = /(?<=^|[\s([{"'`])(?:~?\/|~\\|[A-Za-z]:[\\/])[^\s"'`<>()[\]{}|*?]+/g;
/** What a sentence puts after a path. */
const SENTENCE_END = /[.,:;!?]+$/;

/** A path in some text, with its line: where it starts and ends (the line included), and what it names. */
export interface FileRefInText extends FileRef {
  start: number;
  end: number;
}

/**
 * The absolute paths in a sentence that may be a file, of any kind, for a caller that then asks whether each is there. A
 * path from `/` needs two parts, so a slash command (`/clear`) is none, and a share (`//host/…`) never is.
 */
export function findFileRefs(text: string): FileRefInText[] {
  const found: FileRefInText[] = [];
  for (const match of text.matchAll(PATH_IN_TEXT)) {
    const raw = match[0].replace(SENTENCE_END, '');
    if (/^[\\/]{2}/.test(raw) || (raw.startsWith('/') && !raw.slice(1).includes('/'))) continue;
    const { path, line, endLine } = splitLine(raw);
    if (/[\\/]$/.test(path)) continue;
    found.push({ start: match.index, end: match.index + raw.length, path, ...(line ? { line } : {}), ...(endLine ? { endLine } : {}) });
  }
  return found;
}

/** The file that inline code names: relative or absolute (`parseFileRef`), or an absolute path with other characters in it. */
export function fileRefInCode(text: string): FileRef | null {
  const ref = parseFileRef(text);
  if (ref) return ref;
  const value = text.trim();
  const [found] = findFileRefs(value);
  if (!found || found.start !== 0 || found.end !== value.length) return null;
  return { path: found.path, ...(found.line ? { line: found.line } : {}), ...(found.endLine ? { endLine: found.endLine } : {}) };
}

/** A `file:` URL on this computer: `file:///…` or `file://localhost/…`, never a share (`file://server/…`, `file:////server/…`). */
export const LOCAL_FILE = /^file:\/\/(localhost)?\/(?![\\/])/i;

/**
 * The file a Markdown link points at (`[a.ts](src/a.ts#L69)`, `file:///…`, `C:/a.ts`), or null for web and mail links
 * and for a `file:` link to another computer (`file://server/share/a.ts`).
 */
export function fileRefFromHref(href: string | undefined): FileRef | null {
  if (!href || /^(https?|mailto):/i.test(href)) return null;
  if (/^file:/i.test(href) && !LOCAL_FILE.test(href)) return null;
  let value = href.replace(/^file:\/\/(localhost)?/i, '');
  try {
    value = decodeURI(value);
  } catch {
    return null;
  }
  // A share (`//server/…`, `\\server\…`, also when written as `%5C%5C`): looking it up would connect to that server.
  if (/^[\\/]{2}/.test(value)) return null;
  // `file:///C:/a.ts` is the path `C:/a.ts`, not `/C:/a.ts`.
  return parseFileRef(value.replace(/^\/(?=[A-Za-z]:[\\/])/, ''));
}

/**
 * Where a session worked, for a relative path that isn't in its folder: the files it opened or changed, and the folders its
 * commands ran in. As the tools were given them: absolute, `~/…` or relative to the session's folder.
 */
export interface NearPlaces {
  files: string[];
  folders: string[];
}

/** The most files and folders one look-up takes (the latest ones). */
export const MAX_NEAR_FILES = 200;
export const MAX_NEAR_FOLDERS = 50;

/** Looks up whether paths exist, many at a time, and remembers the answers. */
export interface PathResolver {
  /** The absolute path, null when there is no such file, undefined when not known yet. */
  peek(path: string): string | null | undefined;
  /** Whether the file it knows for `path` is a guess (`isGuess`), to be asked again. */
  guessed(path: string): boolean;
  resolve(path: string): Promise<string | null>;
}

/** The most answers kept; a long session mentions far fewer paths than this. */
const MAX_KNOWN = 5_000;
/** How long "no such file" is believed: Claude often names a file before it writes it, and that answer must not stick. */
export const MISSING_TTL_MS = 2_000;

/**
 * A resolver that collects the paths asked for within `batchMs` and looks them up in one call (up to
 * `batchSize` per call). A failed lookup answers null without remembering it, so the path is asked
 * again the next time it renders. "No such file" is remembered for `missingTtlMs` only, as the file may be written later.
 * So is a file for which `isGuess` says that a better one may be written, but it stays the answer until another file is found:
 * a link that was right doesn't turn into text because the session went on elsewhere.
 */
export function createPathResolver(
  lookup: (paths: string[]) => Promise<Array<string | null>>,
  {
    batchMs = 30,
    batchSize = 100,
    missingTtlMs = MISSING_TTL_MS,
    now = Date.now,
    isGuess = () => false,
  }: { batchMs?: number; batchSize?: number; missingTtlMs?: number; now?: () => number; isGuess?: (path: string, found: string) => boolean } = {},
): PathResolver {
  const answers = new Map<string, { path: string | null; at: number }>();
  const known = {
    get(path: string): string | null | undefined {
      const answer = answers.get(path);
      if (!answer) return undefined;
      if (answer.path === null && now() - answer.at >= missingTtlMs) {
        answers.delete(path);
        return undefined;
      }
      return answer.path;
    },
  };
  const guessed = (path: string) => {
    const found = answers.get(path)?.path;
    return Boolean(found && isGuess(path, found));
  };
  /** The answer when a look-up found nothing, or failed: the guess it had, if any. */
  const kept = (path: string) => (guessed(path) ? answers.get(path)!.path : null);
  const waiting = new Map<string, Array<(path: string | null) => void>>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    timer = null;
    const batch = [...waiting.entries()];
    waiting.clear();
    for (let i = 0; i < batch.length; i += batchSize) {
      const chunk = batch.slice(i, i + batchSize);
      lookup(chunk.map(([path]) => path)).then(
        (results) =>
          chunk.forEach(([path, callbacks], j) => {
            const result = results[j] ?? kept(path);
            if (answers.size >= MAX_KNOWN) answers.clear();
            answers.set(path, { path: result, at: now() });
            callbacks.forEach((callback) => callback(result));
          }),
        () => chunk.forEach(([path, callbacks]) => callbacks.forEach((callback) => callback(kept(path)))),
      );
    }
  };

  return {
    peek: (path) => known.get(path),
    guessed,
    resolve(path) {
      const hit = known.get(path);
      const old = guessed(path) && now() - answers.get(path)!.at >= missingTtlMs;
      if (hit !== undefined && !old) return Promise.resolve(hit);
      return new Promise((resolve) => {
        const callbacks = waiting.get(path);
        if (callbacks) callbacks.push(resolve);
        else waiting.set(path, [resolve]);
        timer ??= setTimeout(flush, batchMs);
      });
    },
  };
}

/** How long a path has to stay the same before it's looked up: while Claude writes, it grows a letter at a time. */
const SETTLE_MS = 250;
/** When a path that isn't there yet is asked again while it shows: Claude often names a file a moment before it writes it. */
const RECHECK_MS = [3_000, 10_000, 30_000];

/**
 * Looks `path` up for as long as it shows, until the returned function is called. `onAnswer` gets each answer: a missing
 * file is asked again a few times, so a link appears once the file is written, without reopening the session. So is a guess,
 * which gives way to the file it stood for.
 */
export function watchPath(resolver: PathResolver, path: string, onAnswer: (found: string | null) => void): () => void {
  const known = resolver.peek(path);
  if (known && !resolver.guessed(path)) return () => {};
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const ask = (attempt: number) => {
    timer = setTimeout(
      () =>
        void resolver.resolve(path).then((found) => {
          if (stopped) return;
          onAnswer(found);
          if ((found === null || resolver.guessed(path)) && attempt < RECHECK_MS.length) ask(attempt + 1);
        }),
      attempt === 0 ? SETTLE_MS : RECHECK_MS[attempt - 1],
    );
  };
  ask(known === undefined ? 0 : 1);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
