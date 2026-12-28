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

/** The most `<use>` elements an SVG may have: nested ones multiply, and a small file with some 30 already hangs the window that draws it. */
const SVG_USES_MAX = 8;

/** An SVG that grows into far more than it looks: many `<use>`, or an entity of its own. Its text without zero bytes, as UTF-16 has them. */
function heavySvg(dataUrl: string): boolean {
  if (!/^data:image\/svg/i.test(dataUrl)) return false;
  const text = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64').toString('latin1').replaceAll('\0', '');
  return /<!ENTITY/i.test(text) || (text.match(/<(?:[^\s<>/]+:)?use[\s/>]/gi)?.length ?? 0) > SVG_USES_MAX;
}

const graphemes = new Intl.Segmenter();

function shows({ icon }: RemoteProjectIcon): boolean {
  if (!icon) return true;
  // One sign: a word would be drawn over the row's title.
  return icon.kind === 'image' ? !heavySvg(icon.dataUrl) : [...graphemes.segment(icon.value)].length === 1;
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
