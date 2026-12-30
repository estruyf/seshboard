import { useEffect, useRef, type KeyboardEvent } from 'react';
import { LoaderCircle, RotateCw, X } from 'lucide-react';
import { canvasEnded, type Contract, type RemoteCanvas, type RpcClient } from '@seshboard/protocol/client';
import { openRemoteCanvas, showingRemoteCanvas, useRemoteCanvasStore } from '../../state/remoteCanvasStore.ts';
import { CanvasIcon } from '../canvas/CanvasIcon.tsx';
import { canvasPageElement, canvasPageKey, showCanvasPage } from '../canvas/canvasPages.ts';
import { OVERLAY_SELECTOR } from '../session/permissionKeys.ts';
import { PanelResizeEdge, PanelSize, sidePanelClass } from '../transcript/PanelSize.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

interface RemoteCanvasPanelProps {
  client: RpcClient<Contract>;
  computerId: string;
  /** That computer's name. */
  computer: string;
  connected: boolean;
  sessionId: string;
  rowId: string;
  /** The canvas's key there. */
  canvasKey: string;
  /** As that computer has it now; null once it is gone from its list. */
  canvas: RemoteCanvas | null;
  width: number;
  onWidth(width: number): void;
  full: boolean;
  onFull(full: boolean): void;
  onClose(): void;
}

/**
 * A canvas of a session on another computer (docs/canvases.md, On another device). It runs there, with what it reads and
 * writes there; its page comes through a port here that reaches that canvas and nothing else. Trust, Stop and what
 * changes the canvas stay on that computer: this panel says where to go for them.
 */
