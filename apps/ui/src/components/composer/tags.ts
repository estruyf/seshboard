/**
 * A tag's room in the text. The box is a plain text area, so a pill can only take room that real characters give it:
 * a quarter-em space before the sign (the pill's left padding), one after it (the gap between icon and name) and a
 * third-em space at the end (the right padding, a little more on the text side). Nobody types these spaces, so they
 * mark a tag's padding, and `stripTagPads` takes them out before the message goes.
 */
const PAD = '\u2005';
const PAD_END = '\u2004';

/** A tag as it stands in the box's text, with its padding: `@acme-store` becomes ` @ acme-store ` in narrow spaces. */
export function padTag(token: string): string {
  return `${PAD}${token[0] ?? ''}${PAD}${token.slice(1)}${PAD_END}`;
}

/** A space between words: not a tag's own padding. */
export const isSpace = (char: string) => /\s/.test(char) && char !== PAD && char !== PAD_END;

/** The text as it is sent: without the tags' padding. */
export const stripTagPads = (text: string): string => text.replace(/[\u2004\u2005]/g, '');

/** A box's text without the spaces and line breaks at its end. `trim()` takes a tag's padding too: then it is no tag any more, and its chip goes. */
export const trimTextEnd = (text: string): string => text.replace(/[^\S\u2004\u2005]+$/, '');

/** `trimTextEnd`, at both ends. */
export const trimText = (text: string): string => trimTextEnd(text).replace(/^[^\S\u2004\u2005]+/, '');

/**
 * Tags in the message box's text (`@acme-store`, the project New session works in): drawn as a pill by the copy under
 * the box, taken out whole by Backspace or the pill's ×. A tag is its exact text, ending at a space, a line or the end.
 * Pure, for testing.
 */

/** Where `token` stands as a tag in `text` (its first time), or -1: what follows it must be a space, a line end or the end (a tag's own padding is not a space here). */
export function tagIndex(text: string, token: string): number {
  if (!token) return -1;
  let from = 0;
  for (;;) {
    const at = text.indexOf(token, from);
    if (at < 0) return -1;
    const after = text[at + token.length];
    const before = at === 0 ? undefined : text[at - 1];
    if ((after === undefined || isSpace(after)) && (before === undefined || isSpace(before))) return at;
    from = at + 1;
  }
}

/** The chips whose tag is in the text. A tag two chips share (#148 in two repositories) is the last one's: the other stays in the tray, where you see it. */
export function tagsInText<T extends { token: string }>(text: string, tags: readonly T[]): T[] {
  return [...new Map(tags.map((tag) => [tag.token, tag])).values()].filter((tag) => tagIndex(text, tag.token) >= 0);
}

/** Where something dropped at `at` goes: after the tag it landed in, since a tag cut in two takes its chip along. */
export function outsideTags(text: string, at: number, tokens: readonly string[]): number {
  for (const token of tokens) {
    const start = tagIndex(text, token);
    if (start >= 0 && at > start && at < start + token.length) return start + token.length;
  }
  return at;
}

/** The text without the tag and one space after it (or before it, at the end). Returns the caret where it stood, or null when it is not there. */
export function removeTag(text: string, token: string): { text: string; caret: number } | null {
  const at = tagIndex(text, token);
  if (at < 0) return null;
  let start = at;
  let end = at + token.length;
  if (text[end] === ' ') end += 1;
  else if (start > 0 && text[start - 1] === ' ') start -= 1;
  return { text: text.slice(0, start) + text.slice(end), caret: start };
}

/** Backspace with the caret right after the tag (or after it and one space): the tag goes whole. */
export function tagBeforeCaret(text: string, caret: number, token: string): boolean {
  const at = tagIndex(text, token);
  if (at < 0) return false;
  const end = at + token.length;
  return caret === end || (caret === end + 1 && text[end] === ' ');
}

/** The text cut into plain stretches and tags, in order. Joined, the parts are the text. */
export function splitTags(text: string, tokens: readonly string[]): { text: string; tag: boolean }[] {
  const spots = tokens
    .map((token) => ({ token, at: tagIndex(text, token) }))
    .filter((spot) => spot.at >= 0)
    .sort((a, b) => a.at - b.at);
  const parts: { text: string; tag: boolean }[] = [];
  let from = 0;
  for (const { token, at } of spots) {
    if (at < from) continue;
    if (at > from) parts.push({ text: text.slice(from, at), tag: false });
    parts.push({ text: token, tag: true });
    from = at + token.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), tag: false });
  return parts;
}

/** What a pill shows: an icon in place of its `@` or `#`, and a colour by kind (`TagPill`). */
export interface TagLook {
  kind: 'project' | 'file' | 'folder' | 'session' | 'issue' | 'pr' | 'paste';
  /** A project's folder, for its icon and colour. */
  root?: string;
}
