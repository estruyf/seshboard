import { briefDays, briefRule as ruleOf, DEFERRED_HINT, githubHint, readBriefRule, type BriefRule, type RunRepos, type WorkMode } from './companionWork.ts';
import { BUILTIN_TEXT, repoName, sentenceRepos } from './companionSources.ts';
import { nextRuns } from './schedules.ts';
import type { OrchestratorToolSpec } from './orchestrator.ts';

/*
 * A companion's duties (#424, boards 13, 14, 17, 18, 21, 23): standing orders in one sentence. The companion proposes
 * the rest (name, when, sources, outcome); you try one, then save it. A duty runs only with its own sources' tools, says
 * nothing when it finds nothing new, and pauses with one card when a source stops working. It runs while its own switch
 * is on, whatever the mode (On demand, Check in, Proactive); a paused companion runs none. Pure, shared by the engine,
 * the windows and the phone.
 */

export const DUTY_EVENTS = ['session-finished', 'job-finished', 'pr-changed'] as const;
export type DutyEvent = (typeof DUTY_EVENTS)[number];

/** When a duty runs: in the brief, at a time on some days, every few hours (at least one), or when something happens. */
export type DutyWhen = { kind: 'brief'; days?: number[] } | { kind: 'at'; rule: BriefRule } | { kind: 'every'; hours: number } | { kind: 'event'; event: DutyEvent; schedule?: DutySchedule };

/** With `session-finished`: only the sessions this schedule starts. Its name goes along, for the words and after it is deleted. */
export interface DutySchedule {
  id: string;
  name: string;
}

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
  card?: { title: string; line: string; visual?: string; answer?: true } | null;
  /** The session it was about: once it found something there, that session's later turns don't run it again. */
  session?: string;
  /** That session stopped before it had its result (its card says why): its next turn runs the duty again. */
  waits?: boolean;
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
  /** The finished session it still has to run for, since when, and the hold it waits for (null: another run of its companion). Kept over a restart. */
  waiting?: { session: string; at: number; reason: string | null } | null;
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
  const v = value as { kind?: unknown; rule?: unknown; hours?: unknown; event?: unknown; days?: unknown } | null;
  if (!v || typeof v !== 'object') return null;
  if (v.kind === 'brief') {
    const days = Array.isArray(v.days) ? [...new Set(v.days.filter((x): x is number => Number.isInteger(x) && x >= 0 && x <= 6))].sort() : [];
    return days.length && days.length < 7 ? { kind: 'brief', days } : { kind: 'brief' };
  }
  if (v.kind === 'at') {
    const rule = readBriefRule(v.rule);
    return rule ? { kind: 'at', rule } : null;
  }
  if (v.kind === 'every' && typeof v.hours === 'number' && Number.isFinite(v.hours)) return { kind: 'every', hours: Math.min(MAX_DUTY_HOURS, Math.max(MIN_DUTY_HOURS, Math.round(v.hours))) };
  if (v.kind === 'event' && (DUTY_EVENTS as readonly unknown[]).includes(v.event)) {
    const schedule = (v as { schedule?: { id?: unknown; name?: unknown } | null }).schedule;
    const named = v.event === 'session-finished' && typeof schedule?.id === 'string' && schedule.id ? { id: schedule.id.slice(0, 100), name: String(schedule.name ?? '').slice(0, 200) } : null;
    return { kind: 'event', event: v.event as DutyEvent, ...(named ? { schedule: named } : {}) };
  }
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
  if (when.kind === 'brief') {
    if (when.days?.length) return `In the brief, ${daysWords(when.days.length === 5 && when.days.join() === '1,2,3,4,5' ? { kind: 'weekdays', time: '' } : { kind: 'weekly', days: when.days, time: '' })}`;
    return briefRule ? `In the brief, ${daysWords(briefRule)}` : 'In the brief';
  }
  if (when.kind === 'at') {
    const days = daysWords(when.rule);
    return `${days[0]!.toUpperCase()}${days.slice(1)} at ${when.rule.time}`;
  }
  if (when.kind === 'every') return when.hours === 1 ? 'Every hour' : `Every ${when.hours} hours`;
  if (when.schedule) return `When ${when.schedule.name || 'a schedule'} finishes`;
  return EVENT_WORDS[when.event];
}

