import { lookStep, type LookSchedule, type LookStep } from './companionLook.ts';
import type { OrchestratorToolSpec } from './orchestrator.ts';
import { nextRuns, parseTime, type ScheduleRule } from './schedules.ts';

/*
 * How a companion works for you (#424, boards 11, 12, 23): On demand (when you message it), Check in (a daily
 * brief and cards for events; it asks, never starts anything) or Proactive (like Check in, and acts on what it finds,
 * within its rules). Its duties run in every mode, each behind its own switch. It replaces the background look: the brief runs on the look's scheduler, behind `lookHold`, quiet
 * hours and two daily limits. Times are local, never UTC. Pure, shared by the engine and the windows.
 */

export const WORK_MODES = ['on-demand', 'check-in', 'proactive'] as const;
export type WorkMode = (typeof WORK_MODES)[number];
export const isWorkMode = (value: unknown): value is WorkMode => (WORK_MODES as readonly unknown[]).includes(value);

/** Each choice's title and its one line. */
export const WORK_MODE_TEXT: Record<WorkMode, { label: string; line: string }> = {
  'on-demand': { label: 'On demand', line: 'Works when you message it, and does the duties you give it.' },
  'check-in': { label: 'Check in', line: 'Brings you a daily brief and tells you about events. Asks, never starts anything.' },
  proactive: { label: 'Proactive', line: 'Like Check in, and acts on what it finds, within its rules.' },
};

/** The events a companion wakes on (Wakes on), detected from what Seshboard already knows. */
export const WAKE_EVENTS = ['follow-up', 'ci-twice', 'new-prs', 'beta-commits', 'automation-failed', 'question-unanswered'] as const;
export type WakeEvent = (typeof WAKE_EVENTS)[number];
export const isWakeEvent = (value: unknown): value is WakeEvent => (WAKE_EVENTS as readonly unknown[]).includes(value);

/** An event's setting: on or off, its threshold (hours or a count, where it has one), Tell me or Do it, and the computer a beta goes to. */
export interface WakeSetting {
  on: boolean;
  threshold?: number;
  act: 'tell' | 'do';
  /** Commits since the last beta: the paired computer to release on, by its id (one saved before that has its name); null for this one. */
  computer?: string | null;
  /** When it was last turned on (set by the engine): what happened before then never fires. */
  since?: number;
}

/** Quiet hours: nothing wakes it from `from` to `to` (local `HH:MM`, across midnight when `to` is earlier), and on weekends too with `weekends`. */
export interface QuietHours {
  from: string;
  to: string;
  weekends: boolean;
}

export interface WorkLimits {
  /** Null: no quiet hours. */
  quiet: QuietHours | null;
  /** The most wake-ups (events and duties on their own schedule) a day. Null: no limit. */
  wakes: number | null;
  /** The most tokens a day, for the brief, wake-ups and duties together. Null: no limit. */
  tokens: number | null;
}

/** A brief's days and time, as the day buttons make them: every day, weekdays or some days (a schedule's rule). */
export type BriefRule = { kind: 'daily'; time: string } | { kind: 'weekdays'; time: string } | { kind: 'weekly'; days: number[]; time: string };

/** How a companion works for you. The brief's rule stays while it works On demand, for when you switch back. */
export interface CompanionWork {
  mode: WorkMode;
  brief: BriefRule;
  events: Record<WakeEvent, WakeSetting>;
  limits: WorkLimits;
}

/** The brief by default: weekdays at 08:30. */
export const DEFAULT_BRIEF: BriefRule = { kind: 'weekdays', time: '08:30' };

