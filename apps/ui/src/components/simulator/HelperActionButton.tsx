import { Download, LoaderCircle, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { installSimulatorHelper } from '../../state/simulatorActions.ts';
import { Button } from '../ui/Button.tsx';

/** Download now or Retry for SimDeck: busy while the request runs, and a second click waits. */
export function HelperActionButton({ action, className }: { action: 'download' | 'retry'; className?: string }) {
  const [busy, setBusy] = useState(false);
  const retry = action === 'retry';
  return (
    <Button
      size="sm"
      className={className}
      disabled={busy}
      aria-busy={busy || undefined}
      icon={busy ? <LoaderCircle size={12} className="animate-spin" aria-hidden /> : retry ? <RefreshCw size={12} aria-hidden /> : <Download size={12} aria-hidden />}
      onClick={() => {
        setBusy(true);
        void installSimulatorHelper().finally(() => setBusy(false));
      }}
      data-simulator-helper-action={action}
    >
      {busy ? (retry ? 'Retrying…' : 'Downloading…') : retry ? 'Retry' : 'Download now'}
    </Button>
  );
}