export const OUTCOME_WORD: Record<DutyOutcome, string> = { tell: 'Tell me', draft: 'Draft for me', act: 'Do it' };

/** Whether a duty that is on never comes up: it runs with the brief, and On demand has none. */
export const waitsForBrief = (duty: Pick<CompanionDuty, 'when' | 'on'>, mode: WorkMode): boolean => mode === 'on-demand' && duty.on && duty.when.kind === 'brief';

/** Its status line then. */
export const WAITS_FOR_BRIEF = 'Waits for a brief: there is none On demand';

/** A duty in the brief at a time of its own: the brief's time, on its days (the brief's days without any). Any other `when` as it is. */
export function ownTime(when: DutyWhen, brief: BriefRule): DutyWhen {
  if (when.kind !== 'brief') return when;
  return { kind: 'at', rule: ruleOf(when.days?.length ? when.days : briefDays(brief), brief.time) };
}

/**
 * When a duty runs next on its own: at its rule's next time, or every few hours, from its last run or from when it was
 * saved or switched on, whichever is later (a time that passed while it was off never runs late). None for a duty in the brief (it runs with the brief), on an event, off or paused. After a skipped time, the
 * one after it.
 */
export function nextDutyRun(duty: Pick<CompanionDuty, 'when' | 'on' | 'paused' | 'runs' | 'since' | 'skip'>, createdAt: number): number | null {
  if (!duty.on || duty.paused) return null;
  const last = duty.runs.find((r) => r.kind === 'run')?.at ?? null;
  const counts = Math.max(last ?? -Infinity, duty.since ?? createdAt);
  const from = Math.max(counts, duty.skip?.at ?? -Infinity);
  if (duty.when.kind === 'every') return counts + duty.when.hours * 3_600_000;
  if (duty.when.kind === 'at') return nextRuns(duty.when.rule, from + 1, 1)[0]?.getTime() ?? null;
  return null;
}

/** Why an event duty didn't run while another of its companion's runs was on. */
export const BUSY_REASON = 'Another of its runs was on.';

/**
 * "Last run today 08:30 · 2 overdue · 9k tokens", "Last run today 08:30 · nothing new", "Paused: Gmail is signed out",
 * "Not run yet". A due run that didn't go comes first: "Skipped today 08:45: Do not disturb was on.", or "Waits since
 * today 08:45: Do not disturb is on." when it still runs once it can.
 */
