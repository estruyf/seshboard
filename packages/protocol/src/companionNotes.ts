/*
 * A companion's notes (#424, open question 3): `notes.md` in its folder is an index, one line per topic file, and the
 * topic files sit in `notes/` (its own subfolders: `projects/`, `people/`, `decisions/`). Only the index goes into its
 * system text; it reads, writes and searches the files with its tools. Pure, so the engine and the phone agree.
 */

/** The longest index (`notes.md`), so what goes into every start and resume stays small. */
export const NOTES_INDEX_MAX = 8_000;
/** The longest topic file. */
export const NOTE_FILE_MAX = 16_000;
/** The most topic files a companion keeps. */
export const NOTE_FILES_MAX = 200;
/** The folder of topic files, next to `notes.md`. */
export const NOTES_FOLDER = 'notes';
/** Where its answers to its suggestions go (Start, Not now, Never). */
export const SUGGESTIONS_NOTE = 'decisions/suggestions.md';

/**
 * A topic file's path, checked and in one form (`projects/acme-store.md`): relative to `notes/`, `/` between parts,
 * ending in `.md`. Refuses an absolute path, `..`, an empty part and anything that is not Markdown.
 */
export function notePath(raw: unknown): { path: string } | { error: string } {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return { error: 'Give the file’s path in your notes folder, such as projects/acme-store.md.' };
  if (/^[\\/]/.test(value) || /^[a-z]:/i.test(value) || value.startsWith('~')) return { error: 'A notes path is relative to your notes folder, such as projects/acme-store.md.' };
  const parts = value.replace(/\\/g, '/').replace(/^notes\//, '').split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return { error: 'A notes path stays inside your notes folder: no .., and no empty parts.' };
  if (!/\.md$/i.test(parts.at(-1)!)) return { error: 'Notes are Markdown files: the path ends in .md.' };
  if (parts.some((p) => /[\0<>:"|?*]/.test(p))) return { error: 'That path has a character a file name can’t have.' };
  return { path: parts.join('/') };
}

/** A topic's title from its file name: `acme-store.md` → "Acme store". */
export function noteTitle(path: string): string {
  const base = path.split('/').at(-1)!.replace(/\.md$/i, '').replace(/[-_]+/g, ' ').trim();
  return base ? base[0]!.toUpperCase() + base.slice(1) : path;
}

/** One index line: `- [Acme store](projects/acme-store.md): branch from dev, small PRs`. */
export function indexLine(path: string, title: string, summary: string): string {
  const one = (s: string) => s.replace(/\s+/g, ' ').trim();
  const text = one(summary);
  return `- [${one(title).replace(/[[\]]/g, '') || noteTitle(path)}](${path})${text ? `: ${text}` : ''}`;
}

const LINE = /^- \[([^\]]*)\]\(([^)\s]+)\)(?::\s*(.*))?$/;

/** The index's lines that point at a topic file, in order. */
export function readIndex(index: string): Array<{ title: string; path: string; summary: string }> {
  return index.split('\n').flatMap((line) => {
    const match = LINE.exec(line.trim());
    return match ? [{ title: match[1]!, path: match[2]!, summary: match[3] ?? '' }] : [];
  });
}

/** The index with `path`'s line in place of its old one, or added at its end. */
export function withIndexLine(index: string, path: string, line: string): string {
  const lines = index.replace(/\s+$/, '').split('\n');
  const at = lines.findIndex((l) => LINE.exec(l.trim())?.[2] === path);
  if (at >= 0) lines[at] = line;
  else lines.push(line);
  return `${lines.join('\n').replace(/^\n+/, '')}\n`;
}

/** The line a search found: which file, which line number, and the line. */
export interface NoteMatch {
  path: string;
  line: number;
  text: string;
}

/** The lines of `files` that have `query` (any case), at most `limit`, in the files' order. */
export function findInNotes(files: ReadonlyArray<{ path: string; text: string }>, query: string, limit = 50): NoteMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const found: NoteMatch[] = [];
  for (const file of files) {
    file.text.split('\n').forEach((text, i) => {
      if (found.length < limit && text.toLowerCase().includes(needle)) found.push({ path: file.path, line: i + 1, text: text.trim().slice(0, 300) });
    });
  }
  return found;
}
