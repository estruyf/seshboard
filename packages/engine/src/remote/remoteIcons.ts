import { z } from 'zod';
import { RemoteProjectIcon } from '@seshboard/protocol';

/** What another computer answered to `projects.icons`: the icons to keep, and the ones not to (by hash, so they aren't asked for again). */
export interface ReadIcons {
  icons: RemoteProjectIcon[];
  refused: Array<{ id: string; hash: string }>;
  more: boolean;
}

const AnswerShape = z.object({ icons: z.array(z.unknown()), more: z.boolean() });
const NamedShape = RemoteProjectIcon.pick({ id: true, hash: true });

/**
 * What an SVG from another computer may be made of: plain shapes, gradients, a shadow, and a few cut-outs. An SVG has many
 * ways to grow while it is drawn (nested masks, filters, animations, entities, an SVG inside it), and 2 KB of one hangs
 * every window that shows it. So this lists what an icon needs, not what is known to be bad. Each `<` starts one of these.
 */
const PLAIN_TAG = /<(?:\/?(?:svg|g|path|rect|circle|ellipse|line|polyline|polygon|title|desc|metadata|defs|linearGradient|radialGradient|stop|style|clipPath|mask|use|symbol|filter|feDropShadow)[ \t\r\n/>]|!--|!\[CDATA\[|\?xml[ \t\r\n]|!DOCTYPE[^[>]*>)/g;
/** Characters written so the words here don't show, a file of its own, tiny dashes, and a filter other than `filter="url(#…)"`. */
const NOT_PLAIN = /&#|\\|data:|dasharray|filter\s*(?::|\/\*|=\s*["'](?!url\(#[\w.-]+\)["']))/i;
/** A style sheet in one piece: a comment between two halves of a word would hide it. */
const PLAIN_STYLE = /<style[^<>]*>\s*(?:<!\[CDATA\[)?[^<]*<\/style>/g;
/** A fill or stroke takes a gradient (patterns are refused), and those don't multiply: an icon may have any number. */
const PAINT = /(?:fill|stroke)\s*[:=]\s*["']?url\(/gi;
/** What draws an element once more, or repeats such a reference from elsewhere. */
const REFERENCE = /href|url\(|var\(|inherit/gi;
/** The most of those: nested ones multiply, and eight make some 20 copies at most. */
const SVG_REFERENCES_MAX = 8;
/** The most shadows: in one filter each doubles the work of the one before. */
const SVG_SHADOWS_MAX = 4;

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

/** Whether an SVG is plain enough to draw here, read as the text a parser sees: only UTF-8. One refused wrongly shows its project's letters. */
function plainSvg(dataUrl: string): boolean {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
  } catch {
    return false;
  }
  if (text.includes('\0') || /<\?xml[^>]*encoding\s*=\s*["'](?!utf-8["'])/i.test(text)) return false;
  if (NOT_PLAIN.test(text) || count(text, /</g) !== count(text, PLAIN_TAG) || count(text, /<feDropShadow/g) > SVG_SHADOWS_MAX) return false;
  const styles = text.match(PLAIN_STYLE) ?? [];
  // One rule of a style sheet can put its reference on any number of elements.
  if (styles.length !== count(text, /<style/g) || styles.some((style) => count(style.replace(PAINT, ''), REFERENCE))) return false;
  return count(text.replace(PAINT, ''), REFERENCE) <= SVG_REFERENCES_MAX;
}

const graphemes = new Intl.Segmenter();

function shows({ icon }: RemoteProjectIcon): boolean {
  if (!icon) return true;
  if (icon.kind === 'image') return !/^data:image\/svg/i.test(icon.dataUrl) || plainSvg(icon.dataUrl);
  // One picture, flag or keycap: a word, or a sign as wide as one, would be drawn over the row's title.
  return [...graphemes.segment(icon.value)].length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(icon.value);
}

/**
 * The answer read entry by entry, as `computerData.ts` reads a list: a newer Seshboard may have an icon this version
 * can't show, and that project keeps its letters while the others get theirs. Null when it isn't an answer at all.
 */
export function readIcons(value: unknown): ReadIcons | null {
  const answer = AnswerShape.safeParse(value);
  if (!answer.success) return null;
  const read: ReadIcons = { icons: [], refused: [], more: answer.data.more };
  for (const item of answer.data.icons) {
    const parsed = RemoteProjectIcon.safeParse(item);
    if (parsed.success && shows(parsed.data)) {
      read.icons.push(parsed.data);
      continue;
    }
    const named = NamedShape.safeParse(item);
    if (named.success) read.refused.push(named.data);
  }
  return read;
}
