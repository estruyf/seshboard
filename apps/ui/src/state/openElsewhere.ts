import type { ElsewhereItem } from './companionElsewhere.ts';
import { leaveCompanionView } from './companionViewActions.ts';
import { useSessions } from './sessionsStore.ts';

/**
 * An item of what waits outside a companion's view, picked: the view goes (what you open takes its place, nothing is
 * put back), then the session opens, or the other companion's chat or its session that asks.
 */
export function openElsewhere(item: ElsewhereItem): void {
  leaveCompanionView({ restore: false });
  useSessions.getState().select(item.sessionId);
}
