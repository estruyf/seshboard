import type { EngineClient } from '../engine/connection.ts';
import { toast } from './toastStore.ts';

/** What the SDK throws when `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` is set, in a sentence; any other error keeps its text. */
export function backgroundFailure(message: string): string {
  return /DISABLE_BACKGROUND_TASKS|background tasks?\s+(?:are\s+|is\s+)?(?:disabled|turned off)/i.test(message)
    ? 'Background tasks are turned off for this session'
    : `Couldn't run in the background: ${message}`;
}

/** Run in background (Ctrl+B) for a session: the Background button, the shortcut and the palette. Says what went wrong, never throws. */
export function runInBackground(client: EngineClient | null, sessionId: string): void {
  if (!client) return;
  client.call('session.background', { sessionId }).then(
    ({ backgrounded }) => {
      if (!backgrounded) toast('Nothing is running that can go to the background');
    },
    (error: Error) => toast(backgroundFailure(error.message)),
  );
}
