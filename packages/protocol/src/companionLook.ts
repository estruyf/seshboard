import type { OrchestratorToolSpec } from './orchestrator.ts';
import { nextRuns, type ScheduleRule } from './schedules.ts';

/*
 * A companion's background look (#424, section 5): on a schedule you set, never by itself, one read-only turn over its
 * projects that may only suggest work, write its notes and notify you. Pure, shared by the engine and the windows.
 */

/** When a companion looks: off (the default), every few hours, or at a time on chosen days (a schedule's rule). */
export type LookSchedule = { kind: 'off' } | { kind: 'every'; hours: number } | { kind: 'at'; rule: ScheduleRule };
export const LOOK_OFF: LookSchedule = { kind: 'off' };
/** The hours "Every" offers. */
export const LOOK_HOURS = [1, 2, 4, 8, 12, 24] as const;

/** Reads a stored schedule leniently: anything it doesn't know is off. */
export function readLookSchedule(value: unknown): LookSchedule {
  const v = value as { kind?: unknown; hours?: unknown; rule?: unknown } | null;
  if (v?.kind === 'every' && typeof v.hours === 'number' && v.hours >= 1 && v.hours <= 168) return { kind: 'every', hours: Math.round(v.hours) };
  if (v?.kind === 'at' && v.rule && typeof v.rule === 'object' && nextRuns(v.rule as ScheduleRule, Date.now(), 1).length) return { kind: 'at', rule: v.rule as ScheduleRule };
  return LOOK_OFF;
}

/**
 * When the next look is due: `every` from the last look (or from when the schedule was set), `at` the rule's next time
 * after the last look, or after the time it last skipped (`skippedAt`: an `at` look that couldn't run at its time is
 * skipped, so the next is the rule's time after it). Null when off.
 */
export function nextLook(schedule: LookSchedule, last: number | null, since: number, skippedAt: number | null = null): number | null {
  if (schedule.kind === 'off') return null;
  const from = last ?? since;
  if (schedule.kind === 'every') return from + schedule.hours * 3_600_000;
  return nextRuns(schedule.rule, Math.max(from, skippedAt ?? -Infinity) + 1, 1)[0]?.getTime() ?? null;
}

/**
 * What a minute's check does with a companion's look: nothing (not due yet, or one runs), run it, or note why it can't.
 * A held look at a time (`at`) is skipped: it runs at the rule's next time, not hours late when the hold ends. A held
 * look every few hours waits and runs once it can. Either way the reason is kept, so Settings and the Activity say why.
 */
export type LookStep = { kind: 'none' } | { kind: 'run' } | { kind: 'skip'; due: number; reason: string } | { kind: 'wait'; due: number; reason: string };

export function lookStep(schedule: LookSchedule, state: { last: number | null; since: number; skippedAt: number | null; held: string | null; running: boolean }, now: number): LookStep {
  const due = nextLook(schedule, state.last, state.since, state.skippedAt);
  if (due === null || due > now || state.running) return { kind: 'none' };
  if (!state.held) return { kind: 'run' };
  return schedule.kind === 'at' ? { kind: 'skip', due, reason: state.held } : { kind: 'wait', due, reason: state.held };
}

/** "Skipped Fri 16:00: Do not disturb is on." or "Waiting since Fri 16:00: It is paused.", in the reader's own words for the day and time. */
export function lookSkipLine(skip: { at: number; reason: string; waiting: boolean }, format: (at: number) => string): string {
  return `${skip.waiting ? 'Waiting since' : 'Skipped'} ${format(skip.at)}: ${skip.reason}`;
}

/** Why a due look waits, or null when it may run now. It never runs while paused, under Do not disturb, or at a usage limit. */
export function lookHold(state: { paused: boolean; dnd: boolean; limited: boolean; hasSession: boolean; running: boolean }): string | null {
  if (state.running) return 'A look is running.';
  if (state.paused) return 'It is paused.';
  if (state.dnd) return 'Do not disturb is on.';
  if (state.limited) return 'A usage limit stops its profile.';
  if (!state.hasSession) return 'It has no chat yet.';
  return null;
}

/** "Every 4 hours", "Weekdays at 08:00", "Off". */
export function lookScheduleLine(schedule: LookSchedule): string {
  if (schedule.kind === 'off') return 'Off';
  if (schedule.kind === 'every') return schedule.hours === 1 ? 'Every hour' : `Every ${schedule.hours} hours`;
  const rule = schedule.rule;
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  if (rule.kind === 'daily') return `Every day at ${rule.time}`;
  if (rule.kind === 'weekdays') return `Weekdays at ${rule.time}`;
  if (rule.kind === 'weekly') return `${rule.days.map((d) => DAYS[d]).join(', ')} at ${rule.time}`;
  return `At ${rule.time}`;
}

// --- Suggestions ---------------------------------------------------------------------------------------------------

/** Where a suggestion stands: new (on the Activity), started (sent to the companion), not now, or never for this. */
export type SuggestionState = 'new' | 'started' | 'not-now' | 'never';
export type SuggestionAction = 'start' | 'not-now' | 'never';
export const MAX_SUGGESTION = 500;
/** The most new suggestions one look leaves. */
export const SUGGESTIONS_PER_LOOK = 5;

