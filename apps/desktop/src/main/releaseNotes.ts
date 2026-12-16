import { releaseUrl } from '@seshboard/protocol/bridge';

/** Release notes longer than this are cut at a whole item and end with a link to all of them. */
export const RELEASE_NOTES_LIMIT = 3000;

/** More than any release's notes; the rest is never read, so a huge feed can't hold up the app. */
const RAW_LIMIT = 500_000;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–' };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
    const lower = name.toLowerCase();
    if (Object.hasOwn(ENTITIES, lower)) return ENTITIES[lower]!;
    const code = lower.startsWith('#x') ? Number.parseInt(lower.slice(2), 16) : lower.startsWith('#') ? Number.parseInt(lower.slice(1), 10) : Number.NaN;
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
  });
}

/** Control characters (other than newlines and tabs) have no business in notes. */
const withoutControls = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');

/** Text that shows as it is in Markdown: `<b>` in the notes' text must not turn into a tag, nor `*` into emphasis. */
const escapeMarkdown = (text: string) => text.replace(/[\\`*_[\]<>~|&]/g, '\\$&');

/** The same for what only means something at the start of a line: headings, lists, rules. */
const escapeLineStart = (line: string) => line.replace(/^[-+=#:]/, '\\$&').replace(/^(\d+)([.)])/, '$1\\$2');

/** A fence (or the backticks of inline code) longer than any run of backticks in the code. */
const fenceFor = (code: string, shortest: number) => '`'.repeat(Math.max(shortest, ...[...code.matchAll(/`+/g)].map((run) => run[0].length + 1)));

/** Wraps `text` in `mark`, with the spaces at its ends outside it: `** bold**` isn't bold in Markdown. */
function emphasize(text: string, mark: string): string {
  const inner = text.trim();
  if (!inner) return text;
  const start = text.indexOf(inner);
  return `${text.slice(0, start)}${mark}${inner}${mark}${text.slice(start + inner.length)}`;
}

/** The address as a Markdown link's target, or null for anything but the web (`javascript:`, `file:`, relative). */
function linkTarget(href: string | null): string | null {
  if (!href) return null;
  try {
    const url = new URL(href);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.href.replace(/[()]/g, (paren) => (paren === '(' ? '%28' : '%29')).replace(/&/g, '\\&');
  } catch {
    return null;
  }
}

/** Tags whose content is not text. */
const SKIPPED = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'object', 'svg', 'math', 'title', 'textarea', 'select']);
/** Tags that end the paragraph they are in. */
const BLOCKS = new Set(['p', 'div', 'section', 'article', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'details', 'summary', 'dl', 'dt', 'dd', 'hr', 'figure', 'figcaption', 'header', 'footer']);
const MARKS: Record<string, string> = { strong: '**', b: '**', em: '*', i: '*' };

const attribute = (attributes: string, name: string): string | null => {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attributes);
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3] ?? '') : null;
};

interface ListItem {
  marker: string;
  /** Its marker is written, so what follows in the item is indented under it. */
  written: boolean;
}

/**
 * GitHub's release feed gives HTML. This writes its headings, lists, paragraphs, bold, italics, code and web links as
 * Markdown, and everything else as its text: no other tag or attribute gets through. The paragraph a loose list has in
 * each item (`<li><p>…`) goes on the item's own line.
 */