/** Each event's words around its threshold, its unit, and what Do it does, in short ("push to dev"). */
export const WAKE_EVENT_TEXT: Record<WakeEvent, { before: string; after?: string; unit: 'hours' | 'count' | null; doing: string | null; needs: Array<'message_session' | 'start_session' | 'run_action' | 'check_trigger_now' | 'run_schedule_now'> }> = {
  'follow-up': { before: 'A job in To follow up longer than', after: 'h', unit: 'hours', doing: 'push to dev', needs: ['message_session'] },
  'ci-twice': { before: 'The same CI step fails twice', unit: null, doing: 'start a fix session', needs: ['start_session'] },
  'new-prs': { before: 'New pull requests from others', unit: null, doing: 'start a review session', needs: ['start_session'] },
  'beta-commits': { before: 'Commits since the last beta reach', unit: 'count', doing: 'release a beta', needs: ['start_session'] },
  'automation-failed': { before: 'A trigger or schedule failed', unit: null, doing: 'run it again', needs: ['check_trigger_now', 'run_schedule_now'] },
  'question-unanswered': { before: 'A question unanswered for', after: 'h', unit: 'hours', doing: null, needs: [] },
};

/** The defaults: the events that need you most on, as Tell me. */
export const DEFAULT_EVENTS: Record<WakeEvent, WakeSetting> = {
  'follow-up': { on: true, threshold: 2, act: 'tell' },
  'ci-twice': { on: true, act: 'tell' },
  'new-prs': { on: false, act: 'tell' },
  'beta-commits': { on: false, threshold: 5, act: 'tell', computer: null },
  'automation-failed': { on: true, act: 'tell' },
  'question-unanswered': { on: true, threshold: 4, act: 'tell' },
};

/**
 * A new companion starts with no limits: you watch what it uses today, then set limits if you want. What a limit starts
 * at when you switch it on is `SUGGESTED_LIMITS`.
 */
export const DEFAULT_LIMITS: WorkLimits = { quiet: null, wakes: null, tokens: null };

/** What each limit starts at when you switch it on: quiet hours 20:00 to 07:00, 6 wake-ups and 200k tokens a day. */
export const SUGGESTED_LIMITS: { quiet: QuietHours; wakes: number; tokens: number } = { quiet: { from: '20:00', to: '07:00', weekends: false }, wakes: 6, tokens: 200_000 };

export const defaultWork = (mode: WorkMode = 'on-demand'): CompanionWork => ({ mode, brief: { ...DEFAULT_BRIEF }, events: structuredClone(DEFAULT_EVENTS), limits: structuredClone(DEFAULT_LIMITS) });

/** The most a limit takes: a wake-up an hour, and two million tokens a day. */
export const MAX_WAKES = 24;
export const MAX_TOKENS = 2_000_000;

const clamp = <F extends number | null>(n: unknown, min: number, max: number, fallback: F): number | F => (typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback);

