import type { HighlightBlock } from '@seshboard/protocol/client';
import { HighlightIcon } from './HighlightIcon.tsx';
import { HIGHLIGHT_FILL, HIGHLIGHT_TEXT, HIGHLIGHT_TINT } from './highlightLook.ts';

/** A block's name as a chip: its colour's bar, icon and tint (Settings' list of blocks). */
export function HighlightChip({ block }: { block: Pick<HighlightBlock, 'name' | 'icon' | 'colour'> }) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-2">
      <span className={`h-5 w-[3px] shrink-0 rounded-full ${HIGHLIGHT_FILL[block.colour]}`} aria-hidden />
      <span className={`inline-flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-ui font-semibold ${HIGHLIGHT_TEXT[block.colour]} ${HIGHLIGHT_TINT[block.colour]}`}>
        <HighlightIcon name={block.icon} size={13} />
        <span className="truncate">{block.name}</span>
      </span>
    </span>
  );
}
