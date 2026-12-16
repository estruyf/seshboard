/**
 * Finds the `/command`, `@path` or `#issue` token the caret is in; each starts the text or follows whitespace. A `#`
 * in the middle of a word (`C#`, a URL's `#fragment`) or after another `#` (a Markdown heading) is plain text.
 */
export function tokenAtCaret(text: string, caret: number): { kind: 'slash' | 'file' | 'issue'; start: number; query: string } | null {
  const before = text.slice(0, caret);
  const slash = /(^|\s)\/([\w:.-]*)$/.exec(before);
  if (slash) return { kind: 'slash', start: caret - slash[2]!.length - 1, query: slash[2]! };
  const at = /(^|\s)@([^\s@]*)$/.exec(before);
  if (at) return { kind: 'file', start: caret - at[2]!.length - 1, query: at[2]! };
  const hash = /(^|\s)#([^\s#]*)$/.exec(before);
  if (hash) return { kind: 'issue', start: caret - hash[2]!.length - 1, query: hash[2]! };
  return null;
}

/**
 * Where the `@` or `#` being completed stands in the box's text now, and where the word typed after it ends: from the
 * caret when it is in one, else where the list opened (`opened`). Read from the box itself when a pick is made, so a
 * list opened earlier, or text that changed since, never leaves the sign behind. Null when the sign is not there.
 */
export function tokenSpan(text: string, caret: number, opened: number, sign: '@' | '#'): { start: number; end: number } | null {
  const at = tokenAtCaret(text, caret);
  const start = at && text[at.start] === sign ? at.start : text[opened] === sign ? opened : -1;
  if (start < 0) return null;
  const word = /^[^\s@#]*/.exec(text.slice(start + 1))?.[0].length ?? 0;
  return { start, end: start + 1 + word };
}
