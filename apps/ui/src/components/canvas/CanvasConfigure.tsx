import { Settings2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { CanvasSettingsEditor } from './CanvasSettingsEditor.tsx';
import { useMyCanvases } from './useMyCanvases.ts';

/**
 * Configure, in the header of one of your canvases: its settings.json as the form Settings › Canvases shows, in a
 * dialog. Its projects are what the project picker offers; its companions join the message box beside it.
 */
export function CanvasConfigure({ canvasId, name }: { canvasId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const { canvases, loaded } = useMyCanvases();
  const mine = canvases.find((c) => c.id === canvasId) ?? null;
  return (
    <>
      <Button variant="quiet" size="sm" iconOnly icon={<Settings2 size={14} aria-hidden />} aria-label={`Configure ${name}`} data-tooltip="Configure its projects and companions" aria-haspopup="dialog" onClick={() => setOpen(true)} data-canvas-configure={canvasId} />
      {open && (
        <Dialog title={`Configure ${name}`} subtitle="Saved in its settings.json." width="md" onClose={() => setOpen(false)} data-canvas-configure-dialog={canvasId}>
          {mine ? <CanvasSettingsEditor canvas={mine} onDone={() => setOpen(false)} inDialog /> : <p className="text-ui text-muted">{loaded ? 'This canvas is not in your canvases folder any more.' : 'Reading…'}</p>}
        </Dialog>
      )}
    </>
  );
}