export function dutyStatusLine(duty: Pick<CompanionDuty, 'runs' | 'paused' | 'on' | 'skip' | 'waiting'>, when: (at: number) => string, tokens: (n: number) => string): string {
  if (duty.paused) return `Paused: ${duty.paused.reason}`;
  const last = duty.runs.find((r) => r.kind === 'run');
  if (duty.on && duty.waiting) return `Waits since ${when(duty.waiting.at)}: ${duty.waiting.reason ?? 'another of its runs is on.'}`;
  if (duty.on && duty.skip && (!last || duty.skip.at > last.at)) return `Skipped ${when(duty.skip.at)}: ${duty.skip.reason.replace(/ is on\.$/, ' was on.').replace(/ are on\.$/, ' were on.')}`;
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
export function dutyPrompt(input: { companion: string; duty: Pick<CompanionDuty, 'name' | 'sentence' | 'outcome'>; sources: ReadonlyArray<{ name: string; level: string; notes: string }>; trying: boolean; github?: RunRepos; session?: { id: string; title: string } | null }): string {
  const outcome: Record<DutyOutcome, string> = {
    tell: 'Do not change anything. If you find something worth the user’s time, describe it in duty_result’s card.',
    draft: 'You may prepare drafts (draft_card for each), never send or change anything for real.',
    act: 'You may act within your rules and each source’s level. Report each thing you did with report_action. Anything to other people (mail, messages) is always a draft (draft_card), never sent.',
  };
  return [
    `${input.trying ? 'Try run' : 'Duty run'} (from Seshboard, not from the user): ${input.companion}, do your duty “${input.duty.name}”: ${input.duty.sentence}`,
    `Use only these sources (everything else is refused):\n${input.sources.map((s) => `- ${s.name} (${s.level})${s.notes.trim() ? `: ${s.notes.trim()}` : ''}`).join('\n') || '- none: your notes and its projects only'}`,
    input.sources.some((s) => s.name === GITHUB_NAME) ? githubHint(input.github ?? { repos: [], readAll: false }) : '',
    input.session ? `It is about this session, which finished: ${input.session.id} “${input.session.title}”. Read it with read_session, which you may use for this session.` : '',
    outcome[input.duty.outcome],
    'When a session already did what this duty asks for, or you pass on what a session said, the user wants that answer itself, not a summary: give its id as answer_from in duty_result. The user gets its whole last answer as a message from you, chart included, so keep line to one short sentence. If it went on since, add answer_start. For only a chart it drew, use visual_from instead. When the duty asks for your own words about a session and not its answer, set own_words.',
    'When a session you should report on stopped before it had its result (it waits for the user, or it failed), that is news, never “nothing new”: report found true, say in the card what it waits for or what went wrong and what the user does first, and give its id as waiting_session. With retry, the short message that makes it try again (such as “Try again”, or the word it asked for), the card gets a button that sends it. You run again after its next turn.',
    'If a source fails (signed out, a key missing, an error), say so once in duty_result and stop.',
    'Finish with duty_result: found true and a card (title and one line) when there is something new for the user, or found false when there is nothing new. Nothing new sends the user nothing.',
    DEFERRED_HINT,
  ].filter(Boolean).join('\n\n');
}

/** GitHub's built-in source, as `sourceName` writes it. */
const GITHUB_NAME = 'GitHub';

/** A tool call a run made, as the agent made it. */
export interface RunToolCall {
  name: string;
  input: Record<string, unknown>;
}

/** A tool call in a run's failure, short: the shell command, or the tool's own name (`duty_result`, not `mcp__seshboard__duty_result`). */
export function toolCallLine(call: RunToolCall): string {
  const command = typeof call.input.command === 'string' ? call.input.command.replace(/\s+/g, ' ').trim() : '';
  if (command) return command.length > 120 ? `${command.slice(0, 119)}…` : command;
  const parts = call.name.split('__');
  return parts.length >= 3 && parts[0] === 'mcp' ? parts.slice(2).join('__') : call.name;
}

/**
 * Why a run ended without duty_result, for its failure: the last tool its hook refused (gh is GitHub's, so “The run
 * couldn't use GitHub”), or that it stopped without reporting; then the last thing it tried, or what it said last.
 */
export function noResultReason(input: { refused?: readonly RunToolCall[]; lastTool?: RunToolCall | null; answer?: string | null }): string {
  const refused = input.refused?.at(-1);
  const parts: string[] = [];
  if (refused) {
    const line = toolCallLine(refused);
    const what = refused.name === 'Bash' ? (/^gh\s/.test(line) ? 'GitHub' : 'the shell') : line;
    parts.push(`The run couldn’t use ${what}: \`${line}\` was refused.`);
  } else parts.push('It stopped without reporting.');
  const last = input.lastTool;
  if (last && !(refused && last.name === refused.name && toolCallLine(last) === toolCallLine(refused))) parts.push(`Last it tried: \`${toolCallLine(last)}\`.`);
  else {
    const said = (input.answer ?? '').replace(/\s+/g, ' ').trim();
    if (said) parts.push(`It said: “${said.length > 160 ? `${said.slice(0, 159)}…` : said}”`);
  }
  return parts.join(' ');
}

/** Whether a duty in the brief runs in today's brief: on its days, or every brief. */
export const inTodaysBrief = (when: DutyWhen, at: number): boolean => when.kind === 'brief' && (!when.days?.length || when.days.includes(new Date(at).getDay()));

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
        answer_from: { type: 'string', maxLength: 200, description: 'With found: the id of a session in your projects whose whole answer the user gets, with the visuals in it' },
        answer_start: { type: 'string', maxLength: 200, description: 'With answer_from, when it is not the session’s last answer: the first words of the answer, exactly as written' },
        visual_from: { type: 'string', maxLength: 200, description: 'With found: the id of a session in your projects whose latest visual (a chart it drew) the card shows' },
        own_words: { type: 'boolean', description: 'With found: the user wants what you say in title and line, not the answer of the session this run is about' },
        waiting_session: { type: 'string', maxLength: 200, description: 'With found: the id of a session in your projects that stopped before it had its result' },
        retry: { type: 'string', maxLength: 60, description: 'With waiting_session: the message that makes it try again, in its language. The user sends it with a button that shows it.' },
        failed: { type: 'string', maxLength: 300, description: 'When a source failed: what failed, once, such as “Gmail is signed out”' },
        duty: { type: 'string', maxLength: 100, description: 'In the brief: which duty, by its id or name. Leave out in a duty’s own run.' },
      },
      required: ['found', 'summary'],
      additionalProperties: false,
    },
    annotations: { title: 'Report the duty’s result' },
  },
];

