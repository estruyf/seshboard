/**
 * Web addresses in text you typed (a prompt shown as written, an `@Nova` question, a reply), so they can be links
 * without rendering the text as Markdown. Plain TypeScript, for the app and the phone alike.
 */

/** One run of the text: as written, or a web address with where it goes. */
export type TextPart = { type: 'text'; text: string } | { type: 'link'; text: string; href: string };

/**
 * `https://…` and `http://…`, `www.…`, and an address written without either (`github.com/org/repo/pull/12`), as the
 * transcript's Markdown links them (GFM's autolinks and `bareLinks.ts`). A bare address needs a path, so `package.json`
 * or `a.ts` stay text. Nothing that touches it on the left: `you@example.com/`, `./site.dev/` and `src/github.com/` stay
 * text, as does a path on disk.
 */
const ADDRESS = /(?<![\w@./-])(?:https?:\/\/[^\s<>]+|www\.[^\s<>]+|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}\/[^\s<>]*)/gi;

/** Punctuation that ends the sentence rather than the address. */
const TRAILING = /[.,;:!?'"*_~]+$/;

/** A closing bracket ends the address only when the address has no opening one for it (`(see https://a.dev/x)`). */
function trimEnd(address: string): string {
  let out = address;
  for (;;) {
    const before = out;
    out = out.replace(TRAILING, '');
    for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']] as const) {
      if (out.endsWith(close) && count(out, close) > count(out, open)) out = out.slice(0, -1);
    }
    if (out === before) return out;
  }
}

const count = (text: string, char: string) => text.split(char).length - 1;

/** Where an address goes: as written with a scheme, else on `https://` (`http://` for `www.`, as GFM does). */
function hrefOf(address: string): string | null {
  const href = /^https?:\/\//i.test(address) ? address : address.toLowerCase().startsWith('www.') ? `http://${address}` : `https://${address}`;
  try {
    const url = new URL(href);
    // A scheme with no host (`https://`) or a host without a dot is not an address someone means to open.
    return url.hostname.includes('.') || url.hostname === 'localhost' ? href : null;
  } catch {
    return null;
  }
}

/** The text split into what was written and the web addresses in it; one text part when it has none. */
export function textLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(ADDRESS)) {
    const address = trimEnd(match[0]);
    const href = hrefOf(address);
    if (!href || address.length === 0) continue;
    const start = match.index;
    if (start > last) parts.push({ type: 'text', text: text.slice(last, start) });
    parts.push({ type: 'link', text: address, href });
    last = start + address.length;
  }
  if (last < text.length || parts.length === 0) parts.push({ type: 'text', text: text.slice(last) });
  return parts;
}