export interface CompanionSuggestion {
  id: string;
  companionId: string;
  /** Its project's folder; null when it is about none in particular. */
  projectRoot: string | null;
  text: string;
  state: SuggestionState;
  createdAt: number;
}

/** What an answer does to a suggestion: only a new one moves. */
export function answerSuggestion(state: SuggestionState, action: SuggestionAction): SuggestionState | null {
  if (state !== 'new') return null;
  return action === 'start' ? 'started' : action;
}

/** Words to compare suggestions by: lower case, letters and digits only. */
const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Whether a look may add this suggestion: not one you said Never to, nor one still new. Compared by their words, so a
 * changed full stop doesn't bring it back.
 */
export function suggestionRefusal(text: string, existing: ReadonlyArray<Pick<CompanionSuggestion, 'text' | 'state'>>): string | null {
  const key = words(text);
  if (!key) return 'suggest needs a text.';
  if (existing.some((s) => s.state === 'never' && words(s.text) === key)) return 'The user said Never for this suggestion. Do not suggest it again.';
  if (existing.some((s) => s.state === 'new' && words(s.text) === key)) return 'This suggestion is already waiting for the user.';
  return null;
}

/** The line its notes get for your answer, so later looks learn what you want. */
export function suggestionNote(action: SuggestionAction, text: string, project: string | null, at: number): string {
  const day = new Date(at).toISOString().slice(0, 10);
  const what = action === 'start' ? 'started' : action === 'never' ? 'said Never for' : 'said Not now to';
  return `- ${day}: the user ${what} the suggestion${project ? ` in ${project}` : ''}: ${text.replace(/\s+/g, ' ').trim()}`;
}

/** What a companion gets when you start one of its suggestions. */
export const startedSuggestionMessage = (text: string, project: string | null) => `Start this, which you suggested${project ? ` in ${project}` : ''}:\n\n${text.trim()}`;

/** The look's prompt: what to read, what it may do, and what not to suggest again. */
export function lookPrompt(c: { name: string; projects: readonly string[]; never: readonly string[]; recent: readonly string[] }): string {
  return [
    `Background look (from Seshboard, not from the user): ${c.name}, look over your projects for work worth suggesting. The user is away.`,
    `Projects: ${c.projects.join(', ') || 'none'}.`,
    'Read what you need with your read-only tools: project_state (git state, open pull requests and failing checks), find_sessions and read_session (recent sessions), list_triggers (recent events), list_actions and list_pipelines. You can also read files and run read-only git commands.',
    `Then add at most ${SUGGESTIONS_PER_LOOK} suggestions with suggest: each one task the user could start, in one or two sentences, with its project. Only what is worth their time; none is fine.`,
    'You may write_notes what you learnt, and notify_me only for something urgent. You cannot start, edit, delete or message anything in this look: every other tool is refused.',
    c.never.length ? `The user said Never for these; do not suggest them again:\n${c.never.map((t) => `- ${t}`).join('\n')}` : '',
    c.recent.length ? `Suggestions still waiting for the user (do not repeat them):\n${c.recent.map((t) => `- ${t}`).join('\n')}` : '',
    'Finish with one line: how many suggestions you made.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The tools of the `seshboard` server in a look (the `look` role): read-only, plus suggest, write_notes and notify_me. */
export const LOOK_TOOLS = ['list_projects', 'project_state', 'list_sessions', 'find_sessions', 'read_session', 'read_notes', 'write_notes', 'find_notes', 'notify_me', 'suggest', 'list_triggers', 'list_actions', 'list_pipelines', 'get_run'] as const;
export type LookTool = (typeof LOOK_TOOLS)[number];

export const LOOK_INSTRUCTIONS = 'These tools are a companion’s background look in Seshboard: read its projects, then suggest work with suggest. Only reading, suggest, write_notes and notify_me work here.';

/** The look's own tools, as its server lists them; the rest come from the companion's and the automation specs. */
export const LOOK_TOOL_SPECS: readonly OrchestratorToolSpec[] = [
  {
    name: 'suggest',
    title: 'Suggest work',
    description: `Leaves a suggestion for the user on your Activity: one task they could start, in one or two sentences. They answer it with Start, Not now or Never. At most ${SUGGESTIONS_PER_LOOK} per look.`,
    inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: MAX_SUGGESTION, description: 'The task, in one or two sentences, with why it is worth doing' }, project: { type: 'string', description: 'One of your projects, by its name. Leave out when it is about none in particular.' } }, required: ['text'], additionalProperties: false },
    annotations: { title: 'Suggest work' },
  },
  {
    name: 'project_state',
    title: 'Read a project’s state',
    description: 'Reads a project’s git state (branch, uncommitted files, the last commits) and its open pull requests with failing checks.',
    inputSchema: { type: 'object', properties: { project: { type: 'string', description: 'One of your projects, by its name. Leave out when you reach only one.' } }, additionalProperties: false },
    annotations: { title: 'Read a project’s state', readOnlyHint: true },
  },
];
