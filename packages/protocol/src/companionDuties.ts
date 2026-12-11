import { readBriefRule, type BriefRule } from './companionWork.ts';
import { nextRuns } from './schedules.ts';
import type { OrchestratorToolSpec } from './orchestrator.ts';

/*
 * A companion's duties (#424, boards 13, 14, 17, 18, 21, 23): standing orders in one sentence. The companion proposes
 * the rest (name, when, sources, outcome); you try one, then save it. A duty runs only with its own sources' tools, says
 * nothing when it finds nothing new, and pauses with one card when a source stops working. Pure, shared by the engine,
 * the windows and the phone.
 */

export const DUTY_EVENTS = ['session-finished', 'job-finished', 'pr-changed'] as const;
export type DutyEvent = (typeof DUTY_EVENTS)[number];

/** When a duty runs: in the brief, at a time on some days, every few hours (at least one), or when something happens. */
export type DutyWhen = { kind: 'brief' } | { kind: 'at'; rule: BriefRule } | { kind: 'every'; hours: number } | { kind: 'event'; event: DutyEvent };

export const DUTY_OUTCOMES = ['tell', 'draft', 'act'] as const;
export type DutyOutcome = (typeof DUTY_OUTCOMES)[number];

/** One run of a duty, or a try (Try it now). */
export interface DutyRun {
  at: number;
  kind: 'run' | 'try';
  result: 'found' | 'nothing' | 'failed';
  summary: string;
  tokens: number | null;
  error?: string;
  /** How long it took, in milliseconds (a try's header says it). */
  ms?: number;
  /** What it would show you: the card's title and line (a try's dashed box), when it found something. */
  card?: { title: string; line: string } | null;
}

export interface CompanionDuty {
  id: string;
  name: string;
  sentence: string;
  when: DutyWhen;
  /** Its sources, by id: what a run gets (`sourceTools`). The sentence alone grants nothing. */
  sources: string[];
  outcome: DutyOutcome;
  on: boolean;
  /** Its last runs and tries, newest first (at most `MAX_DUTY_RUNS`). */
  runs: DutyRun[];
  /** Paused because a source stopped working: which, and why, until it works again. Null: not paused. */
  paused?: { sourceId: string; reason: string; at: number } | null;
  /** When its schedule counts from (it was saved or changed). */
  since?: number;
  /** A due run that couldn't go, and why (held: Do not disturb, quiet hours, a limit). */
  skip?: { at: number; reason: string } | null;
}

/** A duty as the windows show it: with its next run and its status line. */
export interface DutyView extends CompanionDuty {
  nextAt: number | null;
  status: string;
}

export const MAX_DUTY_RUNS = 20;
export const MAX_DUTIES = 30;
export const MAX_DUTY_SENTENCE = 500;
export const MAX_DUTY_NAME = 60;
/** Every few hours: at least one, as every scheduled product does. */
export const MIN_DUTY_HOURS = 1;
export const MAX_DUTY_HOURS = 168;

/** A run added to a duty's runs: newest first, the last 20 kept. */
export const withRun = (runs: readonly DutyRun[], run: DutyRun): DutyRun[] => [run, ...runs].slice(0, MAX_DUTY_RUNS);

/** Reads a stored or proposed `when` leniently; null when it isn't one. */
export function readDutyWhen(value: unknown): DutyWhen | null {
  const v = value as { kind?: unknown; rule?: unknown; hours?: unknown; event?: unknown } | null;
  if (!v || typeof v !== 'object') return null;
  if (v.kind === 'brief') return { kind: 'brief' };
  if (v.kind === 'at') {
    const rule = readBriefRule(v.rule);
    return rule ? { kind: 'at', rule } : null;
  }
  if (v.kind === 'every' && typeof v.hours === 'number' && Number.isFinite(v.hours)) return { kind: 'every', hours: Math.min(MAX_DUTY_HOURS, Math.max(MIN_DUTY_HOURS, Math.round(v.hours))) };
  if (v.kind === 'event' && (DUTY_EVENTS as readonly unknown[]).includes(v.event)) return { kind: 'event', event: v.event as DutyEvent };
  return null;
}

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const EVENT_WORDS: Record<DutyEvent, string> = { 'session-finished': 'When a session finishes', 'job-finished': 'When one of its jobs finishes', 'pr-changed': 'When a pull request changes' };

/** The days of a rule in words: "weekdays", "every day", "Mondays", "Mon, Wed". */
function daysWords(rule: BriefRule): string {
  if (rule.kind === 'daily') return 'every day';
  if (rule.kind === 'weekdays') return 'weekdays';
  return rule.days.length === 1 ? DAYS[rule.days[0]!]! : rule.days.map((d) => DAY[d]).join(', ');
}

/** "In the brief", "Weekdays at 08:30", "Mondays at 09:00", "Every 4 hours", "When a session finishes". */
export function whenLine(when: DutyWhen, briefRule?: BriefRule): string {
  if (when.kind === 'brief') return briefRule ? `In the brief, ${daysWords(briefRule)}` : 'In the brief';
  if (when.kind === 'at') {
    const days = daysWords(when.rule);
    return `${days[0]!.toUpperCase()}${days.slice(1)} at ${when.rule.time}`;
  }
  if (when.kind === 'every') return when.hours === 1 ? 'Every hour' : `Every ${when.hours} hours`;
  return EVENT_WORDS[when.event];
}

