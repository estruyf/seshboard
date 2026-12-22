import { marked, type Token, type Tokens } from 'marked';
import { HIGHLIGHT_MARKER, drivePathInMarkdown, fileRefFromHref, fileRefInCode, findFileRefs, findSessionFiles, replyImageFile } from '@seshboard/protocol/remote-client';

/**
 * Markdown in Claude's answers, as plain data for React to draw: never HTML. `marked`'s lexer reads the text; this
 * maps its tokens to a few node types, so raw HTML in a transcript stays text (React escapes it) and a link only works
 * for `http:` and `https:`. Pure, so what can and can't come out of it is easy to check.
 *
 * An absolute path to a file that previews (`findSessionFiles`) is a `file` node: the session view opens it through
 * the computer (`files.read`), which gives only files of the session's project and files the session made. With `asks`
 * the computer says which paths open (`files.resolve`), so everything with the shape of a path is one: also a relative
 * path in inline code or a link (`src/a.ts:12`), and a file of any kind. An image at an absolute path is an
 * `image` node, read under the same rule (`files.image`); with `asks`, one at a relative path is too.
 */

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong' | 'em' | 'del'; children: Inline[] }
  | { type: 'code'; text: string }
  /** `href` null: not a web address, so it shows as text. */
  | { type: 'link'; href: string | null; children: Inline[] }
  /**
   * A path to a file on the computer; `code`: it was inline code. `text`: what was written, when that is more than the
   * path (a line after it). `link`: the words of a Markdown link to it.
   */
  | { type: 'file'; path: string; code: boolean; text?: string; link?: Inline[] }
  /** An image in a file on the computer. */
  | { type: 'image'; path: string; alt: string }
  | { type: 'br' };

