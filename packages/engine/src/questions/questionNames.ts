/**
 * The name of a quick question's own folder: the day it started and a few words of its title or first prompt, such as
 * `2026-12-14-nuphy-lighting`. Pure, so the rules are tested without a disk.
 */

/** Words that say little about what a question is about, left out of its folder's name. */
const FILLER = new Set(
  'a an and are as at be can could do does for from have how i if in into is it me my of on or please should so that the there this to was we what when where which who why will with would you your'.split(' '),
);

/** At most this many words, and this many characters, from the title. */
const MAX_WORDS = 4;
const MAX_LENGTH = 40;

/** A short, filesystem-safe slug: lower-case ASCII letters and digits joined by dashes, `question` when nothing is left. */
export function questionSlug(text: string | null | undefined): string {
  const words = (text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const meaningful = words.filter((w) => !FILLER.has(w));
  const picked = (meaningful.length ? meaningful : words).slice(0, MAX_WORDS);
  let slug = '';
  for (const word of picked) {
    const next = slug ? `${slug}-${word}` : word;
    if (next.length > MAX_LENGTH) break;
    slug = next;
  }
  return slug || (picked[0] ?? '').slice(0, MAX_LENGTH) || 'question';
}

/** `YYYY-MM-DD` in local time: the day as the person sees it. */
export function localDay(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** The folder's base name: the day, then the slug. */
export function questionFolderName(at: Date, text: string | null | undefined): string {
  return `${localDay(at)}-${questionSlug(text)}`;
}

/** `name`, or `name-2`, `name-3`… : the first that `taken` says is free. */
export function uniqueName(name: string, taken: (candidate: string) => boolean): string {
  if (!taken(name)) return name;
  for (let n = 2; ; n++) {
    const candidate = `${name}-${n}`;
    if (!taken(candidate)) return candidate;
  }
}
