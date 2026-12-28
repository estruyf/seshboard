/**
 * What an SVG nobody picked by hand (from a repository or another computer) may be made of: plain shapes, gradients, a
 * shadow, and a few cut-outs. An SVG has many ways to grow while it is drawn (nested masks, filters, animations, entities,
 * an SVG inside it), and 2 KB of one hangs every window that shows it. So this lists what an icon needs, not what is known
 * to be bad. Each `<` starts one of these. In the patterns here each repeat
 * stops at the next `<`, and no two in a row can take the same text, so a hostile file can't make them slow.
 */
const PLAIN_TAG = /<(?:\/?(?:svg|g|path|rect|circle|ellipse|line|polyline|polygon|title|desc|metadata|defs|linearGradient|radialGradient|stop|style|clipPath|mask|use|symbol|filter|feDropShadow)[ \t\r\n/>]|!--|!\[CDATA\[|\?xml[ \t\r\n]|!DOCTYPE[^[<>]*>)/g;
/** Characters written so the words here don't show, a file of its own, tiny dashes, and a filter other than `filter="url(#…)"`. */
const NOT_PLAIN = /&#|\\|data:|dasharray|filter\s*(?::|\/\*|=\s*["'](?!url\(#[\w.-]+\)["']))/i;
/** A style sheet in one piece: a comment between two halves of a word would hide it. */
const PLAIN_STYLE = /<style[^<>]*>(?:\s*<!\[CDATA\[)?[^<]*<\/style>/g;
/** A fill or stroke takes a gradient (patterns are refused), and those don't multiply: an icon may have any number. */
const PAINT = /(?:fill|stroke)\s*[:=]\s*["']?url\(/gi;
/** What draws an element once more, or repeats such a reference from elsewhere. */
const REFERENCE = /href|url\(|var\(|inherit/gi;
/** The most of those: nested ones multiply, and eight make some 20 copies at most. */
const SVG_REFERENCES_MAX = 8;
/** The most shadows: in one filter each doubles the work of the one before. */
const SVG_SHADOWS_MAX = 4;

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

/** Whether an icon can be drawn here: any bitmap, and an SVG that is plain enough, read as the text a parser sees: only UTF-8. One refused wrongly shows its project's next icon, or letters. */
export function plainIcon(dataUrl: string): boolean {
  if (!/^data:image\/svg/i.test(dataUrl)) return true;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
  } catch {
    return false;
  }
  if (text.includes('\0') || /<\?xml[^<>]*encoding\s*=\s*["'](?!utf-8["'])/i.test(text)) return false;
  if (NOT_PLAIN.test(text) || count(text, /</g) !== count(text, PLAIN_TAG) || count(text, /<feDropShadow/g) > SVG_SHADOWS_MAX) return false;
  const styles = text.match(PLAIN_STYLE) ?? [];
  // One rule of a style sheet can put its reference on any number of elements.
  if (styles.length !== count(text, /<style/g) || styles.some((style) => count(style.replace(PAINT, ''), REFERENCE))) return false;
  return count(text.replace(PAINT, ''), REFERENCE) <= SVG_REFERENCES_MAX;
}
