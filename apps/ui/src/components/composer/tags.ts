/**
 * Tags in the message box's text (`@acme-store`, the project New session works in): drawn as a pill by the copy under
 * the box, taken out whole by Backspace or the pill's ×. A tag is its exact text, ending at a space, a line or the end.
 * Pure, for testing.
 */

/** Where `token` stands as a tag in `text` (its first time), or -1: what follows it must be a space, a line end or the end. */
export function tagIndex(text: string, token: string): number {
  if (!token) return -1;
  let from = 0;
  for (;;) {
    const at = text.indexOf(token, from);
    if (at < 0) return -1;
    const after = text[at + token.length];
    const before = at === 0 ? undefined : text[at - 1];
    if ((after === undefined || /\s/.test(after)) && (before === undefined || /\s/.test(before))) return at;
    from = at + 1;
  }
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
  kind: 'project' | 'file' | 'folder' | 'session' | 'issue' | 'pr';
  /** A project's folder, for its icon and colour. */
  root?: string;
}
