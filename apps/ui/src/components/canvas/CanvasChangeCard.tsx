import { createContext, useState, type ReactNode } from 'react';
import { Check, LoaderCircle, Undo2 } from 'lucide-react';
import type { CanvasChangeCall, CompanionColor } from '@seshboard/protocol/client';
import { toast } from '../../state/toastStore.ts';
import { useCanvasChanges } from '../../state/canvasChangeStore.ts';
import { companionColorVars } from '../companions/companionAsk.ts';
import { Button } from '../ui/Button.tsx';

/** How the conversation draws a canvas's change; null where nothing can act on it (the call then shows as a step). */
export const CanvasChangeContext = createContext<((call: CanvasChangeCall) => ReactNode) | null>(null);

/**
 * What a canvas's action changed (docs/canvases.md, Saying what changed), in the conversation in place of the call: its
 * title, each line with the old value struck through above the new one, Show and Undo. What it says comes from the
 * canvas and is drawn as text. `onShow`/`onUndo` are left out where they can't run (a paired computer's, the phone).
 */
export function CanvasChangeCard({ call, color, canvasName, showLabel = 'Show in', onShow, onUndo }: {
  call: CanvasChangeCall;
  /** The companion's colour for its dot; null outside a companion's chat. */
  color: CompanionColor | null;
  canvasName: string;
  /** What `onShow` does, before the canvas's name: a paired computer's canvas is only opened. */
  showLabel?: string;
  onShow?: (() => Promise<void>) | undefined;
  onUndo?: (() => Promise<void>) | undefined;
}) {
  const { change, callId } = call;
  const undone = useCanvasChanges((s) => s.undone.has(callId));
  const [busy, setBusy] = useState<'show' | 'undo' | null>(null);
  const run = async (what: 'show' | 'undo', act: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    try {
      await act();
      if (what === 'undo') useCanvasChanges.getState().setUndone(callId);
    } catch (error) {
      toast(what === 'undo' ? "Couldn't undo it" : "Couldn't show it", { body: (error as Error).message, tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const spin = <LoaderCircle size={12} className="animate-spin motion-reduce:animate-none" aria-hidden />;
  return (
    <section
      aria-label={change.title}
      className="grid max-w-md grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5"
      style={color ? companionColorVars(color) : undefined}
      data-companion-tint={color ? '' : undefined}
      data-canvas-change-card={callId}
      data-canvas-change-state={undone ? 'undone' : 'done'}
    >
      <div className="flex min-w-0 items-start gap-2">
        <span className={`mt-1.5 size-2 shrink-0 rounded-full ${color ? 'bg-(--companion)' : 'bg-accent-ink'}`} aria-hidden />
        <h3 className="min-w-0 flex-1 text-body font-semibold [overflow-wrap:anywhere]">{change.title}</h3>
        <span className="mt-0.5 flex shrink-0 items-center gap-1 text-meta text-muted" role="status">
          {undone ? 'Undone' : <><Check size={12} className="text-ok" aria-hidden /> in the canvas</>}
        </span>
      </div>
      {change.lines.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 pl-4 text-ui">
          {change.lines.map((line, i) => (
            <div key={i} className="contents" data-canvas-change-line>
              <dt className="max-w-32 font-medium text-muted [overflow-wrap:anywhere]">{line.label}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere]">
                {line.before && <del className="block text-muted line-through" data-canvas-change-before><span className="sr-only">Was: </span>{line.before}</del>}
                {line.after && <ins className={`block no-underline ${undone ? 'text-muted' : ''}`} data-canvas-change-after>{line.after}</ins>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {(onShow || (onUndo && change.undo && !undone)) && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 pl-4">
          {onShow && (
            <Button size="sm" disabled={busy !== null} aria-busy={busy === 'show'} onClick={() => void run('show', onShow)} icon={busy === 'show' ? spin : undefined} className="max-w-full min-w-0" data-canvas-change-show>
              <span className="truncate">{showLabel} {canvasName}</span>
            </Button>
          )}
          {onUndo && change.undo && !undone && (
            <Button size="sm" variant="quiet" disabled={busy !== null} aria-busy={busy === 'undo'} onClick={() => void run('undo', onUndo)} icon={busy === 'undo' ? spin : <Undo2 size={12} aria-hidden />} data-canvas-change-undo>
              Undo
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
