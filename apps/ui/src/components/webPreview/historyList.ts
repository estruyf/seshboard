import type { BrowserVisit } from '@seshboard/protocol/client';
import { basename } from '../../lib/format.ts';

/*
 * The History view's list, as plain data: visits grouped by the local day they happened, newest first, as rows a
 * virtualised list draws (a day's header, then its visits). Pure, so the grouping and labels are tested on their own.
 */

/** A day in the history: its label, its [from, to) range in local time and its visits, newest first. */
export interface HistoryDay {
  key: string;
  label: string;
  from: number;
  to: number;
  visits: BrowserVisit[];
}

export type HistoryRow = { kind: 'day'; day: HistoryDay } | { kind: 'visit'; visit: BrowserVisit; day: HistoryDay };

const startOfDay = (time: number): number => {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

/** The start of the next local day (a day is not always 24 hours, around a clock change). */
const nextDay = (start: number): number => {
  const date = new Date(start);
  date.setDate(date.getDate() + 1);
  return date.getTime();
};

/** A day's heading: Today, Yesterday, else its weekday and date (with the year when it isn't this one). */
export function dayLabel(start: number, now: number, locale?: string): string {
  const today = startOfDay(now);
  if (start === today) return 'Today';
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (start === yesterday.getTime()) return 'Yesterday';
  const date = new Date(start);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** The visits by local day, newest day first; each day keeps the visits' order (newest first). */
export function groupByDay(visits: readonly BrowserVisit[], now: number, locale?: string): HistoryDay[] {
  const days: HistoryDay[] = [];
  const byStart = new Map<number, HistoryDay>();
  for (const visit of [...visits].sort((a, b) => b.visitedAt - a.visitedAt || b.id - a.id)) {
    const from = startOfDay(visit.visitedAt);
    let day = byStart.get(from);
    if (!day) {
      day = { key: String(from), label: dayLabel(from, now, locale), from, to: nextDay(from), visits: [] };
      byStart.set(from, day);
      days.push(day);
    }
    day.visits.push(visit);
  }
  return days;
}

/** The rows the list draws: each day's header, then its visits. */
export function historyRows(days: readonly HistoryDay[]): HistoryRow[] {
  return days.flatMap((day): HistoryRow[] => [{ kind: 'day', day }, ...day.visits.map((visit) => ({ kind: 'visit' as const, visit, day }))]);
}

/**
 * The muted label on a visit from a session, in the global list: the session's title when it is known, else its
 * project's folder. None for the Browser view's own visits, or in a list of one session's.
 */
export function visitPlace(visit: Pick<BrowserVisit, 'sessionId' | 'project'>, sessionTitle: (id: string) => string | null, oneSession: boolean): string | null {
  if (oneSession || !visit.sessionId) return null;
  const title = sessionTitle(visit.sessionId);
  const project = visit.project ? basename(visit.project) : null;
  if (title && project) return `${project} · ${title}`;
  return title ?? project ?? 'A session';
}
