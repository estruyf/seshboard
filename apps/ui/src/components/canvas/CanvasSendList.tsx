import { useCallback, useEffect, useState } from 'react';
import type { CanvasSending } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { toast } from '../../state/toastStore.ts';
import { Button } from '../ui/Button.tsx';

/** Whom a canvas may message, read again when a canvas's permissions or code change. Null until it is read. */
export function useCanvasSending(cwd: string | null, canvasId: string): CanvasSending | null {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [sending, setSending] = useState<CanvasSending | null>(null);
  const read = useCallback(() => void client?.call('canvases.sending', { cwd, id: canvasId }).then(setSending, () => {}), [client, cwd, canvasId]);
  useEffect(() => read(), [read]);
  useEffect(() => client?.on('canvases.changed', read), [client, read]);
  return sending;
}

/** The companions and sessions a canvas messages without asking (Always allow on its question), each with Take back. */
export function CanvasSendList({ cwd, canvasId, sending }: { cwd: string | null; canvasId: string; sending: CanvasSending | null }) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [busy, setBusy] = useState<string | null>(null);
  if (!sending) return null;
  const takeBack = async (kind: 'companion' | 'session', targetId: string, name: string) => {
    if (!client || busy) return;
    setBusy(targetId);
    try {
      await client.call('canvases.forgetAllow', { cwd, id: canvasId, kind, targetId });
    } catch (e) {
      toast(`Couldn't take back the permission for ${name}: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="grid gap-1" data-canvas-allows={canvasId}>
      <span className="text-meta text-muted">Sends messages without asking</span>
      {sending.allowed.length === 0 ? (
        <span className="text-ui text-muted" data-canvas-allows-none>To nobody. It asks before each message.</span>
      ) : (
        <ul className="grid gap-1">
          {sending.allowed.map((a) => (
            <li key={`${a.kind}:${a.targetId}`} className="flex min-w-0 items-center gap-3 text-ui" data-canvas-allow={a.targetId}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-text">{a.name}</span>
                <span className="block text-meta text-muted">{a.changed ? 'The canvas’s code changed since, so it asks again' : a.kind === 'companion' ? 'Companion' : 'Session'}</span>
              </span>
              <Button size="sm" onClick={() => void takeBack(a.kind, a.targetId, a.name)} disabled={!client || busy !== null} aria-busy={busy === a.targetId} aria-label={`Take back the permission for ${a.name}`} data-canvas-allow-take-back={a.targetId}>
                {busy === a.targetId ? 'Taking back…' : 'Take back'}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