export function RemoteCanvasPanel({ client, computerId, computer, connected, sessionId, rowId, canvasKey, canvas, width, onWidth, full, onFull, onClose }: RemoteCanvasPanelProps) {
  const pageKey = canvasPageKey(rowId, canvasKey);
  const view = useRemoteCanvasStore((s) => s.views.get(pageKey) ?? null);
  const slot = useRef<HTMLDivElement>(null);
  // One removed there meanwhile still has a name to say so.
  const known = useRef(canvas);
  if (canvas) known.current = canvas;
  const name = known.current?.name ?? 'Canvas';
  const open = () => void openRemoteCanvas(client, pageKey, { computerId, sessionId, canvas: canvasKey, name, computer });

  useEffect(() => showingRemoteCanvas(pageKey), [pageKey]);
  const wanted = connected && (!view || view.stale);
  useEffect(() => {
    if (wanted) open();
  }, [wanted, pageKey]);

  // Trusted, started or given its project there meanwhile: it opens by itself then.
  const standing = canvas && `${canvas.trusted} ${canvas.held} ${canvas.needsProject}`;
  const stood = useRef(standing);
  useEffect(() => {
    if (stood.current === standing) return;
    stood.current = standing;
    if (connected && view?.problem && !view.problem.retry && canvas?.trusted && !canvas.held && !canvas.needsProject) open();
  }, [standing, connected, view?.problem]);

  // Its port here stays through a restart there, so only the page is loaded again.
  const ended = view?.id && connected ? canvasEnded(canvas, computer) : null;
  const wasEnded = useRef(false);
  useEffect(() => {
    if (wasEnded.current && !ended && view?.id && canvas?.state === 'running') canvasPageElement(pageKey)?.reload();
    if (canvas?.state !== 'starting') wasEnded.current = ended !== null;
  }, [ended === null, canvas?.state]);

  const url = view?.url ?? null;
  const partition = view?.partition ?? null;
  useEffect(() => {
    if (url && partition && slot.current) return showCanvasPage(pageKey, canvasKey, url, partition, slot.current);
  }, [url, partition, pageKey, canvasKey]);

  const state = view?.problem ? 'problem' : url ? 'page' : 'opening';
  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || state === 'page' || event.defaultPrevented || document.querySelector(OVERLAY_SELECTOR)) return;
    event.preventDefault();
    onClose();
  };
  return (
    <aside aria-label={`${name} on ${computer}`} tabIndex={-1} onKeyDown={onKey} className={sidePanelClass(full)} style={full ? undefined : { width }} data-remote-canvas-panel={known.current?.id ?? canvasKey} data-remote-canvas-state={state}>
      {!full && <PanelResizeEdge width={width} onWidth={onWidth} label={`${name} panel width`} />}
      <header className="@container/toolbar flex h-10 shrink-0 items-center gap-1 border-b border-border px-3">
        <span className="mr-1 flex shrink-0 text-muted">
          <CanvasIcon name={name} icon={known.current?.icon ?? null} size={14} />
        </span>
        <h2 className="min-w-0 truncate text-ui font-semibold text-text">{name}</h2>
        <span className="min-w-0 grow truncate text-meta text-muted" data-tooltip={`This canvas runs on ${computer}`}>
          {`on ${computer}`}
        </span>
        <Button
          variant="quiet"
          size="sm"
          iconOnly
          icon={<RotateCw size={14} aria-hidden />}
          aria-label={`Reload ${name}`}
          data-tooltip="Reload"
          disabled={!connected || view?.opening}
          onClick={() => (view?.id && !ended ? canvasPageElement(pageKey)?.reload() : open())}
          data-remote-canvas-reload
        />
        <PanelSize full={full} onChange={onFull} />
        <Button variant="quiet" size="sm" iconOnly icon={<X size={14} aria-hidden />} aria-label={`Close ${name}`} onClick={onClose} data-remote-canvas-close />
      </header>
      {!connected && url && (
        <Notice tone="caution" className="mx-3 my-2 shrink-0" data-remote-canvas-strip="offline">
          {`${computer} isn’t connected. This is what the canvas showed last.`}
        </Notice>
      )}
      {ended && (
        <Notice
          tone="caution"
          className="mx-3 my-2 shrink-0"
          actions={
            ended.retry && (
              <Button size="sm" onClick={open}>
                Open again
              </Button>
            )
          }
          data-remote-canvas-strip="ended"
        >
          {ended.line}
        </Notice>
      )}
      {state === 'page' ? (
        <div ref={slot} className="min-h-0 flex-1 bg-white" data-remote-canvas-slot />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 text-body">
          {view?.problem ? (
            <>
              <h3 className="text-ui font-semibold text-text">{view.problem.title}</h3>
              <p role="status" className="[overflow-wrap:anywhere] text-muted select-text" data-remote-canvas-problem>
                {view.problem.line}
              </p>
              {view.problem.retry && (
                <div>
                  <Button size="md" onClick={open} disabled={!connected} data-remote-canvas-retry>
                    Try again
                  </Button>
                </div>
              )}
            </>
          ) : (
            <p role="status" className="flex items-center gap-2 text-muted">
              {connected && <LoaderCircle size={14} className="shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />}
              {connected ? `Opening ${name} on ${computer}…` : `${computer} isn’t connected. ${name} opens once it is back.`}
            </p>
          )}
        </div>
      )}
    </aside>
  );
}

/** Over the message box, once the conversation opened or named a canvas. It opens only when you ask for it. */
export function RemoteCanvasOffer({ canvas, computer, onOpen, onDismiss }: { canvas: RemoteCanvas; computer: string; onOpen(): void; onDismiss(): void }) {
  return (
    <Notice
      icon={<CanvasIcon name={canvas.name} icon={canvas.icon} size={14} />}
      actions={
        <Button size="sm" onClick={onOpen} data-tooltip="Show it beside the chat" data-remote-canvas-offer-open>
          Open
        </Button>
      }
      onDismiss={onDismiss}
      data-remote-canvas-offer={canvas.id}
    >
      <span className="font-semibold text-text">{canvas.name}</span> {`on ${computer}`}
    </Notice>
  );
}
