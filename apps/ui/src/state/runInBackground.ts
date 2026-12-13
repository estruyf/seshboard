import type { EngineClient } from '../engine/connection.ts';
import { toast } from './toastStore.ts';

/** Run in background (Ctrl+B) for a session: the Background button, the shortcut and the palette. Says what went wrong, never throws. */
export function runInBackground(client: EngineClient | null, sessionId: string): void {
  if (!client) return;
  client.call('session.background', { sessionId }).then(
    ({ backgrounded }) => {
      if (!backgrounded) toast('Nothing is running that can go to the background');
    },
    (error: Error) => toast(`Couldn't run in the background: ${error.message}`),
  );
}
