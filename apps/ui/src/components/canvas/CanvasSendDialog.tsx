import { useEffect, useRef, useState } from 'react';
import type { CanvasSendChoice, CanvasSendQuestion } from '@seshboard/protocol/client';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';

/**
 * Asks you before a canvas sends a message (`host.send`, docs/canvases.md): which canvas, to whom, and the text as it
 * goes out. Closing it answers no. The focus starts on the text and a click beside it does nothing, so the Return you
 * gave the canvas doesn't answer.
 */
export function CanvasSendDialog({ ask, onAnswer }: { ask: CanvasSendQuestion & { askId: string }; onAnswer(answer: CanvasSendChoice): Promise<void> }) {
  const { canvas, target } = ask;
  const text = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<CanvasSendChoice | null>(null);
  // The second click of a double click in the canvas is no answer.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 500);
    return () => clearTimeout(timer);
  }, []);
  const off = !ready || busy !== null;
  const answer = (choice: CanvasSendChoice) => {
    if (busy) return;
    setBusy(choice);
    void onAnswer(choice).finally(() => setBusy(null));
  };
  return (
    <Dialog
      role="alertdialog"
      width="sm"
      title={`Send this to ${target.name}?`}
      subtitle={`${canvas.name}${canvas.project ? `, a canvas of ${canvas.project},` : ''} wants to send a message to this ${target.kind}. It arrives marked as coming from the canvas.`}
      onClose={() => answer('no')}
      dismissable={false}
      initialFocus={text}
      data-canvas-send-ask={ask.askId}
      footer={
        <>
          <Button onClick={() => answer('no')} disabled={off} data-canvas-send-answer="no">
            Don’t allow
          </Button>
          {ask.always && (
            <Button onClick={() => answer('always')} disabled={off} aria-busy={busy === 'always'} data-canvas-send-answer="always">
              {busy === 'always' ? 'Sending…' : 'Always allow'}
            </Button>
          )}
          <Button variant="primary" onClick={() => answer('once')} disabled={off} aria-busy={busy === 'once'} data-canvas-send-answer="once">
            {busy === 'once' ? 'Sending…' : 'Allow once'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <div ref={text} tabIndex={0} role="group" aria-label="The message" className="max-h-56 overflow-y-auto rounded-lg bg-text/6 px-3 py-2 text-body whitespace-pre-wrap select-text [overflow-wrap:anywhere]" data-canvas-send-text>
          {ask.text}
        </div>
        {target.paused && <p className="text-ui text-caution" data-canvas-send-paused>{`${target.name} is paused. Sending this makes it work on the message now.`}</p>}
        {ask.always && <p className="text-meta text-muted">{`Always allow covers every message from this canvas to ${target.name}, until its code changes. Take it back with Configure in the canvas’s header.`}</p>}
      </div>
    </Dialog>
  );
}
