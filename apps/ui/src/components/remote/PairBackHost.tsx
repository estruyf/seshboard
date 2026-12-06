import { useEngineConnection } from '../../engine/useEngine.ts';
import { useRemote } from '../../state/remoteStore.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';

/**
 * A computer this one just paired with asks to reach it back (#419, "Also let it reach this computer"). No Pair a
 * device dialog is open for it, so this card asks wherever you are, with the code the other computer shows.
 */
export function PairBackHost() {
  const request = useRemote((s) => (s.status?.pairing.request?.back ? s.status.pairing.request : null));
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  if (!request || !client) return null;
  const decide = (allow: boolean) => void client.call('remote.pair.decide', { requestId: request.id, allow }).catch((e: Error) => toast(`Couldn't answer the pairing: ${e.message}`));
  return (
    <Dialog
      title={`Let ${request.name} reach this computer?`}
      width="sm"
      role="alertdialog"
      onClose={() => decide(false)}
      footer={
        <>
          <Button onClick={() => decide(false)} data-pair-back-deny>
            Deny
          </Button>
          <Button variant="primary" onClick={() => decide(true)} data-pair-back-allow>
            Allow
          </Button>
        </>
      }
      data-pair-back-dialog
    >
      <div className="grid gap-3">
        <p className="text-ui text-muted">You just paired with {request.name}. Allow it only if it shows the same code, so agents can message both ways.</p>
        <p className="text-center font-mono text-hero font-semibold tracking-[0.25em] tabular-nums" data-pair-back-code>
          {request.code}
        </p>
      </div>
    </Dialog>
  );
}
