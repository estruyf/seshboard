import { apiRetryLine } from './apiRetry.ts';
import type { ApiRetry } from './host.ts';

/** The first thing holding a job up, in the user's clock. A phone passes null to omit the retry countdown. */
export function jobHiccup(live: {
  apiRetry?: ApiRetry | null | undefined;
  usageLimit?: { resetsAt: number | null } | null | undefined;
  queueHold?: string | null | undefined;
  compacting?: boolean | undefined;
  waitLine?: string | null | undefined;
} | null | undefined, now: number | null = Date.now()): string | null {
  if (live?.apiRetry) return `↻ ${apiRetryLine(live.apiRetry, now)}`;
  if (live?.usageLimit) {
    const { resetsAt } = live.usageLimit;
    return resetsAt == null ? 'Hit the usage limit' : `Hit the usage limit · picks up at ${new Date(resetsAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  }
  if (live?.queueHold) return 'Its Up next is on hold';
  if (live?.compacting) return 'Compacting the conversation';
  return live?.waitLine ?? null;
}
