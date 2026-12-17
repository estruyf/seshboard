import { describe, formatDay, formatNext, formatPast, nextRuns, ownerGone, recentOthers, ruleProblem, runsOnName, speakDay, speakNext, type Schedule, type ScheduleComputers, type ScheduleRepeat, type ScheduleRule } from '@seshboard/protocol/client';

// Scheduled sessions (#173) as the windows show them, without React or the stores: a row's lines, its label for screen
// readers, and the dialog's rule and checks. The rules themselves are the protocol's (`schedules.ts`).

/** A line on a schedule's row, in the tone it is shown in (`caution` for something to look at). */
export interface ScheduleLine {
  text: string;
  tone: 'muted' | 'caution';
  /** The last run's session, to link to. */
  sessionId?: string | null;
  /** A check after it: the run started. */
  check?: boolean;
}

/** How the last run went, or null before the first. "Last: Mon 19 Oct" links to its session. */
export function lastRunLine(schedule: Schedule, now: number): ScheduleLine | null {
  const run = schedule.lastRun;
  if (!run) return null;
  switch (run.result) {
    case 'started':
      return { text: `Last: ${formatDay(run.at)}`, tone: 'muted', sessionId: run.sessionId, check: true };
    case 'queued':
      return { text: `Queued ${formatPast(run.at, now)}${run.reason ? `: ${run.reason}` : ''}`, tone: 'muted' };
    case 'skipped':
      return { text: `Skipped ${formatPast(run.at, now)}${run.reason ? `: ${run.reason}` : ''}`, tone: 'caution', sessionId: run.sessionId };
    case 'missed':
      return { text: `Missed ${formatPast(run.at, now)}`, tone: 'caution' };
    case 'failed':
      return run.reason === 'Folder not found' ? { text: 'Folder not found', tone: 'caution' } : { text: `Didn't start ${formatPast(run.at, now)}${run.reason ? `: ${run.reason}` : ''}`, tone: 'caution' };
  }
}

/** Before the engine said which computers there are: every schedule runs here. */
export const ONLY_HERE: ScheduleComputers = { self: { id: '', name: '' }, synced: false, pulledAt: null, others: [], folders: [], elsewhere: [], moving: [], ask: null };

/** The schedules that run on this computer: what the counts, the timeline and the next run go by. */
export const runningHere = <T extends Pick<Schedule, 'id'>>(schedules: readonly T[], computers: ScheduleComputers): T[] => (computers.elsewhere.length ? schedules.filter((s) => !computers.elsewhere.includes(s.id)) : [...schedules]);

/**
 * Where a schedule runs, for its row: "Runs on involv-elio" for one on another computer, "Runs on every computer", and
 * with a move that isn't in the sync yet, that it waits. Null for one on this computer only.
 */
export function runsOnLine(schedule: Pick<Schedule, 'id' | 'runsOn'>, computers: ScheduleComputers): string | null {
  const { runsOn } = schedule;
  if (!runsOn) return null;
  const on = runsOn.kind === 'every' ? 'Runs on every computer' : `Runs on ${runsOnName(runsOn, computers)}`;
  if (computers.moving.includes(schedule.id)) return `${on} from the next sync`;
  if (runsOn.kind === 'every') return computers.others.length ? on : null;
  return runsOn.id === computers.self.id ? null : on;
}

