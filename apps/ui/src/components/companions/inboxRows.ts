import { jobMatches, type TrayState } from '@seshboard/protocol/client';
import type { ThreadRow } from './companionThreads.ts';

export type InboxFilter = Exclude<TrayState, 'follow-up'>;

/** How many jobs today's list shows before "N more today". */
const TODAY_JOBS = 8;

/**
 * Without a filter the list holds what is still alive: General, queued starts and every job that isn't done. Done
 * jobs are behind the Done chip, and search looks through everything. The list and Done go by day: today's rows
 * first, then the older ones in an Earlier section of their own (`older`), so its toggle stays above what it opened.
 * The other chips are few and alive, and list all their jobs at once.
 */
export function inboxRows(rows: readonly ThreadRow[], filter: InboxFilter | null, earlier: boolean, query: string, more = false) {
  const matches = filter ? rows.filter((r) => r.job && (r.state === filter || (filter === 'review' && r.state === 'follow-up'))) : rows.filter((r) => r.state !== 'done');
  const byDay = !filter || filter === 'done';
  const searching = !!query.trim();
  const isToday = (r: ThreadRow) => r.today || !r.job;
  const today = matches.filter(isToday);
  let visible: readonly ThreadRow[] = today;
  let older: readonly ThreadRow[] = [];
  if (searching) visible = (filter ? matches : rows).filter((r) => jobMatches({ title: r.title, project: r.job?.project ?? '' }, query));
  else if (!byDay) visible = matches;
  else if (earlier) older = matches.filter((r) => !isToday(r));
  else if (!more) {
    let jobs = 0;
    visible = today.filter((r) => !r.job || jobs++ < TODAY_JOBS);
  }
  return {
    visible,
    older,
    moreCount: searching || !byDay || earlier ? 0 : today.length - visible.length,
    earlierCount: searching || !byDay ? 0 : matches.length - today.length,
    order: [...visible, ...older].filter((r) => r.state !== 'queued').map((r) => r.id),
  };
}
