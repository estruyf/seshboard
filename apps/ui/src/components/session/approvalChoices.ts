import type { ApprovalCard } from '@seshboard/protocol/client';

/** What each of an approval card's pickers shows before you pick: the value the card set. */
export function initialChoices(card: Pick<ApprovalCard, 'choices'>): Record<string, string> {
  return Object.fromEntries((card.choices ?? []).map((c) => [c.key, c.value]));
}

/** The answer's `updatedInput`: the options you ticked, and the pickers' values when the card has any. */
export function approvalInput(ticked: Record<string, boolean>, choices: Record<string, string>): { options: Record<string, boolean>; choices?: Record<string, string> } {
  return { options: ticked, ...(Object.keys(choices).length ? { choices } : {}) };
}
