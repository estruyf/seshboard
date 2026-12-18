import { jobMatches, type TrayState } from '@seshboard/protocol/client';
import type { ThreadRow } from './companionThreads.ts';

export type InboxFilter = Exclude<TrayState, 'follow-up'>;

/** General stays available even before the first message. Filters and search look through Earlier too. */
export function inboxRows(rows: readonly ThreadRow[], filter: InboxFilter | null, earlier: boolean, query: string, more = false) {
  const matches = filter ? rows.filter((r) => r.job && (r.state === filter || (filter === 'review' && r.state === 'follow-up'))) : rows;
  const today = matches.filter((r) => r.today || !r.job);
  let visible: readonly ThreadRow[] = today;
  if (query.trim()) visible = matches.filter((r) => jobMatches({ title: r.title, project: r.job?.project ?? '' }, query));
  else if (filter || earlier) visible = matches;
  else if (!more) visible = today.filter((r, i) => i < 8 || !r.job);
  return {
    visible,
    moreCount: query.trim() || filter || earlier ? 0 : today.length - visible.length,
    earlierCount: matches.length - today.length,
    order: visible.filter((r) => r.state !== 'queued').map((r) => r.id),
  };
}
