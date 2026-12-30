import type { PermissionDecision, RemotePrompt } from '@seshboard/protocol/remote-client';
import { holdAskWords } from './askDrafts.ts';
import type { Client } from './Connected.tsx';
import { toast } from './Toasts.tsx';

type Answered = 'done' | 'gone' | 'failed';
/** The prompts an answer is on its way for. */
const sending = new Set<string>();

/**
 * Answers a prompt and says how it went in a toast: Allowed or Denied, "Already answered" when another device (or the
 * computer) was first, or why it failed. `gone` means the prompt is no longer open, so the list should refresh.
 */
export async function answer(client: NonNullable<Client>, prompt: RemotePrompt, decision: PermissionDecision, sessionTitle: string | undefined): Promise<Answered> {
  // One prompt can have two cards, in a companion's thread and in its chat: they send one answer.
  if (sending.has(prompt.requestId)) return 'failed';
  sending.add(prompt.requestId);
  // What you typed goes with a no; with a yes it is kept for the message box (`SessionView`).
  const words = decision.behavior === 'deny' ? holdAskWords(prompt.requestId) : null;
  try {
    await client.call('session.respond', { requestId: prompt.requestId, decision });
    toast(decision.behavior === 'allow' ? 'Allowed' : 'Denied', { detail: sessionTitle });
    return 'done';
  } catch (error) {
    if ((error as { code?: string }).code === 'NOT_FOUND') {
      words?.back();
      toast('Already answered', { detail: sessionTitle });
      return 'gone';
    }
    words?.back();
    toast(error instanceof Error ? error.message : "The answer didn't reach your computer.", { tone: 'error' });
    return 'failed';
  } finally {
    sending.delete(prompt.requestId);
  }
}
