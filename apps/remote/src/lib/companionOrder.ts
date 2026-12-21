import { cleanCompanionOrder, inCompanionOrder, type CompanionOrder } from '@seshboard/protocol/remote-client';
import { stripOrder, type ListedCompanion } from './companions.ts';

/*
 * Your own order of the companions on this device. The rule is the desktop's too (`companionOrder.ts` in the
 * protocol); here is what only the phone has: its default order, the stored text and dragging. Pure, with tests;
 * `companionOrderChoice.ts` keeps it.
 */

/** The stored order, or null for none or one that can't be read. */
export function parseOrder(stored: string | null): CompanionOrder | null {
  try {
    return stored ? cleanCompanionOrder(JSON.parse(stored)) : null;
  } catch {
    return null;
  }
}

/** The companions as the drawer, the sidebar and Home show them: in your own order, or what needs you first. */
export const orderCompanions = <C extends Pick<ListedCompanion, 'key' | 'state' | 'paused'>>(companions: readonly C[], order: CompanionOrder | null): C[] => (order ? inCompanionOrder(companions, order, (c) => c.key) : stripOrder(companions));

/** Where a row dragged `dy` pixels from its place lands, with rows of the same height. */
export function dropPlace(from: number, dy: number, rowHeight: number, count: number): number {
  if (rowHeight <= 0) return from;
  return Math.max(0, Math.min(from + Math.round(dy / rowHeight), count - 1));
}