export const OUTCOME_WORD: Record<DutyOutcome, string> = { tell: 'Tell me', draft: 'Draft for me', act: 'Do it' };

/**
 * When a duty runs next on its own: at its rule's next time, or every few hours from its last run (or from when it was
 * saved). None for a duty in the brief (it runs with the brief), on an event, off or paused. After a skipped time, the
 * one after it.
 */
export function nextDutyRun(duty: Pick<CompanionDuty, 'when' | 'on' | 'paused' | 'runs' | 'since' | 'skip'>, createdAt: number): number | null {
  if (!duty.on || duty.paused) return null;
  const last = duty.runs.find((r) => r.kind === 'run')?.at ?? null;
  const from = Math.max(last ?? duty.since ?? createdAt, duty.skip?.at ?? -Infinity);
  if (duty.when.kind === 'every') return (last ?? duty.since ?? createdAt) + duty.when.hours * 3_600_000;
  if (duty.when.kind === 'at') return nextRuns(duty.when.rule, from + 1, 1)[0]?.getTime() ?? null;
  return null;
}

/** "Last run today 08:30 · 2 overdue · 9k tokens", "Last run today 08:30 · nothing new", "Paused: Gmail is signed out", "Not run yet". */
export function dutyStatusLine(duty: Pick<CompanionDuty, 'runs' | 'paused' | 'on'>, when: (at: number) => string, tokens: (n: number) => string): string {
  if (duty.paused) return `Paused: ${duty.paused.reason}`;
  const last = duty.runs.find((r) => r.kind === 'run');
  if (!last) return duty.on ? 'Not run yet' : 'Off';
  const parts = [`Last run ${when(last.at)}`];
  parts.push(last.result === 'nothing' ? 'nothing new' : last.result === 'failed' ? `failed${last.error ? `: ${last.error}` : ''}` : last.summary || 'found something');
  if (last.tokens !== null && last.result !== 'failed') parts.push(tokens(last.tokens));
  return parts.join(' · ');
}

/** The tokens of a duty's runs since `since` (This week). */
export const dutyTokensSince = (runs: readonly DutyRun[], since: number): number => runs.filter((r) => r.at >= since).reduce((sum, r) => sum + (r.tokens ?? 0), 0);

/**
 * What a duty run is asked: the duty in your words, its sources with your notes on them, what to do with what it finds
 * (by its outcome), and to end with duty_result. Nothing new means no message. Anything to other people is a draft.
 */
export function dutyPrompt(input: { companion: string; duty: Pick<CompanionDuty, 'name' | 'sentence' | 'outcome'>; sources: ReadonlyArray<{ name: string; level: string; notes: string }>; trying: boolean }): string {
  const outcome: Record<DutyOutcome, string> = {
    tell: 'Do not change anything. If you find something worth the user’s time, describe it in duty_result’s card.',
    draft: 'You may prepare drafts (draft_card for each), never send or change anything for real.',
    act: 'You may act within your rules and each source’s level. Report each thing you did with report_action. Anything to other people (mail, messages) is always a draft (draft_card), never sent.',
  };
  return [
    `${input.trying ? 'Try run' : 'Duty run'} (from Seshboard, not from the user): ${input.companion}, do your duty “${input.duty.name}”: ${input.duty.sentence}`,
    `Use only these sources (everything else is refused):\n${input.sources.map((s) => `- ${s.name} (${s.level})${s.notes.trim() ? `: ${s.notes.trim()}` : ''}`).join('\n') || '- none: your notes and its projects only'}`,
    outcome[input.duty.outcome],
    'If a source fails (signed out, a key missing, an error), say so once in duty_result and stop.',
    'Finish with duty_result: found true and a card (title and one line) when there is something new for the user, or found false when there is nothing new. Nothing new sends the user nothing.',
  ].join('\n\n');
}

/** The tool a duty run ends with. */
export const DUTY_TOOL_SPECS: readonly OrchestratorToolSpec[] = [
  {
    name: 'duty_result',
    title: 'Report the duty’s result',
    description: 'Ends a duty run: whether you found something new, a one-line summary for the duty’s status (such as “2 overdue”), and the card the user gets when you found something. Nothing new sends the user nothing.',
    inputSchema: {
      type: 'object',
      properties: {
        found: { type: 'boolean', description: 'True when there is something new for the user' },
        summary: { type: 'string', maxLength: 120, description: 'A few words for the duty’s status line, such as “2 overdue” or “nothing new”' },
        title: { type: 'string', maxLength: 200, description: 'With found: the card’s title' },
        line: { type: 'string', maxLength: 500, description: 'With found: the card’s line, what needs the user' },
        failed: { type: 'string', maxLength: 300, description: 'When a source failed: what failed, once, such as “Gmail is signed out”' },
      },
      required: ['found', 'summary'],
      additionalProperties: false,
    },
    annotations: { title: 'Report the duty’s result' },
  },
];
