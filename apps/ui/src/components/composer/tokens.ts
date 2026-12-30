/** The longest token looked for: `files.search` takes no longer query. */
const MAX_TOKEN = 500;

/**
 * Finds the `/command`, `@path` or `#issue` token the caret is in; each starts the text or follows whitespace. A `#`
 * in the middle of a word (`C#`, a URL's `#fragment`) or after another `#` (a Markdown heading) is plain text.
 * Runs on every key, so it reads only the word before the caret, never the whole text.
 */
export function tokenAtCaret(text: string, caret: number): { kind: 'slash' | 'file' | 'issue'; start: number; query: string } | null {
  let start = caret;
  while (start > 0 && !/\s/.test(text[start - 1]!)) if (caret - --start > MAX_TOKEN + 1) return null;
  const word = text.slice(start, caret);
  const query = word.slice(1);
  if (/^\/[\w:.-]*$/.test(word)) return { kind: 'slash', start, query };
  if (/^@[^@]*$/.test(word)) return { kind: 'file', start, query };
  if (/^#[^#]*$/.test(word)) return { kind: 'issue', start, query };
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
