import type { ImageAttachment, WhileWorking } from '@seshboard/protocol/client';
import type { EngineClient } from '../../engine/connection.ts';
import { ensureCompanionSession } from '../../state/companionsStore.ts';
import { passFocusGate } from '../../state/focusGate.ts';
import { parseRemoteRowId } from '../../state/remoteSelection.ts';
import { useUltrathink } from '../../state/ultrathinkStore.ts';
import { callComputer } from '../computers/callComputer.ts';
import { ultrathinkSend } from '../composer/ultrathink.ts';
import type { QuickCompanion } from './quickStartModel.ts';

/*
 * Quick start's Send to a companion (#424): the message goes to its chat as a normal message, as if typed in its box
 * (not tied to a job, so in its overview it starts a new job or is a general message). One here gets it through
 * `session.send`, after the focus limit's gate, its chat started first when it has none; another computer's through
 * that computer's `session.send`, as its chat's box there sends.
 */

/** What a send came to: sent, held back by you at the focus limit, or why it failed. */
export type CompanionSendOutcome = { kind: 'sent' } | { kind: 'cancelled' } | { kind: 'failed'; message: string };

export async function sendToCompanion(client: EngineClient, companion: QuickCompanion, input: { text: string; attachments: ImageAttachment[]; whileWorking: WhileWorking }): Promise<CompanionSendOutcome> {
  try {
    if (companion.computerId) {
      const ref = companion.chat ? parseRemoteRowId(companion.chat) : null;
      if (!ref) return { kind: 'failed', message: `${companion.name} has no chat on ${companion.computerName} yet.` };
      await callComputer(client, ref.computerId, 'session.send', { sessionId: ref.sessionId, text: input.text, mode: input.whileWorking, images: [] });
      return { kind: 'sent' };
    }
    const sessionId = await ensureCompanionSession(companion.id);
    if (!sessionId) return { kind: 'failed', message: `${companion.name} could not start.` };
    if ((await passFocusGate({ target: sessionId })) !== 'start') return { kind: 'cancelled' };
    // "Ultrathink this turn" from its effort chip here, as its chat's box would add it.
    const armed = !!useUltrathink.getState().armed[sessionId];
    const word = ultrathinkSend(input.text, { armed, steer: false });
    await client.call('session.send', { sessionId, text: word.typed, attachments: input.attachments, fork: false, mode: input.whileWorking });
    if (word.consume) useUltrathink.getState().set(sessionId, false);
    return { kind: 'sent' };
  } catch (error) {
    return { kind: 'failed', message: `Couldn’t send to ${companion.name}: ${error instanceof Error ? error.message : String(error)}` };
  }
}
