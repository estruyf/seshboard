import { previewKind, type PreviewKind } from './filePreview.ts';

/**
 * Paths in a session on another computer (or on the phone) that open through Remote's `files.read` and `files.image`.
 * The paths name that computer's disk, so they are found in the text, never looked up here: the other computer decides
 * whether it gives the file. Plain TypeScript, shared by the app and the remote app.
 */

/** What a session's file opens as: a preview kind of `previewKind`, or an image. */
export type SessionFileKind = PreviewKind | 'image';

/** Lower-case extensions (with the dot) of the images `files.image` reads. */
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);

/** How a path opens, or null when it doesn't. SVG is code here: its text shows, a page never draws it. */
export function sessionFileKind(path: string): SessionFileKind | null {
  const kind = previewKind(path);
  if (kind) return kind;
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  const dot = name.lastIndexOf('.');
  return dot >= 0 && IMAGE_EXTENSIONS.has(name.slice(dot).toLowerCase()) ? 'image' : null;
}

/** An absolute path in some text: where it starts and ends, and the path without a `:line` after it. */
export interface FoundPath {
  start: number;
  end: number;
  path: string;
}

/**
 * An absolute path of either platform (the other computer's may differ from this one's): `/…`, or a drive letter and a
 * backslash. It starts the text or follows a space or an opening bracket or quote, so `https://a/b.md` is not one.
 * Spaces end it.
 */
const ABSOLUTE = /(?<=^|[\s([{"'`])(?:\/|[A-Za-z]:\\)[^\s"'`<>()[\]{}|*?]+/g;
/** What a sentence puts after a path, and a `:12` or `:12-14` line. */
const TRAILING = /(?::\d+(?:-\d+)?)?[.,:;!?]*$/;

/** The absolute paths in `text` that open as a session's file (`sessionFileKind`), in order. */
export function findSessionFiles(text: string): FoundPath[] {
  const found: FoundPath[] = [];
  for (const match of text.matchAll(ABSOLUTE)) {
    const raw = match[0];
    const path = raw.replace(TRAILING, '');
    // The trailing part is left as text, so the link covers the path only.
    if (path.length > 1 && sessionFileKind(path)) found.push({ start: match.index, end: match.index + path.length, path });
  }
  return found;
}

/** The images a reply may show: what `files.image` reads. SVG too, as an `<img>` never runs what is in it. */
const REPLY_IMAGE = /\.(?:png|jpe?g|gif|webp|svg)$/i;

/**
 * The file a Markdown image in a session's reply (`![chart](/a/chart.png)`) names on the computer it runs on, for
 * `files.image`, or null when it names none: a web address, a share (`//host/…`, `\\host\…`, `file://host/…`), or a file
 * that is no image. Absolute, of either platform, plain or as `file:///…`. `relative`: that computer also takes a path
 * from the session's folder (`docs/shot.png`) or the home folder (`~/shot.png`).
 */
export function replyImageFile(src: string, { relative = false }: { relative?: boolean } = {}): string | null {
  let path = src.trim().replace(/^file:\/\/(?:localhost)?(?=\/)/i, '');
  try {
    path = decodeURIComponent(path);
  } catch {
    // Not percent-encoding: a file name with a `%` in it, as written.
  }
  // `file:///C:/a.png` is `C:/a.png`.
  path = path.replace(/^\/(?=[A-Za-z]:[\\/])/, '');
  if (/[\u0000-\u001f\u007f]/.test(path) || !REPLY_IMAGE.test(path)) return null;
  if (/^(?:\/|[A-Za-z]:[\\/])(?![\\/])/.test(path)) return path;
  return relative && !/^(?:[\\/?#]|[a-z][a-z\d+.-]*:)/i.test(path) ? path : null;
}

/** Markdown's escapes: a backslash before any of these is dropped. */
const ESCAPED = /\\([!-/:-@[-`{-~])/g;

/**
 * The Windows path a Markdown image names, whole, or null when it names none. Markdown takes a backslash before
 * punctuation for an escape, so `![x](C:\repo\.out\_a.png)` arrives as `C:\repo.out_a.png`: the path is read again from
 * what was written. `source`: the image (or the definition it refers to) as written; `url`: its address as parsed. A path
 * with its backslashes doubled (`C:\\repo`) was escaped on purpose, so there `url` is right.
 */
export function drivePathInMarkdown(source: string, url: string): string | null {
  for (const [, angled, plain] of source.matchAll(/\](?:\(|:)\s*(?:<([^<>\n]*)>|(\S+))/g)) {
    for (const written of [angled ?? plain!, (angled ?? plain!).replace(/\)$/, '')]) {
      if (/^[A-Za-z]:\\(?!\\)/.test(written) && written.replace(ESCAPED, '$1') === url) return written;
    }
  }
  return /^[A-Za-z]:\\/.test(url) ? url : null;
}
