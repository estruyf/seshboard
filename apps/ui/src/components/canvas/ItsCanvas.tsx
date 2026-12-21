import { Pin } from 'lucide-react';
import type { CanvasListed } from '@seshboard/protocol/client';
import { Button } from '../ui/Button.tsx';
import { CanvasIcon } from './CanvasIcon.tsx';
import { changedAgo } from './canvasChanges.ts';

/** In the panel's header: this is the companion's own canvas, and when it last changed it (while that is recent). */
export function ItsCanvasMark({ companion, changedAt, now }: { companion: string; changedAt: number | null; now: number }) {
  const ago = changedAgo(changedAt, now);
  return (
    <span className="mr-1 flex min-w-0 shrink-[99] items-center gap-1.5 text-meta text-muted" data-its-canvas={companion}>
      {ago && (
        <span className="truncate @max-[340px]/toolbar:hidden" data-its-canvas-updated={ago}>
          Updated<span className="@max-[400px]/toolbar:hidden"> by {companion}</span> · {ago}
        </span>
      )}
      <span role="img" aria-label={`${companion}’s canvas`} data-tooltip={`${companion}’s canvas. It opens with the chat, and ${companion} keeps it up to date.`} className="flex size-5 shrink-0 items-center justify-center">
        <Pin size={12} aria-hidden />
      </span>
    </span>
  );
}

/** In the chat's header while there is no room for the canvas beside it: opens it over the chat. A dot says it changed. */
export function ItsCanvasButton({ canvas, name, shown, news, onToggle }: { canvas: CanvasListed; name: string; shown: boolean; news: boolean; onToggle(): void }) {
  return (
    <span className="no-drag relative flex min-w-0 shrink">
      <Button variant={shown ? 'secondary' : 'quiet'} icon={<CanvasIcon name={name} icon={canvas.icon ?? null} size={16} />} aria-pressed={shown} aria-label={news ? `${name}, changed` : name} data-tooltip={shown ? 'Back to the chat' : `Open ${name}`} onClick={onToggle} className="max-w-40 min-w-0" data-its-canvas-button={canvas.id}>
        <span className="truncate @max-[480px]:hidden">{name}</span>
      </Button>
      {news && <span className="pointer-events-none absolute top-0.5 right-0.5 size-2 rounded-full bg-unread" aria-hidden data-its-canvas-news />}
    </span>
  );
}
