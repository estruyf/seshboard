import { jobMatches, type TrayState } from '@seshboard/protocol/client';
import type { ThreadRow } from './companionThreads.ts';

export type InboxFilter = Exclude<TrayState, 'follow-up'>;

/**
 * General stays available even before the first message. Filters and search look through Earlier too, in one list.
 * Opened without them, Earlier is a section of its own under today's rows (`older`), so its toggle stays above
 * what it opened.
 */
export function inboxRows(rows: readonly ThreadRow[], filter: InboxFilter | null, earlier: boolean, query: string, more = false) {
  const matches = filter ? rows.filter((r) => r.job && (r.state === filter || (filter === 'review' && r.state === 'follow-up'))) : rows;
  const isToday = (r: ThreadRow) => r.today || !r.job;
  const today = matches.filter(isToday);
  let visible: readonly ThreadRow[] = today;
  let older: readonly ThreadRow[] = [];
  if (query.trim()) visible = matches.filter((r) => jobMatches({ title: r.title, project: r.job?.project ?? '' }, query));
  else if (filter) visible = matches;
  else if (earlier) older = matches.filter((r) => !isToday(r));
  else if (!more) visible = today.filter((r, i) => i < 8 || !r.job);
  return {
    visible,
    older,
    moreCount: query.trim() || filter || earlier ? 0 : today.length - visible.length,
    earlierCount: matches.length - today.length,
    order: [...visible, ...older].filter((r) => r.state !== 'queued').map((r) => r.id),
  };
}