function htmlToMarkdown(html: string): string {
  let out = '';
  /** The last thing written was a list item's first line, so a next item goes right under it. */
  let afterItem = false;
  let heading = 0;
  /** The code of the `<pre>` being read. */
  let pre: string | null = null;
  const lists: Array<{ ordered: boolean; next: number }> = [];
  const items: ListItem[] = [];
  /** The inline tags open now, each with the Markdown in it so far; the first is the paragraph itself. */
  let inline: Array<{ tag: string; href: string | null; text: string }> = [{ tag: '', href: null, text: '' }];

  const write = (text: string) => {
    inline.at(-1)!.text += text;
  };
  const closeInline = () => {
    const { tag, href, text } = inline.pop()!;
    if (tag === 'code') {
      const code = text.replace(/\s+/g, ' ').trim();
      const fence = fenceFor(code, 1);
      const space = code.startsWith('`') || code.endsWith('`') ? ' ' : '';
      if (code) write(`${fence}${space}${code}${space}${fence}`);
    } else if (tag === 'a') {
      const target = linkTarget(href);
      write(target && text.trim() ? `[${text.trim()}](${target})` : text);
    } else write(emphasize(text, MARKS[tag]!));
  };
  const writeBlock = (lines: string[]) => {
    const item = items.at(-1);
    const starts = Boolean(item && !item.written);
    // Only the items that are written count: an empty one has no line to be under.
    const indent = items.reduce((width, { marker, written }) => width + (written ? marker.length : 0), 0);
    const first = `${' '.repeat(indent)}${starts ? item!.marker : ''}`;
    const rest = ' '.repeat(first.length);
    if (item) item.written = true;
    out += `${out ? (starts && afterItem ? '\n' : '\n\n') : ''}${lines.map((line, i) => (i === 0 ? first : rest) + line).join('\n')}`;
    afterItem = starts;
  };
  const flush = () => {
    while (inline.length > 1) closeInline();
    const lines = inline[0]!.text
      .split('\n')
      .map((line) => escapeLineStart(line.replace(/ +/g, ' ').trim()))
      .filter(Boolean);
    inline = [{ tag: '', href: null, text: '' }];
    if (!lines.length) return;
    if (heading) writeBlock([`${'#'.repeat(heading)} ${lines.join(' ')}`]);
    // A `\` at the end of a line is a line break.
    else writeBlock(lines.map((line, i) => (i < lines.length - 1 ? `${line}\\` : line)));
  };
  const text = (raw: string) => {
    const decoded = withoutControls(decodeEntities(raw));
    if (pre !== null) pre += decoded;
    else write(inline.at(-1)!.tag === 'code' ? decoded : escapeMarkdown(decoded.replace(/\s+/g, ' ')));
  };

  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open < 0) {
      text(html.slice(at));
      break;
    }
    if (open > at) text(html.slice(at, open));
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    const close = html.indexOf('>', open);
    // A tag that never ends: nothing after it can be trusted to be text.
    if (close < 0) break;
    at = close + 1;
    const tag = /^(\/?)([a-z][a-z0-9-]*)([\s\S]*)$/i.exec(html.slice(open + 1, close));
    if (!tag) continue;
    const ends = tag[1] === '/';
    const name = tag[2]!.toLowerCase();

    if (SKIPPED.has(name)) {
      if (ends) continue;
      const end = new RegExp(`</${name}`, 'gi');
      end.lastIndex = at;
      const found = end.exec(html);
      if (!found) break;
      at = found.index;
      continue;
    }
    if (name === 'pre') {
      if (!ends) {
        flush();
        pre = '';
      } else if (pre !== null) {
        const code = pre.replace(/^\n|\s+$/g, '');
        const fence = fenceFor(code, 3);
        pre = null;
        if (code) writeBlock([fence, ...code.split('\n'), fence]);
      }
      continue;
    }
    if (pre !== null) {
      if (name === 'br') pre += '\n';
      continue;
    }
    if (name === 'br') write('\n');
    else if (name === 'img') {
      // Never loaded: what it shows, in words.
      if (!ends) text(attribute(tag[3]!, 'alt') ?? '');
    } else if (/^h[1-6]$/.test(name)) {
      flush();
      heading = ends ? 0 : Number(name[1]);
    } else if (name === 'ul' || name === 'ol') {
      flush();
      if (ends) {
        lists.pop();
        // Items without an end tag end with their list.
        while (items.length > lists.length) items.pop();
      } else lists.push({ ordered: name === 'ol', next: 1 });
      // A list after another one starts on a paragraph of its own; one inside an item stays under its line.
      if (!items.length) afterItem = false;
    } else if (name === 'li') {
      flush();
      // Without its end tag (`<li>a<li>b`), an item ends where the next one of its list starts.
      while (items.length && items.length >= (lists.length || 1)) items.pop();
      if (!ends) {
        const list = lists.at(-1);
        items.push({ marker: list?.ordered ? `${list.next++}. ` : '- ', written: false });
      }
    } else if (name === 'td' || name === 'th') write(' ');
    else if (BLOCKS.has(name)) flush();
    else if (name === 'code' || name === 'a' || name in MARKS) {
      if (!ends) {
        // Code holds no other marks.
        if (inline.at(-1)!.tag !== 'code') inline.push({ tag: name, href: name === 'a' ? attribute(tag[3]!, 'href') : null, text: '' });
      } else if (inline.some((open) => open.tag === name)) {
        while (inline.at(-1)!.tag !== name) closeInline();
        closeInline();
      }
    }
  }
  flush();
  return out;
}

