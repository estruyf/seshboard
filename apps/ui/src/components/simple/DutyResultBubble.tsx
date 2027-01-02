import type { CompanionCard, SimpleRow } from '@seshboard/protocol/client';
import { DutyResult, useDutyResultText } from '../companions/DutyResult.tsx';
import { SimpleBubble } from './SimpleRows.tsx';

/** What a duty found, in the companion's bubble, with Reply and Copy as on any message of its own. */
export function DutyResultBubble({ row, card }: { row: Extract<SimpleRow<unknown>, { kind: 'bubble' }>; card: CompanionCard }) {
  return (
    <SimpleBubble row={row} text={useDutyResultText(card) ?? card.title}>
      <DutyResult card={card} />
    </SimpleBubble>
  );
}