export type Block =
  | { type: 'heading'; depth: number; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { type: 'code'; lang: string | null; text: string }
  | { type: 'table'; align: Array<'left' | 'center' | 'right' | null>; header: Inline[][]; rows: Inline[][][] }
  | { type: 'quote'; children: Block[] }
  /** A block (`> [!DELETED]`, GitHub's alerts, Highlights in replies): its token in upper case, its text without the marker. */
  | { type: 'alert'; token: string; children: Block[] }
  | { type: 'rule' };

/** Only web addresses open; `javascript:`, `data:`, `file:` and relative links don't. */
export function safeHref(href: string): string | null {
  try {
    const url = new URL(href);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** Markdown keeps `&amp;` and friends as written; they read as the character. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** Neighbouring text runs as one, so a word isn't split into several nodes. */
function merge(nodes: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const node of nodes) {
    const last = out.at(-1);
    if (node.type === 'text' && last?.type === 'text') out[out.length - 1] = { type: 'text', text: last.text + node.text };
    else out.push(node);
  }
  return out;
}

const fileNode = (path: string, text: string, code: boolean): Inline => ({ type: 'file', path, code, ...(text !== path ? { text } : {}) });

/** Inline code that is only a path, as a `file` node. */
function codeFile(text: string, asks: boolean): Inline | null {
  if (asks) {
    const ref = fileRefInCode(text);
    return ref && fileNode(ref.path, text, true);
  }
  const [found] = findSessionFiles(text);
  return found && found.start === 0 && found.end === text.length ? fileNode(found.path, text, true) : null;
}

/** A text node with its paths as `file` nodes. */
function withFiles(node: Inline, asks: boolean): Inline[] {
  if (node.type !== 'text') return [node];
  const found = asks ? findFileRefs(node.text) : findSessionFiles(node.text);
  if (!found.length) return [node];
  const out: Inline[] = [];
  let at = 0;
  for (const { start, end, path } of found) {
    if (start > at) out.push({ type: 'text', text: node.text.slice(at, start) });
    out.push(fileNode(path, node.text.slice(start, end), false));
    at = end;
  }
  if (at < node.text.length) out.push({ type: 'text', text: node.text.slice(at) });
  return out;
}

/** `files`: paths become `file` nodes, and images show (not inside a link, whose text is the link's). */
function inline(tokens: readonly Token[] | undefined, asks: boolean, files = true): Inline[] {
  const out: Inline[] = [];
  for (const token of tokens ?? []) {
    switch (token.type) {
      case 'text': {
        const t = token as Tokens.Text;
        if (t.tokens?.length) out.push(...inline(t.tokens, asks, files));
        else out.push({ type: 'text', text: decodeEntities(t.text) });
        break;
      }
      case 'escape':
        out.push({ type: 'text', text: (token as Tokens.Escape).text });
        break;
      case 'strong':
      case 'em':
      case 'del':
        out.push({ type: token.type, children: inline((token as Tokens.Strong).tokens, asks, files) });
        break;
      case 'codespan': {
        const text = decodeEntities((token as Tokens.Codespan).text);
        out.push((files && codeFile(text, asks)) || { type: 'code', text: (token as Tokens.Codespan).text });
        break;
      }
      case 'link': {
        const t = token as Tokens.Link;
        const href = safeHref(t.href);
        const children = inline(t.tokens, asks, false);
        const ref = asks && !href ? fileRefFromHref(t.href) : null;
        out.push(ref ? { type: 'file', path: ref.path, code: false, link: children } : { type: 'link', href, children });
        break;
      }
      case 'image': {
        // One on the computer shows; one on the web is its alt text, linked (the app's CSP loads none).
        const t = token as Tokens.Image;
        const path = files ? replyImageFile(drivePathInMarkdown(t.raw, t.href) ?? t.href, { relative: asks }) : null;
        const href = files ? safeHref(t.href) : null;
        const alt = { type: 'text' as const, text: decodeEntities(t.text) || 'image' };
        out.push(path ? { type: 'image', path, alt: decodeEntities(t.text) } : href ? { type: 'link', href, children: [alt] } : alt);
        break;
      }
      case 'br':
        out.push({ type: 'br' });
        break;
      default:
        // Raw HTML and anything new: as the text it was written as.
        out.push({ type: 'text', text: token.raw });
    }
  }
  const merged = merge(out);
  return files ? merged.flatMap((node) => withFiles(node, asks)) : merged;
}

function blocks(tokens: readonly Token[], asks: boolean): Block[] {
  const out: Block[] = [];
  for (const token of tokens) {
    switch (token.type) {
      case 'space':
        break;
      case 'heading': {
        const t = token as Tokens.Heading;
        out.push({ type: 'heading', depth: t.depth, children: inline(t.tokens, asks) });
        break;
      }
      case 'paragraph':
        out.push({ type: 'paragraph', children: inline((token as Tokens.Paragraph).tokens, asks) });
        break;
      case 'text': {
        // A tight list item's text: one paragraph.
        const t = token as Tokens.Text;
        out.push({ type: 'paragraph', children: t.tokens?.length ? inline(t.tokens, asks) : [{ type: 'text', text: decodeEntities(t.text) }] });
        break;
      }
      case 'list': {
        const t = token as Tokens.List;
        out.push({ type: 'list', ordered: t.ordered, start: typeof t.start === 'number' ? t.start : 1, items: t.items.map((item) => blocks(item.tokens, asks)) });
        break;
      }
      case 'code': {
        const t = token as Tokens.Code;
        out.push({ type: 'code', lang: t.lang?.trim() || null, text: t.text });
        break;
      }
      case 'table': {
        const t = token as Tokens.Table;
        out.push({ type: 'table', align: t.align, header: t.header.map((cell) => inline(cell.tokens, asks)), rows: t.rows.map((row) => row.map((cell) => inline(cell.tokens, asks))) });
        break;
      }
      case 'blockquote': {
        const t = token as Tokens.Blockquote;
        // A quote that starts with a marker is a block: its text is read again without it.
        const marker = HIGHLIGHT_MARKER.exec(t.text);
        if (marker) out.push({ type: 'alert', token: marker[1]!.toUpperCase(), children: blocks(marked.lexer(t.text.slice(marker[0].length).replace(/^\r?\n/, ''), { gfm: true, breaks: true }), asks) });
        else out.push({ type: 'quote', children: blocks(t.tokens, asks) });
        break;
      }
      case 'hr':
        out.push({ type: 'rule' });
        break;
      default:
        // A block of raw HTML and anything new: a paragraph of the text as written.
        if (token.raw.trim()) out.push({ type: 'paragraph', children: [{ type: 'text', text: token.raw.replace(/\n+$/, '') }] });
    }
  }
  return out;
}

/** Claude's text as blocks. GitHub's flavour: tables, strikethrough, and line breaks kept as written. */
export function parseMarkdown(text: string, { asks = false }: { asks?: boolean } = {}): Block[] {
  return blocks(marked.lexer(text, { gfm: true, breaks: true }), asks);
}
