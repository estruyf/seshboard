import { Split, Trash2 } from 'lucide-react';
import type { SessionHighlights } from '@seshboard/protocol/client';

/**
 * Highlights in replies on a session's row: Decide while its last reply ends with an open Decision, and how many Deleted
 * blocks its replies had. Nothing for a session without them, so every other row looks as before.
 */
export function RowHighlights({ highlights }: { highlights: SessionHighlights | undefined }) {
  if (!highlights || (!highlights.decide && highlights.deleted === 0 && !highlights.needs)) return null;
  return (
    <>
      {/* The block that put the row in Needs you, for the smoke test; the row's own status shows it. */}
      {highlights.needs && <span hidden data-row-needs={highlights.needs} />}
      {highlights.decide && (
        <span className="flex shrink-0 items-center gap-0.5 rounded bg-decision/12 px-1 text-meta leading-4 font-medium text-decision" data-tooltip="The last reply asks you to decide" data-row-decide>
          <Split size={10} aria-hidden />
          Decide
        </span>
      )}
      {highlights.deleted > 0 && (
        <span
          className="flex shrink-0 items-center gap-0.5 rounded bg-error/10 px-1 text-meta leading-4 text-error tabular-nums"
          role="img"
          aria-label={highlights.deleted === 1 ? '1 Deleted block' : `${highlights.deleted} Deleted blocks`}
          data-tooltip={highlights.deleted === 1 ? 'Its replies name 1 thing it deleted' : `Its replies name ${highlights.deleted} things it deleted`}
          data-row-deleted={highlights.deleted}
        >
          <Trash2 size={10} aria-hidden />
          {highlights.deleted}
        </span>
      )}
    </>
  );
}
