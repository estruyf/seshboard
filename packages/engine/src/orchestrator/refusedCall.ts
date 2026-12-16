import type { BlockedReason, OrchestratorToolResult } from '@seshboard/protocol';

/** Added to a refusal with a card: only the user can change it, so the agent doesn't look for a way round. */
export const CARD_NOTE = 'Only the user can change this, and has a card for it in this conversation. Try again when they say so.';

/** A call that can't go on. `blocked`: what the user can change to let it through, for the card in the conversation (`blocked.ts`). */
export const refusedCall = (text: string, blocked?: BlockedReason): OrchestratorToolResult => ({ text: blocked ? `${text} ${CARD_NOTE}` : text, error: true, ...(blocked ? { blocked } : {}) });
