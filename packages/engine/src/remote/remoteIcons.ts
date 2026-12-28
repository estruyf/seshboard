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
 * The most references an SVG may have once it has an element that draws what it refers to. Nested ones multiply: ten
 * masks of ten each, eight levels deep, is a few KB and hangs the window that draws it. Eight make some 20 copies at most.
 */
const SVG_REFERENCES_MAX = 8;

/** Text that hides what the rest of the SVG says: an entity, a style sheet or picture of its own, an escape. */
const HIDES = /<!ENTITY|xml-stylesheet|&#|\\|data:/i;
/** Elements that draw something else, or draw it once per point of a line. Icons hardly have them. */
const REFUSED = /[<:](?:marker|image|foreignObject|feImage)(?![\w.-])/i;
/** Elements drawn once for each reference to them. Gradients aren't: an icon may have any number. */
const REPEATED = /[<:](?:use|mask|clipPath|pattern)(?![\w.-])/i;
/** A reference, or a value that repeats one from elsewhere. */
const REFERENCE = /href|url\(|var\(|inherit/gi;

/**
 * Whether an SVG could grow into far more than it looks while it is drawn, which hangs every window that shows it. Read
 * as the text a parser sees: anything but UTF-8 is refused. An icon refused wrongly shows its project's letters.
 */
function heavySvg(dataUrl: string): boolean {
  if (!/^data:image\/svg/i.test(dataUrl)) return false;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
  } catch {
    return true;
  }
  if (text.includes('\0') || /<\?xml[^>]*encoding\s*=\s*["'](?!utf-8["'])/i.test(text)) return true;
  if (HIDES.test(text) || REFUSED.test(text)) return true;
  if (!REPEATED.test(text)) return false;
  // One rule of a style sheet can put its reference on any number of elements.
  return (/[<:]style/i.test(text) && /url\(/i.test(text)) || (text.match(REFERENCE)?.length ?? 0) > SVG_REFERENCES_MAX;
}

const graphemes = new Intl.Segmenter();

function shows({ icon }: RemoteProjectIcon): boolean {
  if (!icon) return true;
  if (icon.kind === 'image') return !heavySvg(icon.dataUrl);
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
