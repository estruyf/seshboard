import { z } from 'zod';
import { RemoteProjectIcon } from '@seshboard/protocol';
import { plainIcon } from '../system/plainSvg.ts';

/** What another computer answered to `projects.icons`: the icons to keep, and the ones not to (by hash, so they aren't asked for again). */
export interface ReadIcons {
  icons: RemoteProjectIcon[];
  refused: Array<{ id: string; hash: string }>;
  more: boolean;
}

const AnswerShape = z.object({ icons: z.array(z.unknown()), more: z.boolean() });
const NamedShape = RemoteProjectIcon.pick({ id: true, hash: true });

const graphemes = new Intl.Segmenter();

function shows({ icon }: RemoteProjectIcon): boolean {
  if (!icon) return true;
  if (icon.kind === 'image') return plainIcon(icon.dataUrl);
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