/** A brief's rule, kept to what the day buttons and the time make: every day, weekdays, or some days; null when it isn't one. */
export function readBriefRule(value: unknown): BriefRule | null {
  const v = value as { kind?: unknown; time?: unknown; days?: unknown } | null;
  if (!v || typeof v.time !== 'string' || !parseTime(v.time)) return null;
  if (v.kind === 'daily' || v.kind === 'weekdays') return { kind: v.kind, time: v.time };
  if (v.kind === 'weekly' && Array.isArray(v.days)) {
    const days = [...new Set(v.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
    return days.length ? briefRule(days, v.time) : null;
  }
  return null;
}

/** The days and time of the day buttons, as a rule: every day, weekdays, or the days picked. */
export function briefRule(days: readonly number[], time: string): BriefRule {
  const sorted = [...new Set(days)].sort();
  if (sorted.length === 7) return { kind: 'daily', time };
  if (sorted.join() === '1,2,3,4,5') return { kind: 'weekdays', time };
  return { kind: 'weekly', days: sorted, time };
}

/** The days a brief's rule runs on, by `getDay()`. */
export function briefDays(rule: ScheduleRule): number[] {
  if (rule.kind === 'daily') return [0, 1, 2, 3, 4, 5, 6];
  if (rule.kind === 'weekly') return [...rule.days];
  return [1, 2, 3, 4, 5];
}

/** Reads a stored setting leniently: what it doesn't know falls back to the defaults, one field at a time. Null when it isn't one at all. */
export function readWork(value: unknown): CompanionWork | null {
  const v = value as Partial<Record<keyof CompanionWork, unknown>> | null;
  if (!v || typeof v !== 'object' || !isWorkMode(v.mode)) return null;
  const events = structuredClone(DEFAULT_EVENTS);
  const stored = (v.events ?? {}) as Record<string, Partial<WakeSetting> | undefined>;
  for (const event of WAKE_EVENTS) {
    const e = stored[event];
    if (!e || typeof e !== 'object') continue;
    const unit = WAKE_EVENT_TEXT[event].unit;
    events[event] = {
      on: typeof e.on === 'boolean' ? e.on : events[event].on,
      act: e.act === 'do' && WAKE_EVENT_TEXT[event].doing ? 'do' : 'tell',
      ...(unit ? { threshold: clamp(e.threshold, 1, unit === 'hours' ? 168 : 500, events[event].threshold!) } : {}),
      ...(event === 'beta-commits' ? { computer: typeof e.computer === 'string' && e.computer.trim() ? e.computer.trim() : null } : {}),
      ...(typeof e.since === 'number' && Number.isFinite(e.since) ? { since: e.since } : {}),
    };
  }
  const l = (v.limits ?? {}) as Partial<Record<keyof WorkLimits, unknown>>;
  const q = l.quiet as Partial<QuietHours> | null | undefined;
  const quiet = q === null ? null : q && typeof q.from === 'string' && parseTime(q.from) && typeof q.to === 'string' && parseTime(q.to) ? { from: q.from, to: q.to, weekends: q.weekends === true } : DEFAULT_LIMITS.quiet;
  return {
    mode: v.mode,
    brief: readBriefRule(v.brief) ?? { ...DEFAULT_BRIEF },
    events,
    // A limit that isn't a number is no limit: never a hidden default the user didn't set.
    limits: { quiet, wakes: clamp(l.wakes, 1, MAX_WAKES, null), tokens: clamp(l.tokens, 10_000, MAX_TOKENS, null) },
  };
}

/**
 * The setting an old background look becomes: off works On demand; every few hours checks in, with the brief at its
 * default time and a duty "Look over my projects" every N hours (`lookDuty`); at a time checks in with the brief at that
 * rule's time (kept to what the day buttons make).
 */
export function workFromLook(look: LookSchedule): { work: CompanionWork; duty: { hours: number } | null } {
  if (look.kind === 'off') return { work: defaultWork('on-demand'), duty: null };
  if (look.kind === 'every') return { work: defaultWork('check-in'), duty: { hours: Math.max(1, look.hours) } };
  const rule = readBriefRule(look.rule) ?? (parseTime(look.rule.time) ? briefRule([0, 1, 2, 3, 4, 5, 6], look.rule.time) : { ...DEFAULT_BRIEF });
  return { work: { ...defaultWork('check-in'), brief: rule }, duty: null };
}

/**
 * `next` with each event's `since` set: now for one that just started counting (turned on, or the companion left On
 * demand), as before for the rest. What happened before it counts never fires.
 */
export function withEventSince(before: CompanionWork, next: CompanionWork, now: number): CompanionWork {
  const wasOff = before.mode === 'on-demand';
  const events = { ...next.events };
  for (const event of WAKE_EVENTS) {
    const counting = next.mode !== 'on-demand' && next.events[event].on;
    const was = !wasOff && before.events[event].on;
    events[event] = { ...next.events[event], since: counting && !was ? now : (before.events[event].since ?? next.events[event].since) };
    if (events[event].since === undefined) delete events[event].since;
  }
  return { ...next, events };
}

/** The brief's schedule on the look's scheduler: none while it works On demand. */
export const briefSchedule = (work: Pick<CompanionWork, 'mode' | 'brief'>): LookSchedule => (work.mode === 'on-demand' ? { kind: 'off' } : { kind: 'at', rule: work.brief });

// --- Quiet hours and limits ------------------------------------------------------------------------------------------

const minutesOf = (time: string) => {
  const t = parseTime(time);
  return t ? t.hours * 60 + t.minutes : 0;
};

/** Whether `at` (local time) falls in quiet hours: between from and to (across midnight when to is earlier), or on a weekend with `weekends`. */
export function inQuietHours(quiet: QuietHours | null, at: number): boolean {
  if (!quiet) return false;
  const d = new Date(at);
  if (quiet.weekends && (d.getDay() === 0 || d.getDay() === 6)) return true;
  const now = d.getHours() * 60 + d.getMinutes();
  const from = minutesOf(quiet.from);
  const to = minutesOf(quiet.to);
  if (from === to) return false;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** When quiet hours end after `at`: the first minute that isn't quiet, within a week; `at` itself when it isn't quiet. */
export function quietEnd(quiet: QuietHours | null, at: number): number {
  if (!inQuietHours(quiet, at)) return at;
  const step = 60_000;
  let t = Math.ceil(at / step) * step;
  for (let i = 0; i < 7 * 24 * 60 && inQuietHours(quiet, t); i++) t += step;
  return t;
}

/** One run of the brief, an event or a duty, as kept to count the day's wake-ups and tokens. */
export interface WorkRun {
  at: number;
  kind: 'brief' | 'event' | 'duty' | 'try';
  tokens: number | null;
}

/** The local day's start for `at`. */
export function dayStart(at: number): number {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** What today used: wake-ups (events and duties that ran on their own) and tokens of every run, the tries too. */
export function usageToday(runs: readonly WorkRun[], now: number): { wakes: number; tokens: number } {
  const start = dayStart(now);
  const today = runs.filter((r) => r.at >= start && r.at <= now);
  return { wakes: today.filter((r) => r.kind === 'event' || r.kind === 'duty').length, tokens: today.reduce((sum, r) => sum + (r.tokens ?? 0), 0) };
}

/** Why a run can't go now, in the words Settings and the Activity show. */
export const QUIET_REASON = 'Quiet hours are on.';
export const TOKENS_REASON = 'Its token limit for today is used up.';
export const WAKES_REASON = 'Its wake-ups for today are used up.';

/**
 * Why a brief, event or duty run waits, or null when it may run: first the look's holds (`held`: paused, Do not disturb,
 * a usage limit, no chat yet, a run on now), then quiet hours, then the day's tokens, then (not for the brief) the day's
 * wake-ups. A limit that is off (null) never holds a run.
 */
export function workHold(input: { held: string | null; limits: WorkLimits; used: { wakes: number; tokens: number }; kind: 'brief' | 'event' | 'duty'; now: number }): string | null {
  if (input.held) return input.held;
  if (inQuietHours(input.limits.quiet, input.now)) return QUIET_REASON;
  if (input.limits.tokens !== null && input.used.tokens >= input.limits.tokens) return TOKENS_REASON;
  if (input.kind !== 'brief' && input.limits.wakes !== null && input.used.wakes >= input.limits.wakes) return WAKES_REASON;
  return null;
}

/** A brief that couldn't run: when it was due and why. One that waits for quiet hours to end is no skip of that time. */
export interface BriefSkip {
  at: number;
  reason: string;
}

/** The skip the scheduler counts from: none while the brief only waits (quiet hours), so it still runs once they end. */
const countedSkip = (skip: BriefSkip | null): number | null => (skip && skip.reason !== QUIET_REASON ? skip.at : null);

/**
 * What a minute's check does with the brief, on the look's scheduler (`lookStep`): a brief held by quiet hours waits and
 * runs once they end (late, once); any other hold skips it to its next time, with the reason kept. After the computer
 * slept through several, only the first one due runs: its next time counts from that run.
 */
export function briefStep(work: CompanionWork, state: { last: number | null; since: number; skip: BriefSkip | null; held: string | null; running: boolean }, now: number): LookStep {
  const step = lookStep(briefSchedule(work), { last: state.last, since: state.since, skippedAt: countedSkip(state.skip), held: state.held, running: state.running }, now);
  if (step.kind === 'skip' && step.reason === QUIET_REASON) return { kind: 'wait', due: step.due, reason: step.reason };
  return step;
}

/** The next brief, or null while it works On demand. One due in quiet hours goes at their end. */
export function nextBrief(work: CompanionWork, last: number | null, since: number, skip: BriefSkip | null): number | null {
  if (work.mode === 'on-demand') return null;
  const from = Math.max(last ?? since, countedSkip(skip) ?? -Infinity);
  const next = nextRuns(work.brief, from + 1, 1)[0]?.getTime() ?? null;
  return next === null ? null : quietEnd(work.limits.quiet, next);
}

/** "Proactive · next brief tomorrow 08:30": the end of the header's status line. Null parts are left out. */
export function workStatus(work: CompanionWork, nextAt: number | null, now: number): { mode: string; next: string | null } {
  return { mode: WORK_MODE_TEXT[work.mode].label, next: nextAt === null ? null : `next brief ${whenWords(nextAt, now)}` };
}

/** "today 08:30", "tomorrow 08:30", "Mon 08:30": a time soon, in local words. */
export function whenWords(at: number, now: number): string {
  const days = Math.round((dayStart(at) - dayStart(now)) / 86_400_000);
  const d = new Date(at);
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (days === 0) return `today ${time}`;
  if (days === 1) return `tomorrow ${time}`;
  if (days === -1) return `yesterday ${time}`;
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${time}`;
}

/** "22k tokens", "1.2M tokens", "900 tokens". */
export function tokenWords(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M tokens`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k tokens`;
  return `${tokens} tokens`;
}

/** "Last brief today 08:30 · 3 cards · 22k tokens", "Skipped today: Do not disturb was on." or "No brief yet". */
export function briefStatusLine(input: { last: { at: number; cards: number; tokens: number | null; error: string | null } | null; skip: { at: number; reason: string; waiting: boolean } | null }, now: number): string {
  if (input.skip && (!input.last || input.skip.at > input.last.at)) {
    const reason = input.skip.reason.replace(/ is on\.$/, ' was on.').replace(/ are on\.$/, ' were on.');
    const day = whenWords(input.skip.at, now).replace(/ \d\d:\d\d$/, '');
    return input.skip.waiting ? `Waiting since ${whenWords(input.skip.at, now)}: ${input.skip.reason}` : `Skipped ${day}: ${reason}`;
  }
  if (!input.last) return 'No brief yet';
  const parts = [`Last brief ${whenWords(input.last.at, now)}`];
  if (input.last.error) parts.push(`failed: ${input.last.error}`);
  else parts.push(input.last.cards === 1 ? '1 card' : `${input.last.cards} cards`);
  if (input.last.tokens !== null) parts.push(tokenWords(input.last.tokens));
  return parts.join(' · ');
}

// --- Wakes on: Tell me or Do it --------------------------------------------------------------------------------------

/** What an event does when it happens: under Check in every event is a card (Tell me), whatever it is set to. */
export function effectiveAct(mode: WorkMode, setting: Pick<WakeSetting, 'act'>): 'tell' | 'do' {
  return mode === 'proactive' && setting.act === 'do' ? 'do' : 'tell';
}

/** "→ push to dev", "→ release a beta on mystic": what Do it does, in short, with the name of the computer it does it on (null: this one). Null for an event with no Do it. */
export function doingLine(event: WakeEvent, computer: string | null): string | null {
  const doing = WAKE_EVENT_TEXT[event].doing;
  if (!doing) return null;
  return event === 'beta-commits' ? `→ ${doing} on ${computer ?? 'this computer'}` : `→ ${doing}`;
}

/**
 * The rules Do it needs that aren't on Allow in all of its projects (`resolveRule`): the hint under the event, and what
 * its Allow sets. Empty when Do it can act, or for Tell me.
 */
export function wakeRuleNeeds<R extends { projectRoot: string | null; tool: string; choice: 'ask' | 'allow' | 'block' }>(event: WakeEvent, act: 'tell' | 'do', rules: readonly R[]): string[] {
  if (act !== 'do') return [];
  return WAKE_EVENT_TEXT[event].needs.filter((tool) => {
    const rule = rules.find((r) => r.tool === tool && r.projectRoot === null);
    return rule?.choice !== 'allow';
  });
}

/** One event that happened: its event, a key that fires once, the card's words, and what it is about. */
export interface WakeFire {
  event: WakeEvent;
  /** Fires once per key: the same job, run, pull request, beta or question never fires twice. */
  key: string;
  title: string;
  line: string;
  /** The session it is about (a job, a question's job), or null. */
  sessionId: string | null;
  /** The project it is about, by its folder, or null. */
  projectRoot: string | null;
  /** A link to open (a pull request, a CI run), or null. */
  url: string | null;
}

// --- A run of its own: the `work` role ---------------------------------------------------------------------------------

/**
 * The tools only a run of its own has (the brief, an event, a duty, a try), besides the companion's own that the run
 * allows: report_action for each thing it did on its own (a card with Undo), and the ones later steps add.
 */
export const WORK_ONLY_TOOLS = ['report_action', 'brief_card', 'draft_card', 'duty_result', 'suggest', 'project_state'] as const;
export type WorkOnlyTool = (typeof WORK_ONLY_TOOLS)[number];

export const WORK_INSTRUCTIONS = 'These tools are a companion’s own run in Seshboard (its brief, an event, or a duty): only the tools this run allows work, and everything else is refused. Report each thing you did on your own with report_action.';

const str = (description: string, maxLength?: number) => ({ type: 'string', description, ...(maxLength ? { maxLength } : {}) });

/** The work-only tools as the server lists them; suggest and project_state come from the look's specs. */
export const WORK_TOOL_SPECS: readonly OrchestratorToolSpec[] = [
  {
    name: 'report_action',
    title: 'Report what you did',
    description: 'Tells the user, on a card in your chat, one thing you did on your own in this run: what you did, why, and how to undo it when it can be undone. Call it once for each action, right after it.',
    inputSchema: {
      type: 'object',
      properties: {
        title: str('What you did, in the first person, such as “I pushed “Show queued messages” to dev”', 200),
        why: str('Why, in one sentence, naming what you saw, such as “It sat in To follow up for 2 h.” Add an id that helps, such as a commit.', 400),
        undo: str('How to undo it, as an instruction to yourself, such as “Revert commit 9f3e21a on dev”. Leave out when it cannot be undone.', 300),
        undo_label: str('The Undo button’s words, such as “Undo push”. Leave out with undo.', 40),
        session: str('The id of the session it was about or started, when there is one.'),
      },
      required: ['title', 'why'],
      additionalProperties: false,
    },
    annotations: { title: 'Report what you did' },
  },
];

/** The repositories a run may use: `repos` (its projects' and the ones you named), and whether it may read any other. */
export interface RunRepos {
  repos: readonly string[];
  readAll: boolean;
}

/**
 * How a run uses GitHub's built-in source: the repositories first, then one gh command for each kind of question, always
 * with `--repo`, since a companion's folder is no repository. Its hook refuses the rest.
 */
export function githubHint({ repos, readAll }: RunRepos): string {
  const rules = 'Your folder is not a repository. Filter with --json and --jq; pipes, redirects and other commands are refused.';
  const none = 'None of your projects has a GitHub repository.';
  if (!repos.length && !readAll) return `GitHub: ${none} There is nothing to check there. Do not look in other repositories: say “no GitHub repository in its projects” in your result.`;
  const repo = repos[0] ?? 'owner/name';
  const several = repos.length === 1 ? '' : ', once for each repository';
  return [
    `GitHub: ${repos.length ? `${readAll ? 'your repositories are' : 'use only these repositories'}: ${repos.join(', ')}.` : none} ${readAll ? `You may read other repositories when the task needs them, but change nothing outside ${repos.length ? 'yours' : 'your projects'}.` : 'Every other repository is refused, and so is a search across repositories.'}`,
    `Use gh, one command per call, with --repo${several}:`,
    `- open pull requests: gh pr list --repo ${repo} --state open --json number,title,author,updatedAt,url`,
    `- reviews that wait for the user: gh pr list --repo ${repo} --search "review-requested:@me" --json number,title,url`,
    `- issues without a reply: gh issue list --repo ${repo} --search "comments:0" --json number,title,author,createdAt,url`,
    rules,
  ].join('\n');
}

/** Claude Code may defer the seshboard server's tools: they need loading before the first call. */
export const DEFERRED_HINT = 'Seshboard’s tools (duty_result and the others named here) are on the seshboard server. If they are deferred, load them with ToolSearch first.';

/**
 * The brief's prompt (#424, board 22): read what needs the user today, add a card for each with brief_card, do the
 * duties that run in the brief (each ends with duty_result), and finish with one short opening line. Under Check in it
 * only tells and asks; under Proactive it may act within its rules, reporting each action.
 */
export function briefPrompt(c: { name: string; mode: WorkMode; projects: readonly string[]; never: readonly string[]; recent: readonly string[]; duties: ReadonlyArray<{ id: string; name: string; sentence: string; outcome: string; sources: ReadonlyArray<{ name: string; level: string; notes: string }> }>; sources: ReadonlyArray<{ name: string; notes: string }>; github?: RunRepos }): string {
  return [
    `Brief (from Seshboard, not from the user): ${c.name}, write the user’s brief for today. They are not here yet.`,
    `Projects: ${c.projects.join(', ') || 'none'}.`,
    c.sources.length ? `Your sources, with the user’s notes:\n${c.sources.map((s) => `- ${s.name}${s.notes.trim() ? `: ${s.notes.trim()}` : ''}`).join('\n')}` : '',
    'Read what you need (project_state, find_sessions, read_session, list_triggers, your sources). Then add a card with brief_card for each thing that needs the user today: overdue work, pull requests waiting for them in your projects, what finished overnight. Only what is worth their time; none is fine.',
    c.duties.length ? `Your duties for this brief (do each, then call duty_result with its duty id; nothing new is fine):\n${c.duties.map((d) => `- ${d.id} “${d.name}”: ${d.sentence} (outcome: ${d.outcome}; sources: ${d.sources.map((s) => `${s.name} (${s.level})${s.notes.trim() ? ` [${s.notes.trim()}]` : ''}`).join(', ') || 'none'})`).join('\n')}` : '',
    c.mode === 'proactive' ? 'You work Proactive: you may act on what you find, within your rules and each source’s level. Call report_action right after each thing you do. Anything to other people is always a draft (draft_card).' : 'You work Check in: never start, change or send anything. Tell and ask.',
    c.never.length ? `The user said Never for these; do not bring them up again:\n${c.never.map((t) => `- ${t}`).join('\n')}` : '',
    c.sources.some((s) => s.name === 'GitHub') || c.duties.some((d) => d.sources.some((s) => s.name === 'GitHub')) ? githubHint(c.github ?? { repos: [], readAll: false }) : '',
    DEFERRED_HINT.replace('duty_result', 'brief_card, duty_result'),
    'Finish with one short opening line for the user, such as “Morning. Two things need you, one finished overnight.” Nothing else.',
  ].filter(Boolean).join('\n\n');
}

/** New companion's last step: Check in by default, the brief at its default time. */
export const NEW_COMPANION_MODE: WorkMode = 'check-in';

/** What New companion saves for how it works: the mode picked, with the brief's days and time (kept under On demand too). */
export function newCompanionWork(mode: WorkMode, brief: BriefRule = DEFAULT_BRIEF): CompanionWork {
  return { ...defaultWork(mode), brief: { ...brief } };
}