/** "3 days ago", "2 hours ago": when a computer was last seen. */
export function seenAgo(at: number, now: number): string {
  const hours = Math.max(1, Math.round((now - at) / 3_600_000));
  const [n, unit] = hours < 48 ? [hours, 'hour'] : [Math.round(hours / 24), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

/** A schedule whose computer hasn't synced for a while and missed runs: "Runs on mystic, which was last seen 3 days ago". */
export function goneLine(schedule: Schedule, computers: ScheduleComputers, now: number): string | null {
  const gone = computers.moving.includes(schedule.id) ? null : ownerGone(schedule, computers);
  if (!gone) return null;
  return gone.lastSeen === null ? `Runs on ${gone.name}, which is no longer in the sync` : `Runs on ${gone.name}, which was last seen ${seenAgo(gone.lastSeen, now)}`;
}

/** The question for the schedules without a computer: "These 3 schedules run on 2 computers. Where should they run?" */
export function askText(computers: ScheduleComputers, names: readonly string[]): { title: string; detail: string } | null {
  const { ask } = computers;
  if (!ask) return null;
  const n = ask.ids.length;
  const on = 1 + recentOthers(computers).length;
  // Synced here again, and not run here until you pick (the other computers do).
  const waits = ask.ids.filter((id) => computers.elsewhere.includes(id)).length;
  if (waits) {
    const who = waits < n ? 'Some don’t' : n === 1 ? 'It doesn’t' : 'They don’t';
    return { title: n === 1 ? `Where should “${names[0] ?? 'this schedule'}” run?` : `Where should these ${n} schedules run?`, detail: `${n === 1 ? '' : `${names.join(', ')}. `}${who} run on this computer until you pick one.` };
  }
  const twice = ask.twice > 0 ? ` ${n === 1 ? 'It' : 'They'} ran more than once at the same time ${ask.twice === 1 ? 'once' : `${ask.twice} times`}.` : '';
  return { title: n === 1 ? `“${names[0] ?? 'This schedule'}” runs on ${on} computers. Where should it run?` : `These ${n} schedules run on ${on} computers. Where should they run?`, detail: `${n === 1 ? '' : `${names.join(', ')}.`}${twice}`.trim() };
}

/**
 * The computers whose Seshboard runs every synced schedule that isn't paused, while one here is for them to leave alone
 * or to run.
 */
export function oldComputers(schedules: readonly Pick<Schedule, 'runsOn' | 'paused'>[], computers: ScheduleComputers): string[] {
  return schedules.some((s) => s.runsOn !== null) ? recentOthers(computers).flatMap((o) => (o.old ? [o.name] : [])) : [];
}

/** Why a schedule doesn't run here now. */
const elsewhereLine = (schedule: Schedule, computers: ScheduleComputers): string => runsOnLine(schedule, computers) ?? (schedule.runsOn ? 'Runs here from the next sync' : 'Not run here until you pick a computer');

/** The next run, or "Paused" (with Seshboard's reason when it paused it), or which other computer runs it. */
export function nextRunLine(schedule: Schedule, now: number, computers: ScheduleComputers = ONLY_HERE): ScheduleLine | null {
  if (!schedule.paused && computers.elsewhere.includes(schedule.id)) return { text: elsewhereLine(schedule, computers), tone: 'muted' };
  if (schedule.paused) return { text: schedule.pausedReason && schedule.pausedReason !== 'Folder not found' ? `Paused · ${schedule.pausedReason}` : 'Paused', tone: 'caution' };
  const [next] = nextRuns(schedule.rule, now, 1);
  if (!next && schedule.rule.kind === 'once') return { text: 'Done', tone: 'muted' };
  if (!next && schedule.rule.ends) return { text: 'Ended', tone: 'muted' };
  return next ? { text: `Next: ${formatNext(next, now)}`, tone: 'muted' } : null;
}

/** The session a busy last run is in: still working, waiting for you, or done. */
export type LastRunState = 'working' | 'waiting' | null;

/**
 * A row for screen readers: "Review open pull requests, weekdays at 08:00, next tomorrow at 08:00, last run Monday 19
 * October finished".
 */
export function scheduleLabel(schedule: Schedule, now: number, lastState: LastRunState = null, computers: ScheduleComputers = ONLY_HERE): string {
  const rule = describe(schedule.rule);
  const parts = [schedule.name, rule.charAt(0).toLowerCase() + rule.slice(1)];
  const elsewhere = !schedule.paused && computers.elsewhere.includes(schedule.id);
  const [next] = schedule.paused ? [] : nextRuns(schedule.rule, now, 1);
  if (elsewhere) parts.push(elsewhereLine(schedule, computers).replace(/^[RN]/, (c) => c.toLowerCase()));
  else parts.push(schedule.paused ? `paused${schedule.pausedReason ? `, ${schedule.pausedReason.toLowerCase()}` : ''}` : next ? `next ${speakNext(next, now)}` : 'no next run');
  const run = schedule.lastRun;
  if (run) {
    const how =
      run.result === 'started'
        ? lastState === 'working'
          ? 'working'
          : lastState === 'waiting'
            ? 'waiting for you'
            : 'finished'
        : run.result === 'queued'
          ? 'queued'
          : run.result === 'skipped'
            ? `skipped, ${run.reason ?? 'the last run was still working'}`
            : run.result === 'missed'
              ? 'missed'
              : `didn't start, ${(run.reason ?? 'unknown').toLowerCase()}`;
    parts.push(`last run ${speakDay(run.at)} ${how}`);
  }
  return parts.join(', ');
}

/** The dialog's Repeat choices, in the order the control shows them. The nth weekday is a choice under Every month. */
export type RepeatKind = Exclude<ScheduleRepeat['kind'], 'monthlyNth'>;
export const REPEAT_LABELS: Record<RepeatKind, string> = { once: 'Once', daily: 'Every day', weekdays: 'Monday to Friday', weekly: 'Every week', monthly: 'Every month' };

/** The dialog's fields, kept apart so switching Repeat back and forth keeps the days and the day of the month. */
export interface ScheduleForm {
  name: string;
  repeat: RepeatKind;
  /** Every week's days (`getDay()` numbers). */
  days: number[];
  /** Every week: every 1 to 4 weeks, from a local date (`YYYY-MM-DD`). */
  every: number;
  from: string;
  /** The saved rule has a start date: kept (and shown) at every week too, so an edit doesn't move its first run. */
  keepFrom: boolean;
  /** Every month: on a day, on the nth weekday, or on the last day. */
  monthMode: 'day' | 'nth' | 'last';
  /** Every month's day, as typed. */
  monthDay: string;
  nth: number;
  weekday: number | 'workday';
  /** More runs during the day: every `duringEvery` minutes, up to and with `duringUntil`. */
  during: boolean;
  duringEvery: number;
  duringUntil: string;
  /** When it stops: never, after its runs on `endDate`, or after `endRuns` runs. */
  ends: 'never' | 'date' | 'after';
  endDate: string;
  endRuns: number;
  /** Once's date, as `YYYY-MM-DD`. */
  date: string;
  time: string;
  missed: 'run' | 'skip';
}

const pad = (n: number) => String(n).padStart(2, '0');
const dateOf = (at: Date) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
const clockOf = (at: Date) => `${pad(at.getHours())}:${pad(at.getMinutes())}`;

/** Once's date and time, an hour from `now` (rounded up to the minute). */
export function inOneHour(now: number): Pick<ScheduleForm, 'date' | 'time'> {
  const at = new Date(Math.ceil((now + 3_600_000) / 60_000) * 60_000);
  return { date: dateOf(at), time: clockOf(at) };
}

/** A new schedule's fields: today's day of the week and of the month, at 08:00; Once is an hour from now. */
export function newForm(name: string, now: number): ScheduleForm {
  const today = new Date(now);
  const inAMonth = new Date(today.getFullYear(), today.getMonth() + 1, today.getDate());
  return { name, repeat: 'weekdays', days: [today.getDay()], every: 1, from: dateOf(today), keepFrom: false, monthMode: 'day', monthDay: String(today.getDate()), nth: 1, weekday: 'workday', date: inOneHour(now).date, time: '08:00', during: false, duringEvery: 120, duringUntil: '17:00', ends: 'never', endDate: dateOf(inAMonth), endRuns: 10, missed: 'run' };
}

/** A schedule's fields, to change it. */
export function formOf(schedule: Schedule, now: number): ScheduleForm {
  const base = newForm(schedule.name, now);
  const { rule } = schedule;
  return {
    ...base,
    repeat: rule.kind === 'monthlyNth' ? 'monthly' : rule.kind,
    days: rule.kind === 'weekly' ? [...rule.days] : base.days,
    every: rule.kind === 'weekly' ? (rule.every ?? 1) : base.every,
    from: rule.kind === 'weekly' && rule.from ? rule.from : base.from,
    keepFrom: rule.kind === 'weekly' && !!rule.from,
    monthMode: rule.kind === 'monthlyNth' ? 'nth' : rule.kind === 'monthly' && rule.day === -1 ? 'last' : 'day',
    monthDay: rule.kind === 'monthly' && rule.day !== -1 ? String(rule.day) : base.monthDay,
    nth: rule.kind === 'monthlyNth' ? rule.nth : base.nth,
    weekday: rule.kind === 'monthlyNth' ? rule.weekday : base.weekday,
    date: rule.kind === 'once' ? rule.date : base.date,
    time: rule.time,
    during: !!rule.repeatDuring,
    duringEvery: rule.repeatDuring?.everyMinutes ?? base.duringEvery,
    duringUntil: rule.repeatDuring?.until ?? base.duringUntil,
    ends: rule.ends?.kind ?? 'never',
    endDate: rule.ends?.kind === 'date' ? rule.ends.date : base.endDate,
    endRuns: rule.ends?.kind === 'after' ? rule.ends.runs : base.endRuns,
    missed: schedule.missed,
  };
}

/** An until time after the first run: as it is when it already is, else two hours on, at 23:59 at the latest. */
export function untilAfter(time: string, until: string): string {
  const minutes = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  if (minutes(until) > minutes(time)) return until;
  const at = Math.min(minutes(time) + 120, 23 * 60 + 59);
  return `${pad(Math.floor(at / 60))}:${pad(at % 60)}`;
}

/** The rule the fields make. An `after` end's count (`done`) is the engine's: it keeps the saved one. */
export function ruleOf(form: ScheduleForm): ScheduleRule {
  if (form.repeat === 'once') return { kind: 'once', date: form.date, time: form.time };
  const during = form.during ? { repeatDuring: { everyMinutes: form.duringEvery, until: form.duringUntil } } : {};
  const ends = form.ends === 'date' ? { ends: { kind: 'date' as const, date: form.endDate } } : form.ends === 'after' ? { ends: { kind: 'after' as const, runs: form.endRuns } } : {};
  switch (form.repeat) {
    case 'daily':
      return { kind: 'daily', time: form.time, ...during, ...ends };
    case 'weekdays':
      return { kind: 'weekdays', time: form.time, ...during, ...ends };
    case 'weekly':
      // Every week from today needs no start date: it is left out, as before, unless the saved rule had one.
      return { kind: 'weekly', days: [...form.days].sort((a, b) => a - b), ...(form.every > 1 ? { every: form.every } : {}), ...(form.every > 1 || form.keepFrom ? { from: form.from } : {}), time: form.time, ...during, ...ends };
    case 'monthly':
      if (form.monthMode === 'nth') return { kind: 'monthlyNth', nth: form.nth, weekday: form.weekday, time: form.time, ...during, ...ends };
      if (form.monthMode === 'last') return { kind: 'monthly', day: -1, time: form.time, ...during, ...ends };
      return { kind: 'monthly', day: /^\d{1,2}$/.test(form.monthDay.trim()) ? Number(form.monthDay.trim()) : NaN, time: form.time, ...during, ...ends };
  }
}

/**
 * Why the dialog can't save yet, in words; null when it can. `saved` is the rule being changed: an end date it already
 * had may have passed (the schedule ended), and it still saves, to change its prompt or name.
 */
export function formProblem(form: ScheduleForm, now: number, saved?: ScheduleRule | null): string | null {
  if (!form.name.trim()) return 'Give it a name.';
  if (form.name.trim().length > 200) return 'Use a shorter name.';
  const rule = ruleOf(form);
  const problem = ruleProblem(rule);
  if (problem) return problem;
  // A run in the past would never happen.
  if (rule.kind === 'once' && nextRuns(rule, now, 1).length === 0) return 'Pick a time that is still to come.';
  const keptDate = rule.ends?.kind === 'date' && saved?.ends?.kind === 'date' && saved.ends.date === rule.ends.date;
  if (rule.ends?.kind === 'date' && !keptDate && nextRuns(rule, now, 1).length === 0) return 'It ends before its next run.';
  return null;
}

/**
 * The note beside an end after a number of runs, from the rule with the runs it had (`carryDone`): "4 left", or that it
 * ends at once when the number is at or below them. Null before any run.
 */
export function runsNote(rule: ScheduleRule): string | null {
  const done = rule.ends?.kind === 'after' ? (rule.ends.done ?? 0) : 0;
  if (rule.ends?.kind !== 'after' || done === 0) return null;
  const left = rule.ends.runs - done;
  return left > 0 ? `${left} left` : `It has already run ${done === 1 ? 'once' : `${done} times`}, so it ends now.`;
}

/** Turns a day of the week on or off. */
export const toggleDay = (days: readonly number[], day: number) => (days.includes(day) ? days.filter((d) => d !== day) : [...days, day]);