// --- Proposals: one sentence, the companion fills in the rest (board 17) ----------------------------------------------

/** A source as a proposal sees it: its id, its name as Settings writes it (`/productive-api`, `@gmail`, `GitHub`), its level. */
export interface ProposalSource {
  id: string;
  name: string;
  level: 'read' | 'draft' | 'act';
  on: boolean;
}

/** What the companion proposes for a sentence, with why it picked each field (the grey notes under them). */
export interface DutyProposal {
  sentence: string;
  name: string;
  when: DutyWhen;
  sources: string[];
  outcome: DutyOutcome;
  reasons: { name: string; when: string; sources: string; outcome: string };
  /**
   * Repositories the sentence names (`owner/name`). What the engine sends on keeps only those GitHub's source doesn't
   * reach yet: the form offers to add them.
   */
  repos?: string[];
}

const WEEKDAY_WORDS: Array<[RegExp, number]> = [
  [/\bsundays?\b/i, 0],
  [/\bmondays?\b/i, 1],
  [/\btuesdays?\b/i, 2],
  [/\bwednesdays?\b/i, 3],
  [/\bthursdays?\b/i, 4],
  [/\bfridays?\b/i, 5],
  [/\bsaturdays?\b/i, 6],
];

/** "9", "9am", "14:30", "2 pm" as `HH:MM`; null when there is none. */
function timeIn(text: string): string | null {
  const m = /\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i.exec(text) ?? /\b(\d{1,2}):(\d{2})\b/.exec(text) ?? /\b(\d{1,2})\s*(am|pm)\b/i.exec(text);
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = m[2] && /^\d+$/.test(m[2]) ? Number(m[2]) : 0;
  const ampm = (m[3] ?? (m[2] && !/^\d+$/.test(m[2]) ? m[2] : '')).toLowerCase();
  if (ampm === 'pm' && hours < 12) hours += 12;
  if (ampm === 'am' && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** The quoted words of the sentence a reason points at: “every morning”. */
const quoted = (text: string) => `from “${text}”`;

/**
 * A proposal from the sentence alone, word by word: when (every morning is the brief, "every 4 hours", "on Mondays at
 * 9", "when a job finishes"), its sources (the `/` and `@` names it uses, else none), its outcome ("tell me", "draft",
 * "do it", "reply" for a draft) and a name. What the companion's turn leaves out falls back to this, and so does a
 * companion that can't answer.
 */
export function heuristicProposal(sentence: string, sources: readonly ProposalSource[]): DutyProposal {
  const text = sentence.trim();
  let when: DutyWhen = { kind: 'brief' };
  let whenReason = 'the brief, by default';
  const every = /\bevery\s+(\d+)\s*(hours?|h)\b/i.exec(text) ?? (/\bevery\s+hour\b/i.test(text) ? (['every hour', '1'] as unknown as RegExpExecArray) : null);
  const days = WEEKDAY_WORDS.filter(([re]) => re.test(text)).map(([, d]) => d);
  const time = timeIn(text);
  const event = /\bwhen (?:a |one of (?:my|your) )?jobs? (?:finish|is done|ends)/i.exec(text) ? 'job-finished' : /\bwhen (?:a )?sessions? (?:finish|is done|ends)/i.exec(text) ? 'session-finished' : /\bwhen (?:a )?(?:pull request|pr)s? (?:change|is updated|gets)/i.exec(text) ? 'pr-changed' : null;
  if (event) {
    when = { kind: 'event', event };
    whenReason = quoted(/\bwhen [^,.]*/i.exec(text)![0]);
  } else if (every) {
    when = { kind: 'every', hours: Math.max(MIN_DUTY_HOURS, Number(every[1]) || 1) };
    whenReason = quoted(every[0]);
  } else if (days.length || time) {
    const picked = days.length ? days : /\bweekdays?\b/i.test(text) ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
    const rule: BriefRule = picked.length === 7 ? { kind: 'daily', time: time ?? '09:00' } : picked.join() === '1,2,3,4,5' ? { kind: 'weekdays', time: time ?? '09:00' } : { kind: 'weekly', days: [...picked].sort(), time: time ?? '09:00' };
    when = { kind: 'at', rule };
    whenReason = quoted((/\b(?:on |every )?(?:mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|weekdays?)[^,.]*/i.exec(text) ?? /\bat\s+\d[^,.]*/i.exec(text))?.[0]?.trim() ?? text);
  } else if (/\b(every|each) (morning|day)\b|\bdaily\b|\bin the brief\b/i.test(text)) {
    whenReason = quoted(/\b(every|each) (morning|day)\b|\bdaily\b|\bin the brief\b/i.exec(text)![0]);
  }
  const named = sentenceRefs(text, sources).filter((r) => r.match).map((r) => r.match!.id);
  // GitHub is written as a plain word, without / or @.
  const github = /\bgithub\b/i.test(text) ? sources.find((s) => s.name === BUILTIN_TEXT.github.name) : undefined;
  const picked = [...new Set([...named, ...(github ? [github.id] : [])])];
  const outcome: DutyOutcome = /\b(do it|fix|push|merge|close|update|move)\b/i.test(text) && !/\btell me\b/i.test(text) ? 'act' : /\b(draft|reply|respond|write)\b/i.test(text) ? 'draft' : 'tell';
  const outcomeWord = /\btell me\b|\bdo it\b|\bdraft\b|\breply\b|\brespond\b|\bwrite\b|\bfix\b|\bpush\b|\bmerge\b|\bclose\b|\bupdate\b|\bmove\b/i.exec(text)?.[0];
  const name = dutyNameOf(text);
  return {
    sentence: text,
    name,
    when,
    sources: picked,
    outcome,
    ...(sentenceRepos(text).length ? { repos: sentenceRepos(text) } : {}),
    reasons: { name: 'from your sentence', when: whenReason, sources: picked.length ? 'only what it needs' : 'none named: pick what it may use', outcome: outcomeWord ? `“${outcomeWord.toLowerCase()}” in your sentence` : 'tells you, by default' },
  };
}

/** A short name from the sentence: its words without the when, capitalised. */
export function dutyNameOf(sentence: string): string {
  const words = sentence
    .replace(/[/@][\w.:-]+/g, '')
    .replace(/\b(every|each)\s+(\d+\s*)?(morning|day|hour|hours|week|weekday|weekdays|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/gi, '')
    .replace(/\b(on|at)\s+(mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|\d{1,2}(:\d{2})?\s*(am|pm)?)\b/gi, '')
    .replace(/\b(please|and tell me|tell me|for me|my)\b/gi, '')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const short = words.split(' ').slice(0, 5).join(' ');
  return (short ? short[0]!.toUpperCase() + short.slice(1) : 'New duty').slice(0, MAX_DUTY_NAME);
}

/**
 * The companion's answer to a proposal turn, read leniently: a JSON object (in a code block or not) with name, when,
 * sources (by name), outcome and reasons. Each field it gets wrong or leaves out comes from the sentence
 * (`heuristicProposal`). It can only pick sources that are on. Null when the answer holds no object at all.
 */
export function parseDutyProposal(answer: string, sentence: string, sources: readonly ProposalSource[]): DutyProposal | null {
  const raw = /```(?:json)?\s*([\s\S]*?)```/.exec(answer)?.[1] ?? /\{[\s\S]*\}/.exec(answer)?.[0];
  if (!raw) return null;
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  const base = heuristicProposal(sentence, sources);
  const on = sources.filter((s) => s.on);
  const reasons = (v.reasons ?? {}) as Record<string, unknown>;
  const reason = (key: keyof DutyProposal['reasons']) => (typeof reasons[key] === 'string' && (reasons[key] as string).trim() ? (reasons[key] as string).trim().slice(0, 80) : base.reasons[key]);
  const when = readDutyWhen(v.when);
  const picked = Array.isArray(v.sources) ? v.sources.flatMap((n) => (typeof n === 'string' ? on.filter((s) => s.name.toLowerCase() === n.trim().toLowerCase() || s.name.slice(1).toLowerCase() === n.trim().replace(/^[/@]/, '').toLowerCase()).map((s) => s.id) : [])) : null;
  const outcome = (DUTY_OUTCOMES as readonly unknown[]).includes(v.outcome) ? (v.outcome as DutyOutcome) : base.outcome;
  const name = typeof v.name === 'string' && v.name.trim() ? v.name.trim().slice(0, MAX_DUTY_NAME) : base.name;
  // Only repositories the sentence itself names: an answer never brings one of its own.
  const named = sentence.toLowerCase();
  const repos = Array.isArray(v.repositories) ? [...new Set(v.repositories.flatMap((r) => (typeof r === 'string' ? (repoName(r) ?? []) : [])))].filter((r) => named.includes(r)) : (base.repos ?? []);
  return {
    sentence: sentence.trim(),
    name,
    when: when ?? base.when,
    sources: picked ? [...new Set(picked)] : base.sources,
    outcome,
    ...(repos.length ? { repos } : {}),
    reasons: { name: reason('name'), when: when ? reason('when') : base.reasons.when, sources: picked ? reason('sources') : base.reasons.sources, outcome: (DUTY_OUTCOMES as readonly unknown[]).includes(v.outcome) ? reason('outcome') : base.reasons.outcome },
  };
}

/** What the proposal turn is asked: the sentence, its sources that are on, and the answer's shape. */
export function proposalPrompt(companion: string, sentence: string, sources: readonly ProposalSource[]): string {
  return [
    `${companion} is a companion in Seshboard. The user wants it to do this regularly: “${sentence.trim()}”.`,
    `Its sources that are on (pick only from these, by name; only what the duty needs): ${sources.filter((s) => s.on).map((s) => s.name).join(', ') || 'none'}.`,
    'Answer with one JSON object and nothing else: {"name": a short name, "when": {"kind":"brief"} or {"kind":"at","rule":{"kind":"daily"|"weekdays","time":"HH:MM"}} or {"kind":"at","rule":{"kind":"weekly","days":[0-6, Sunday is 0],"time":"HH:MM"}} or {"kind":"every","hours":N (1 or more)} or {"kind":"event","event":"session-finished"|"job-finished"|"pr-changed"}, "sources": [names], "outcome": "tell"|"draft"|"act", "repositories": [each GitHub repository the sentence names, as "owner/name"; [] when it names none], "reasons": {"name","when","sources","outcome"} each a few words, such as "from “every morning”" or "only what it needs" or "“tell me” in your sentence"}.',
    '“Every morning” or “daily” is the brief. Mails and messages to other people are always "draft". Use "act" only when the sentence asks to do something itself. GitHub covers the companion\'s projects: never add a repository the sentence does not name.',
  ].join('\n\n');
}

/** A name in a sentence: `/productive-api` or `@gmail`, where it is, and the source it names (or the closest one). */
export interface SentenceRef {
  token: string;
  start: number;
  end: number;
  match: ProposalSource | null;
  closest: ProposalSource | null;
}

/** The `/` and `@` names in a sentence, each with the source it names, or the closest when it names none. */
export function sentenceRefs(sentence: string, sources: readonly ProposalSource[]): SentenceRef[] {
  const refs: SentenceRef[] = [];
  // A plugin's skill and one synced from claude.ai have a colon in their name (`/anthropic-skills:docs`).
  for (const m of sentence.matchAll(/(^|[\s(“"'])([/@][\w.:-]+)/g)) {
    const token = m[2]!.replace(/[.,:]+$/, '');
    const start = m.index! + m[1]!.length;
    const lower = token.toLowerCase();
    // `/docs` names `/anthropic-skills:docs` too, when it is the only skill of that name.
    const bare = (name: string) => `${name[0]}${name.slice(name.lastIndexOf(':') + 1)}`.toLowerCase();
    const same = sources.filter((s) => s.name[0] === '/' && bare(s.name) === lower);
    const match = sources.find((s) => s.name.toLowerCase() === lower) ?? (same.length === 1 ? same[0]! : null);
    let closest: ProposalSource | null = null;
    if (!match) {
      const kind = token[0];
      const candidates = sources.filter((s) => s.name[0] === kind);
      closest = candidates.find((s) => s.name.toLowerCase().startsWith(lower)) ?? candidates.find((s) => lower.startsWith(s.name.toLowerCase().slice(0, Math.max(3, lower.length - 2)))) ?? null;
    }
    refs.push({ token, start, end: start + token.length, match, closest });
  }
  return refs;
}

const words = (text: string) => new Set(text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter((w) => w.length > 2));

/**
 * An existing duty a proposal repeats: the same sources and the same when, or a very similar sentence (most of their
 * words shared). Null when it is new.
 */
export function findDuplicate<D extends Pick<CompanionDuty, 'sentence' | 'sources' | 'when'>>(proposal: Pick<DutyProposal, 'sentence' | 'sources' | 'when'>, duties: readonly D[]): D | null {
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const mine = words(proposal.sentence);
  return (
    duties.find((d) => {
      if (proposal.sources.length && same(d.sources, proposal.sources) && JSON.stringify(d.when) === JSON.stringify(proposal.when)) return true;
      const theirs = words(d.sentence);
      const shared = [...mine].filter((w) => theirs.has(w)).length;
      return shared / Math.max(1, new Set([...mine, ...theirs]).size) >= 0.75;
    }) ?? null
  );
}

/** What a change does, field by field, for the confirm card: "In the brief, weekdays → In the brief, Mondays". */
export function dutyChanges(duty: Pick<CompanionDuty, 'name' | 'sentence' | 'when' | 'outcome' | 'on' | 'sources'>, next: Partial<Pick<CompanionDuty, 'name' | 'sentence' | 'when' | 'outcome' | 'on' | 'sources'>>, words: { brief?: BriefRule; sourceName(id: string): string }): Array<{ field: string; before: string; after: string }> {
  const out: Array<{ field: string; before: string; after: string }> = [];
  if (next.name !== undefined && next.name !== duty.name) out.push({ field: 'Name', before: duty.name, after: next.name });
  if (next.sentence !== undefined && next.sentence !== duty.sentence) out.push({ field: 'What to do', before: duty.sentence, after: next.sentence });
  if (next.when && JSON.stringify(next.when) !== JSON.stringify(duty.when)) {
    // A brief duty "on Mondays" is the brief on those days, as the user means it.
    out.push({ field: 'When', before: whenLine(duty.when, words.brief), after: whenLine(next.when, words.brief) });
  }
  if (next.sources && (next.sources.length !== duty.sources.length || next.sources.some((s) => !duty.sources.includes(s)))) out.push({ field: 'Sources', before: duty.sources.map(words.sourceName).join(', ') || 'none', after: next.sources.map(words.sourceName).join(', ') || 'none' });
  if (next.outcome && next.outcome !== duty.outcome) out.push({ field: 'Outcome', before: OUTCOME_WORD[duty.outcome], after: OUTCOME_WORD[next.outcome] });
  if (next.on !== undefined && next.on !== duty.on) out.push({ field: 'On', before: duty.on ? 'On' : 'Off', after: next.on ? 'On' : 'Off' });
  return out;
}

/** "In the brief · Productive · Tell me": a proposal in one line. */
export const proposalSummary = (p: Pick<DutyProposal, 'when' | 'sources' | 'outcome'>, sourceName: (id: string) => string, brief?: BriefRule): string => [whenLine(p.when, brief), ...p.sources.map(sourceName), OUTCOME_WORD[p.outcome]].join(' · ');

/** Do it with a source on Read: the first such source, and the level it needs. Draft for me with one on Read is fine (it reads). */
export function outcomeConflict<S extends { id: string; level: 'read' | 'draft' | 'act' }>(outcome: DutyOutcome, sources: readonly S[]): S | null {
  if (outcome !== 'act') return null;
  return sources.find((s) => s.level !== 'act') ?? null;
}
