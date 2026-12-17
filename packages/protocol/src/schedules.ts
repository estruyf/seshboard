// Scheduled sessions (#173): the rules, without zod, React or the engine. A rule says on which days and at what local
// time a schedule runs; everything here works in the computer's local time, so a run follows a time zone or DST change.
// Shared: the engine decides when a run is due, and the UI shows the rule in words and the next runs.

/**
 * On which days a schedule runs. Days of the week are numbered as `Date.getDay()` does: 0 Sunday to 6 Saturday. `once`
 * runs on one local date (`YYYY-MM-DD`) and never again. `weekly` runs every `every` weeks (1 to 4, default 1), counted
 * from the week of `from` (a local date, needed when `every` is more than 1), and never before `from`. `monthly` runs on
 * day 1 to 31, or -1 for the last day. `monthlyNth` runs on the first to fourth (`nth` 1 to 4) or last (-1) weekday of
 * the month, or working day (`workday`: Monday to Friday).
 */
export type ScheduleRepeat =
  | { kind: 'once'; date: string }
  | { kind: 'daily' }
  | { kind: 'weekdays' }
  | { kind: 'weekly'; days: number[]; every?: number; from?: string }
  | { kind: 'monthly'; day: number }
  | { kind: 'monthlyNth'; nth: number; weekday: number | 'workday' };

/**
 * When a repeating schedule stops: after its runs on a local date (`date`), or after a number of runs (`after`). `done`
 * is how many of those runs happened (started or queued), Seshboard's own count: the scheduler adds to it and a save
 * keeps the stored one (`carryDone`).
 */
export type ScheduleEnds = { kind: 'date'; date: string } | { kind: 'after'; runs: number; done?: number };

/** Runs again during the day: every `everyMinutes` (15 to 360) after the rule's time, up to and with `until` (`HH:MM`). */
export type ScheduleDuring = { everyMinutes: number; until: string };

/**
 * A schedule's rule: the days, the local time as `HH:MM` (24-hour), more runs during the day (none, when left out; not
 * for once), and when it ends (never, when left out).
 */
export type ScheduleRule = ScheduleRepeat & { time: string; repeatDuring?: ScheduleDuring; ends?: ScheduleEnds };

/** What a schedule does with runs that were due while Seshboard was closed or the computer slept. */
export type ScheduleMissed = 'run' | 'skip';

/**
 * How a run ended. `started`: a new session. `queued`: it went to the queue at a limit. `skipped`: the last run was still
 * busy. `missed`: it was due while Seshboard was closed (Skip it). `failed`: it couldn't start (the folder is gone).
 */
export type ScheduleRunResult = 'started' | 'queued' | 'skipped' | 'missed' | 'failed';

import { isSameOrInside } from './paths.ts';
import type { Schedule, ScheduleLastRun } from './scheduleSchema.ts';

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** Short and full day names, by `getDay()`. */
export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const DAY_PLURAL = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'] as const;
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

/** The days of the week in the order the week is shown: Monday first. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

/** `08:00` as hours and minutes; null when it isn't a valid 24-hour time. */
export function parseTime(time: string): { hours: number; minutes: number } | null {
  const match = TIME.exec(time);
  return match ? { hours: Number(match[1]), minutes: Number(match[2]) } : null;
}

/** `2026-10-19` as a local year, month (0-11) and day; null when it isn't a real date. */
export function parseDate(date: string): { year: number; month: number; date: number } | null {
  const match = DATE.exec(date);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const check = new Date(year, month, day);
  return check.getFullYear() === year && check.getMonth() === month && check.getDate() === day ? { year, month, date: day } : null;
}

