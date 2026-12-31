import { Settings2 } from 'lucide-react';
import { useState } from 'react';
import type { CanvasListed } from '@seshboard/protocol/client';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { CanvasSendList, useCanvasSending } from './CanvasSendList.tsx';
import { CanvasSettingsEditor } from './CanvasSettingsEditor.tsx';
import { ProjectCanvasSettings } from './ProjectCanvasSettings.tsx';
import { useMyCanvases } from './useMyCanvases.ts';

/**
 * Configure, in a canvas's header, as a dialog. One of yours: its settings.json as the form Settings › Canvases shows
 * (its projects are what the project picker offers; its companions join the message box beside it). A project's: its
 * companions, kept on this computer. Both list whom it messages without asking (`host.send`), with Take back.
 */
export function CanvasConfigure({ canvas, cwd }: { canvas: CanvasListed; cwd: string | null }) {
  const [open, setOpen] = useState(false);
  const own = canvas.source === 'user';
  if (!own && !cwd) return null;
  const close = () => setOpen(false);
  return (
    <>
      <Button variant="quiet" size="sm" iconOnly icon={<Settings2 size={14} aria-hidden />} aria-label={`Configure ${canvas.name}`} data-tooltip={own ? 'Configure its projects and companions' : 'Configure its companions'} aria-haspopup="dialog" onClick={() => setOpen(true)} data-canvas-configure={canvas.id} />
      {open && (
        <Dialog title={`Configure ${canvas.name}`} subtitle={own ? 'Saved in its settings.json.' : 'Saved on this computer, not in the project.'} width="md" onClose={close} data-canvas-configure-dialog={canvas.id}>
          {own ? <MineBody canvas={canvas} cwd={cwd} onDone={close} /> : <ProjectBody canvas={canvas} cwd={cwd!} onDone={close} />}
        </Dialog>
      )}
    </>
  );
}

function MineBody({ canvas, cwd, onDone }: { canvas: CanvasListed; cwd: string | null; onDone(): void }) {
  const { canvases, loaded } = useMyCanvases();
  const sending = useCanvasSending(cwd, canvas.id);
  const mine = canvases.find((c) => c.id === canvas.id) ?? null;
  if (!mine) return <p className="text-ui text-muted">{loaded ? 'This canvas is not in your canvases folder any more.' : 'Reading…'}</p>;
  return (
    <div className="grid gap-4">
      <CanvasSendList cwd={cwd} canvasId={canvas.id} sending={sending} />
      <CanvasSettingsEditor canvas={mine} onDone={onDone} inDialog />
    </div>
  );
}

function ProjectBody({ canvas, cwd, onDone }: { canvas: CanvasListed; cwd: string; onDone(): void }) {
  const sending = useCanvasSending(cwd, canvas.id);
  if (!sending) return <p className="text-ui text-muted">Reading…</p>;
  return <ProjectCanvasSettings cwd={cwd} canvasId={canvas.id} name={canvas.name} sending={sending} onDone={onDone} />;
}