const HEADING = /^ {0,3}#{1,6}(\s|$)/;
const ITEM = /^( {0,3}(?:[-*+]|\d{1,9}[.)]) +)/;
const FENCE = /^\s*(`{3,}|~{3,})/;

/**
 * The notes' parts, each with the blank lines before it: a heading, a list's item with all that is under it, a
 * paragraph or a code block. A cut between two of them leaves valid Markdown.
 */
function partsOf(markdown: string): string[] {
  const parts: string[] = [];
  let fence: string | null = null;
  let blank = true;
  let afterHeading = false;
  let before = '';
  /** Where the text of the list item being read starts: a line indented this far is inside it, also when it is an item itself. */
  let inside = Infinity;
  for (const line of markdown.split('\n')) {
    if (fence === null && !line.trim()) {
      blank = true;
      before += '\n';
      continue;
    }
    const heading = fence === null && HEADING.test(line);
    const item = fence === null && line.search(/\S/) < inside ? ITEM.exec(line) : null;
    const starts = fence === null && (heading || afterHeading || item !== null || (blank && !/^\s/.test(line)));
    if (starts) inside = item ? item[1]!.length : Infinity;
    if (starts || !parts.length) parts.push(`${before}${line}\n`);
    else parts[parts.length - 1] += `${before}${line}\n`;
    before = '';
    blank = false;
    afterHeading = heading;
    const mark = FENCE.exec(line)?.[1];
    if (mark && fence === null) fence = mark;
    else if (mark && fence !== null && mark.startsWith(fence)) fence = null;
  }
  return parts;
}

/** The start of a part that is too long on its own, as plain text: half a `**bold` or a link would show its marks. */
function cutPart(part: string, limit: number): string {
  const plain = part
    .trim()
    .replace(/^([-*+]|\d+[.)])\s+/, '')
    .replace(/!?\[([^[\]]*)\]\([^()\s]*\)/g, '$1')
    .replace(/\\([^\w\s])/g, '$1')
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, limit);
  const space = plain.lastIndexOf(' ');
  return `${escapeLineStart(escapeMarkdown(space > limit / 2 ? plain.slice(0, space) : plain))}…`;
}

/** The notes up to `limit` characters, without half an item or a heading with nothing under it at the end. */
function cutNotes(markdown: string, limit: number): string {
  const kept: string[] = [];
  let length = 0;
  let content = false;
  for (const part of partsOf(markdown)) {
    const heading = HEADING.test(part.trimStart());
    if (length + part.trimEnd().length > limit) {
      if (!content && !heading) return `${kept.join('')}\n${cutPart(part, Math.max(limit - length, 100))}`.trim();
      break;
    }
    kept.push(part);
    length += part.length;
    content ||= !heading;
  }
  while (kept.length && HEADING.test(kept.at(-1)!.trimStart())) kept.pop();
  return kept.join('').trim();
}

/** HTML has block tags outside code; a Markdown changelog may well name one (`<p>`) inside it. */
const isHtml = (text: string) => /<\/(h[1-6]|p|ul|ol|li|div|blockquote|pre|table)\s*>/i.test(text.replace(/`[^`\n]*`/g, ''));

/**
 * Turns whatever electron-updater reports as release notes (an HTML or Markdown string, or a list of
 * `{ version, note }` with the full changelog) into short Markdown, for the UI's `ReleaseNotes`, which shows no HTML
 * or images. Notes over `limit` are cut and end with a link to `version`'s release, which has all of them. Anything
 * unusable gives null, never an error: bad notes must not block an update.
 */
export function cleanReleaseNotes(raw: unknown, version: string, limit = RELEASE_NOTES_LIMIT): string | null {
  try {
    const entries: Array<{ version?: unknown; note?: unknown }> = typeof raw === 'string' ? [{ note: raw }] : Array.isArray(raw) ? raw.map((entry: unknown) => entry ?? {}) : [];
    let cut = false;
    const notes = entries
      .map(({ version: of, note }) => {
        if (typeof note !== 'string') return '';
        cut ||= note.length > RAW_LIMIT;
        const text = note.slice(0, RAW_LIMIT);
        const markdown = isHtml(text) ? htmlToMarkdown(text) : withoutControls(text).replace(/\n{3,}/g, '\n\n').trim();
        return markdown && typeof of === 'string' ? `## ${escapeMarkdown(withoutControls(of).replace(/\s+/g, ' '))}\n\n${markdown}` : markdown;
      })
      .filter(Boolean)
      .join('\n\n');
    if (!notes) return null;
    if (notes.length <= limit && !cut) return notes;
    return `${cutNotes(notes, limit)}\n\n[See the full changelog](${releaseUrl(encodeURIComponent(version))})`.trim();
  } catch {
    return null;
  }
}