/** Why a rule can't be saved, in words for the dialog; null when it is fine. */
export function ruleProblem(rule: ScheduleRule): string | null {
  if (!parseTime(rule.time)) return 'Pick a time.';
  if (rule.kind === 'once' && !parseDate(rule.date)) return 'Pick a date.';
  if (rule.kind === 'weekly') {
    if (rule.days.length === 0) return 'Pick at least one day.';
    if (rule.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return 'Pick days of the week.';
  }
  if (rule.kind === 'weekly' && rule.every !== undefined) {
    if (!Number.isInteger(rule.every) || rule.every < 1 || rule.every > 4) return 'Pick every 1 to 4 weeks.';
    if (rule.every > 1 && !rule.from) return 'Pick the date it starts from.';
  }
  if (rule.kind === 'weekly' && rule.from !== undefined && !parseDate(rule.from)) return 'Pick the date it starts from.';
  if (rule.kind === 'monthly' && (!Number.isInteger(rule.day) || rule.day < -1 || rule.day > 31 || rule.day === 0)) return 'Pick a day from 1 to 31.';
  if (rule.kind === 'monthlyNth') {
    if (![1, 2, 3, 4, -1].includes(rule.nth)) return 'Pick the first to fourth, or the last.';
    if (rule.weekday !== 'workday' && (!Number.isInteger(rule.weekday) || rule.weekday < 0 || rule.weekday > 6)) return 'Pick a day of the week.';
  }
  if (rule.repeatDuring) {
    if (rule.kind === 'once') return 'A one-time schedule runs once.';
    const { everyMinutes, until } = rule.repeatDuring;
    if (!Number.isInteger(everyMinutes) || everyMinutes < 15 || everyMinutes > 360) return 'Pick every 15 minutes to 6 hours.';
    const end = parseTime(until);
    const start = parseTime(rule.time)!;
    if (!end || end.hours * 60 + end.minutes <= start.hours * 60 + start.minutes) return 'Pick an until time after the first run.';
  }
  if (rule.ends) {
    if (rule.kind === 'once') return 'A one-time schedule has no end.';
    if (rule.ends.kind === 'date' && !parseDate(rule.ends.date)) return 'Pick the date it ends.';
    if (rule.ends.kind === 'after' && (!Number.isInteger(rule.ends.runs) || rule.ends.runs < 1 || rule.ends.runs > 999)) return 'Pick 1 to 999 runs.';
  }
  return null;
}

/** The day of the month the `nth` (1 to 4, or -1 for the last) such weekday or working day falls on. */
function nthDay(year: number, month: number, nth: number, weekday: number | 'workday'): number | null {
  const days: number[] = [];
  for (let d = 1; d <= daysInMonth(year, month); d++) {
    const wd = new Date(year, month, d).getDay();
    if (weekday === 'workday' ? wd >= 1 && wd <= 5 : wd === weekday) days.push(d);
  }
  return (nth === -1 ? days[days.length - 1] : days[nth - 1]) ?? null;
}

/** Whole weeks from the week (Monday first) of `from` to the week of the date: 0 in `from`'s own week. */
function weeksFrom(from: { year: number; month: number; date: number }, year: number, month: number, date: number): number {
  const monday = (y: number, m: number, d: number) => Date.UTC(y, m, d - ((new Date(y, m, d).getDay() + 6) % 7));
  return Math.round((monday(year, month, date) - monday(from.year, from.month, from.date)) / (7 * DAY_MS));
}

const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

/** Whether the rule runs on this local date. */
function runsOn(rule: ScheduleRule, year: number, month: number, date: number): boolean {
  const weekday = new Date(year, month, date).getDay();
  switch (rule.kind) {
    case 'once':
      return rule.date === `${year}-${String(month + 1).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
    case 'daily':
      return true;
    case 'weekdays':
      return weekday >= 1 && weekday <= 5;
    case 'weekly': {
      if (!rule.days.includes(weekday)) return false;
      const from = rule.from ? parseDate(rule.from) : null;
      if (!from) return true;
      if (Date.UTC(year, month, date) < Date.UTC(from.year, from.month, from.date)) return false;
      return weeksFrom(from, year, month, date) % (rule.every ?? 1) === 0;
    }
    case 'monthly':
      // Day 31 in a 30-day month (or 29 in a short February) runs on the month's last day; -1 is always the last day.
      return date === (rule.day === -1 ? daysInMonth(year, month) : Math.min(rule.day, daysInMonth(year, month)));
    case 'monthlyNth':
      return date === nthDay(year, month, rule.nth, rule.weekday);
  }
}

/** The last moment a rule with an end date may run at: the end of that local day. Null without one. */
function endMoment(rule: ScheduleRule): number | null {
  if (rule.ends?.kind !== 'date') return null;
  const day = parseDate(rule.ends.date);
  return day ? new Date(day.year, day.month, day.date, 23, 59, 59, 999).getTime() : null;
}

/**
 * The moment a local wall-clock time happens on a date. On the day DST springs forward, a time in the gap (02:30) doesn't
 * exist: it runs at the first valid time after it, the moment the clocks jump (03:00). On the day it falls back, a time
 * that happens twice runs at the first one (JavaScript picks the earlier of the two).
 */
export function localMoment(year: number, month: number, date: number, hours: number, minutes: number): number {
  const at = new Date(year, month, date, hours, minutes);
  if (at.getDate() === date && at.getHours() === hours && at.getMinutes() === minutes) return at.getTime();
  // In the gap: JavaScript moved it forward by the gap's length. Walk back to the first minute that is past the asked
  // time on the clock, which is the moment the clocks jumped. Gaps are an hour or less, so this stays short.
  const wanted = hours * 60 + minutes;
  let t = at.getTime();
  for (let i = 0; i < 180; i++) {
    const before = new Date(t - 60_000);
    if (before.getDate() !== date || before.getHours() * 60 + before.getMinutes() < wanted) break;
    t -= 60_000;
  }
  return t;
}

/**
 * The next `count` runs strictly after `from` (a timestamp), in order. Empty for a rule that can't be saved. Each run is
 * the rule's local time on a day it runs, so a run that DST or a time zone moves stays at the same time on the clock.
 */
export function nextRuns(rule: ScheduleRule, from: number | Date, count: number, skipped: readonly string[] = []): Date[] {
  if (rule.ends?.kind === 'after' && skipped.length > 0) return ruleProblem(rule) ? [] : capLeft(nextRuns(withoutCount(rule), from, count), rule, skipped);
  const time = parseTime(rule.time);
  if (!time || ruleProblem(rule) || count <= 0) return [];
  const start = new Date(typeof from === 'number' ? from : from.getTime());
  const after = start.getTime();
  if (rule.kind === 'once') {
    // One date, however far away: no walk through the days.
    const day = parseDate(rule.date)!;
    const at = localMoment(day.year, day.month, day.date, time.hours, time.minutes);
    return at > after ? [new Date(at)] : [];
  }
  const left = runsLeft(rule);
  if (left !== null) count = Math.min(count, left);
  if (count <= 0) return [];
  const out: Date[] = [];
  const end = endMoment(rule);
  // Days are walked by the calendar (not by adding 24 hours), so a 23- or 25-hour day doesn't skip or repeat one.
  // Two years is enough to find a run of any rule that can be saved; a start date further away moves the walk there.
  const begin = rule.kind === 'weekly' && rule.from ? parseDate(rule.from) : null;
  const first = begin && new Date(begin.year, begin.month, begin.date).getTime() > start.getTime() ? new Date(begin.year, begin.month, begin.date) : start;
  for (let offset = 0; offset < 800 && out.length < count; offset++) {
    const day = new Date(first.getFullYear(), first.getMonth(), first.getDate() + offset);
    const [y, m, d] = [day.getFullYear(), day.getMonth(), day.getDate()];
    if (!runsOn(rule, y, m, d)) continue;
    for (const minutes of dayTimes(rule, time)) {
      const at = localMoment(y, m, d, Math.floor(minutes / 60), minutes % 60);
      if (end !== null && at > end) return out;
      // Two times in a DST gap land on the same moment, the jump: it runs once.
      if (at > after && at > (out[out.length - 1]?.getTime() ?? -Infinity)) out.push(new Date(at));
      if (out.length >= count) return out;
    }
  }
  return out;
}

/** A day's run times in minutes after midnight: the rule's time, then every `everyMinutes` up to and with `until`. */
function dayTimes(rule: ScheduleRule, time: { hours: number; minutes: number }): number[] {
  const first = time.hours * 60 + time.minutes;
  const during = rule.repeatDuring;
  const until = during ? parseTime(during.until) : null;
  if (!during || !until) return [first];
  const out: number[] = [];
  for (let m = first; m <= until.hours * 60 + until.minutes; m += during.everyMinutes) out.push(m);
  return out;
}

/**
 * The runs in `(after, until]`, oldest first: the ones that were due between two moments. Capped at `limit`: enough
 * for a 15-minute repeat over half a year.
 */
export function runsBetween(rule: ScheduleRule, after: number, until: number, limit = 20_000, skipped: readonly string[] = []): Date[] {
  if (rule.ends?.kind === 'after' && skipped.length > 0) return ruleProblem(rule) ? [] : capLeft(runsBetween(withoutCount(rule), after, until, limit), rule, skipped);
  // An `after` end has only its runs left to give, from wherever it is asked.
  limit = Math.min(limit, runsLeft(rule) ?? Infinity);
  const out: Date[] = [];
  let from = after;
  // In batches that double, so a short window walks a few days and a long one with many runs a day stays quick.
  for (let batch = 16; out.length < limit; batch = Math.min(batch * 2, 4_096)) {
    const runs = nextRuns(rule, from, Math.min(batch, limit - out.length));
    if (!runs.length) break;
    for (const run of runs) {
      if (run.getTime() > until) return out;
      out.push(run);
    }
    from = runs[runs.length - 1]!.getTime();
  }
  return out;
}

/** A rule without its end after a number of runs: every run it would have. */
function withoutCount(rule: ScheduleRule): ScheduleRule {
  const { ends: _, ...open } = rule;
  return open as ScheduleRule;
}

/**
 * Runs up to the rule's runs left, where a run you skipped (Skip this run, `skipped` as ISO times) doesn't use one: it
 * won't start, so the run after it still comes.
 */
function capLeft(runs: Date[], rule: ScheduleRule, skipped: readonly string[]): Date[] {
  const skip = new Set(skipped);
  const left = runsLeft(rule) ?? Infinity;
  const out: Date[] = [];
  let counted = 0;
  for (const run of runs) {
    if (counted >= left) break;
    out.push(run);
    if (!skip.has(run.toISOString())) counted++;
  }
  return out;
}

/** 1st, 2nd, 3rd, 4th, … 11th, 12th, 13th, … 21st, 22nd, 23rd, … 31st. */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}

/** "Mondays", "Mondays and Thursdays", "Mondays, Wednesdays and Fridays", in the week's order (Monday first). */
function dayList(days: readonly number[]): string {
  const names = WEEK_ORDER.filter((d) => days.includes(d)).map((d) => DAY_PLURAL[d]);
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const NTH_WORDS: Record<number, string> = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', [-1]: 'last' };

/** How a rule ends, in words after the rule: ", until Wed 30 Jun", ", 6 times"; empty when it doesn't. */
function endsWords(ends: ScheduleEnds | undefined): string {
  if (!ends) return '';
  if (ends.kind === 'after') return ends.runs === 1 ? ', once' : `, ${ends.runs} times`;
  const day = parseDate(ends.date);
  return day ? `, until ${formatDay(new Date(day.year, day.month, day.date))}` : '';
}

/**
 * The rule in words: "Every day at 08:00", "Weekdays at 08:00", "Mondays and Thursdays at 09:30", "Every 2 weeks on
 * Thursdays at 15:00", "On the 1st at 10:00", "On the last day at 16:00", "On the last Friday at 10:00", "On the first
 * working day at 09:00", with its end (", 6 times").
 */
export function describe(rule: ScheduleRule): string {
  return describeRepeat(rule) + duringWords(rule.repeatDuring) + endsWords(rule.ends);
}

/** More runs during the day, in words after the rule: ", every 2 hours until 17:00"; empty when there are none. */
function duringWords(during: ScheduleDuring | undefined): string {
  if (!during) return '';
  const m = during.everyMinutes;
  const every = m === 60 ? 'every hour' : m % 60 === 0 ? `every ${m / 60} hours` : `every ${m} minutes`;
  return `, ${every} until ${during.until}`;
}

function describeRepeat(rule: ScheduleRule): string {
  const at = `at ${rule.time}`;
  switch (rule.kind) {
    case 'once': {
      const day = parseDate(rule.date);
      return day ? `Once on ${formatDay(new Date(day.year, day.month, day.date))} ${at}` : `Once ${at}`;
    }
    case 'daily':
      return `Every day ${at}`;
    case 'weekdays':
      return `Weekdays ${at}`;
    case 'weekly': {
      const days = new Set(rule.days);
      if ((rule.every ?? 1) > 1) return `Every ${rule.every} weeks on ${dayList([...days])} ${at}`;
      if (days.size === 7) return `Every day ${at}`;
      if (days.size === 5 && [1, 2, 3, 4, 5].every((d) => days.has(d))) return `Weekdays ${at}`;
      return `${dayList([...days])} ${at}`;
    }
    case 'monthly':
      return rule.day === -1 ? `On the last day ${at}` : `On the ${ordinal(rule.day)} ${at}`;
    case 'monthlyNth':
      return `On the ${NTH_WORDS[rule.nth] ?? ordinal(rule.nth)} ${rule.weekday === 'workday' ? 'working day' : DAY_NAMES[rule.weekday]} ${at}`;
  }
}

/**
 * A saved rule's `after` count as the stored one had it: `done` is Seshboard's, never the caller's. It carries over any
 * change to the rule (the time, the number of runs); a new `after` end starts at 0.
 */
export function carryDone(rule: ScheduleRule, before: ScheduleRule | null | undefined): ScheduleRule {
  if (rule.ends?.kind !== 'after') return rule;
  const { done: _, ...ends } = rule.ends;
  const done = before?.ends?.kind === 'after' ? (before.ends.done ?? 0) : 0;
  return { ...rule, ends: done > 0 ? { ...ends, done } : ends };
}

/** How many runs an `after` end has left; null for a rule without one. */
export function runsLeft(rule: ScheduleRule): number | null {
  return rule.ends?.kind === 'after' ? Math.max(0, rule.ends.runs - (rule.ends.done ?? 0)) : null;
}

/** A repeating schedule that won't run again: its end date passed, or its runs all happened. */
export function ended(rule: ScheduleRule, now: number): boolean {
  return rule.kind !== 'once' && !!rule.ends && nextRuns(rule, now, 1).length === 0;
}

/**
 * The latest run in `(after, until]`, for the scheduler, which runs only that one (once for all it missed). An `after`
 * end with runs left gives it however many came due, since one run uses one; null when none came due.
 */
export function latestRunBetween(rule: ScheduleRule, after: number, until: number): Date | null {
  return runsBetween(rule.ends?.kind === 'after' && (runsLeft(rule) ?? 0) > 0 ? withoutCount(rule) : rule, after, until, Infinity).at(-1) ?? null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;
/** Whole local days from `now`'s date to `date`'s: 0 today, 1 tomorrow, -1 yesterday. */
function dayDiff(date: Date, now: Date): number {
  const a = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((a - b) / DAY_MS);
}

/** "Mon 19 Oct": a run's day, as in a run's title ("Review open pull requests · Mon 19 Oct") and Last. */
export function formatDay(date: Date | number): string {
  const d = new Date(date);
  return `${DAY_SHORT[d.getDay()]} ${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
}

/** "Mon 19 Oct 08:00": a run's day and time, as on the dialog's next-runs chips. */
export function formatRun(date: Date | number): string {
  const d = new Date(date);
  return `${formatDay(d)} ${clock(d)}`;
}

/**
 * When the next run is, from `now`: "Today 08:00", "Tomorrow 08:00", "Thu 08:00" within the week, or "Mon 26 Oct 09:30"
 * when it is further away.
 */
export function formatNext(date: Date | number, now: Date | number): string {
  const d = new Date(date);
  const diff = dayDiff(d, new Date(now));
  if (diff === 0) return `Today ${clock(d)}`;
  if (diff === 1) return `Tomorrow ${clock(d)}`;
  if (diff > 1 && diff < 7) return `${DAY_SHORT[d.getDay()]} ${clock(d)}`;
  return formatRun(d);
}

/** A past run's time: "Mon 08:45" within the last week, else "Mon 19 Oct 08:45" (Skipped and Missed on a row). */
export function formatPast(date: Date | number, now: Date | number): string {
  const d = new Date(date);
  const diff = dayDiff(d, new Date(now));
  return diff <= 0 && diff > -7 ? `${DAY_SHORT[d.getDay()]} ${clock(d)}` : formatRun(d);
}

/** For screen readers: "tomorrow at 08:00", "Thursday at 08:00", "Monday 26 October at 09:30". */
export function speakNext(date: Date | number, now: Date | number): string {
  const d = new Date(date);
  const diff = dayDiff(d, new Date(now));
  if (diff === 0) return `today at ${clock(d)}`;
  if (diff === 1) return `tomorrow at ${clock(d)}`;
  if (diff > 1 && diff < 7) return `${DAY_NAMES[d.getDay()]} at ${clock(d)}`;
  return `${speakDay(d)} at ${clock(d)}`;
}

/** For screen readers: "Monday 19 October". */
export function speakDay(date: Date | number): string {
  const d = new Date(date);
  return `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]}`;
}

/** A run's session title: "Review open pull requests · Mon 19 Oct". */
export const runTitle = (name: string, at: Date | number) => `${name} · ${formatDay(at)}`;

/** A schedule's name from a prompt: its first line that has text, cut at a word near 80 characters. */
export function nameFromPrompt(prompt: string, max = 80): string {
  const line = prompt.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Where a schedule runs: one computer (its device sync id, and its name as it was then), or every one. */
export type ScheduleRunsOn = { kind: 'every' } | { kind: 'device'; id: string; name: string };

/** The synced computers as schedules see them; the fields are described on `ScheduleComputersSchema`. */
export interface ScheduleComputers {
  self: { id: string; name: string };
  synced: boolean;
  pulledAt: number | null;
  others: { id: string; name: string; lastSyncedAt: number; old: boolean }[];
  folders: string[];
  elsewhere: string[];
  moving: string[];
  ask: { ids: string[]; twice: number } | null;
}

/** The same place, whatever a computer was called at the time. */
export const sameRunsOn = (a: ScheduleRunsOn | null, b: ScheduleRunsOn | null) => a === b || (!!a && !!b && a.kind === b.kind && (a.kind === 'every' || (b.kind === 'device' && a.id === b.id)));

/** A computer's name now (it may have been renamed since the schedule was saved), else the one kept with the schedule. */
export function runsOnName(runsOn: ScheduleRunsOn, computers: ScheduleComputers | null): string {
  if (runsOn.kind === 'every') return 'Every computer';
  if (computers?.self.id === runsOn.id) return computers.self.name;
  return computers?.others.find((o) => o.id === runsOn.id)?.name ?? runsOn.name;
}

/** Runs on, as its picker and the approval card offer it. */
export interface RunsOnOption {
  /** A computer's id, `every`, or `keep`: leave an undecided one as it is. */
  value: string;
  label: string;
  runsOn: ScheduleRunsOn | null;
}

export const runsOnValue = (runsOn: ScheduleRunsOn | null): string => (runsOn === null ? 'keep' : runsOn.kind === 'every' ? 'every' : runsOn.id);

const RECENT_COMPUTER_MS = 7 * 86_400_000;
/** The other computers that synced in the last week: those a schedule without a computer runs on too. */
export const recentOthers = (computers: ScheduleComputers) => computers.others.filter((o) => (computers.pulledAt ?? 0) - o.lastSyncedAt < RECENT_COMPUTER_MS);

/**
 * Where a schedule in `cwd` can run: this computer, the others in the sync, or every one. `current` is where it runs now
 * (null: not decided yet), undefined for a new one. Empty while there is nothing to pick: no other computer syncs it.
 */
export function runsOnOptions(computers: ScheduleComputers, cwd: string, current?: ScheduleRunsOn | null): RunsOnOption[] {
  const { self, others } = computers;
  const syncs = computers.synced && others.length > 0 && computers.folders.some((f) => isSameOrInside(cwd, f));
  const here = !current || (current.kind === 'device' && current.id === self.id);
  if (!syncs && here) return [];
  const device = (c: { id: string; name: string }, label = c.name): RunsOnOption => ({ value: c.id, label, runsOn: { kind: 'device', id: c.id, name: c.name.slice(0, 60) } });
  const out: RunsOnOption[] = [];
  if (current === null) out.push({ value: 'keep', label: 'Every computer, until you pick one', runsOn: null });
  out.push(device(self, `${self.name} (this computer)`));
  if (syncs) out.push(...others.map((o) => device(o, o.old ? `${o.name} (needs the new Seshboard)` : o.name)));
  // One that left the sync still shows as where it runs.
  if (current?.kind === 'device' && !out.some((o) => o.value === current.id)) out.push(device(current));
  out.push({ value: 'every', label: 'Every computer', runsOn: { kind: 'every' } });
  return out;
}

/** How far behind a computer's last sync may be before it counts as gone; an idle one writes it every 15 minutes. */
const GONE_AFTER_MS = 2 * 3_600_000;
const IDLE_WRITE_MS = 20 * 60_000;

/**
 * A schedule on another computer that hasn't synced for a while and has had runs to do since: its name, when it was last
 * seen (null: it isn't in the sync any more) and how many runs came due. Counted up to this computer's own last look at
 * the sync, so being offline here never makes the other one look gone. Null while there is nothing to say.
 */
export function ownerGone(schedule: Pick<Schedule, 'id' | 'rule' | 'paused' | 'runsOn' | 'updatedAt'>, computers: ScheduleComputers | null): { name: string; lastSeen: number | null; missed: number } | null {
  const on = schedule.runsOn;
  if (!computers?.synced || computers.pulledAt === null || schedule.paused || on?.kind !== 'device' || on.id === computers.self.id) return null;
  const owner = computers.others.find((o) => o.id === on.id);
  if (owner && computers.pulledAt - owner.lastSyncedAt < GONE_AFTER_MS) return null;
  const missed = runsBetween(schedule.rule, owner ? owner.lastSyncedAt + IDLE_WRITE_MS : schedule.updatedAt, computers.pulledAt, 1_000).length;
  return missed > 0 || !owner ? { name: owner?.name ?? on.name, lastSeen: owner?.lastSyncedAt ?? null, missed } : null;
}

/** The reason a run you skipped (Skip this run) is recorded with. */
export const SKIPPED_BY_YOU = 'Skipped by you';

/** A one-time schedule (Once) whose run has passed: it won't run again. A repeating one that ended is `ended`. */
export function oneTimeDone(rule: ScheduleRule, now: number): boolean {
  return rule.kind === 'once' && nextRuns(rule, now, 1).length === 0;
}

/** A run still to come in Upcoming's timeline. `skipped`: you skipped it (Skip this run). */
export interface UpcomingRun {
  scheduleId: string;
  /** When it runs. */
  at: number;
  /** The schedule's folder, the project it runs in. */
  cwd: string;
  skipped: boolean;
}

/** A run that happened, in Upcoming's History: when, where, and how it went. */
export interface PastRun {
  scheduleId: string;
  at: number;
  cwd: string;
  run: ScheduleLastRun;
}

type Listed = Pick<Schedule, 'id' | 'rule' | 'paused' | 'draft' | 'runs' | 'skippedRuns' | 'lastRun'>;

/**
 * The runs still to come from `from` to the end of the `days`th day after it, in time order: Upcoming's timeline.
 * Paused schedules are left out. They come from `nextRuns`, so DST and short months are the timer's.
 */
export function upcomingRuns(schedules: readonly Listed[], from: number, days: number): UpcomingRun[] {
  const now = new Date(from);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days + 1).getTime();
  const out: UpcomingRun[] = [];
  for (const schedule of schedules) {
    if (schedule.paused) continue;
    const skipped = new Set(schedule.skippedRuns);
    // Room for a 15-minute repeat all day, every day of the window.
    for (const at of runsBetween(schedule.rule, from, end - 1, (days + 1) * 96 + 64, schedule.skippedRuns)) {
      out.push({ scheduleId: schedule.id, at: at.getTime(), cwd: schedule.draft.cwd, skipped: skipped.has(at.toISOString()) });
    }
  }
  return out.sort((a, b) => a.at - b.at || a.scheduleId.localeCompare(b.scheduleId));
}

/**
 * The runs that happened from the start of the day `days` days before `from` until `from`, newest first: Upcoming's
 * History. Every schedule counts, paused and one-time ones that are done too. A schedule's runs come from its run
 * history, or its last run when that is empty (recorded before schedules kept their runs).
 */
export function pastRuns(schedules: readonly Listed[], from: number, days: number): PastRun[] {
  const now = new Date(from);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime();
  const out: PastRun[] = [];
  for (const schedule of schedules) {
    const runs = schedule.runs.length > 0 ? schedule.runs : schedule.lastRun ? [schedule.lastRun] : [];
    for (const run of runs) if (run.at >= start && run.at <= from) out.push({ scheduleId: schedule.id, at: run.at, cwd: schedule.draft.cwd, run });
  }
  return out.sort((a, b) => b.at - a.at || a.scheduleId.localeCompare(b.scheduleId));
}
