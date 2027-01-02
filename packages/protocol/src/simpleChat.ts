/*
 * Simple chat's rules (a companion's chat style, or a plain session's ⋯ › Simple chat): what a run of tool calls is
 * called in plain words, what a permission asks, where a background job stands, and the one stream of bubbles and lines
 * a conversation becomes. Pure and without zod: the windows, a paired computer's view and the phone share it.
 */

import { parseAgentMessage } from './agentMessage.ts';
import { parseCanvasMessage } from './canvasMessage.ts';
import { canvasChangeOf, type CanvasChange } from './canvasChange.ts';
import { answeredQuestion, type ChatThreads } from './companionAsks.ts';
import type { JobFilterState } from './companionJobFilter.ts';
import { choicesInOrder, normalizeQuestion, type CompanionQuestion } from './companionQuestion.ts';
import { parseCompanionReply } from './companionReply.ts';
import { COMPANION_GREETING } from './companions.ts';
import { parseSessionUpdate } from './orchestrator.ts';
import { isSameOrInside } from './paths.ts';

// --- Tool calls in plain words ------------------------------------------------------------------------------------

/** A tool call as the rules need it. `result` is null while it runs. */
export interface PlainTool {
  id: string;
  name: string;
  input: unknown;
  result: { text: string; isError: boolean } | null;
}

/** What the rules know about where a call works. */
export interface PlainPlaces {
  /** The companion's projects (or the session's own), longest path first or not: the closest one counts. */
  projects: ReadonlyArray<{ root: string; name: string }>;
  /** A companion's own folder, where its notes are. */
  ownFolder?: string | null;
}

/** One muted line: what the agent did. `retry`: it failed, and Try again makes sense. */
export interface PlainLine {
  text: string;
  retry: boolean;
}

type Verb = 'Looked at' | 'Saved to' | 'Updated' | 'Worked in' | 'Looked it up online' | 'Worked on it';
interface Part {
  verb: Verb;
  /** What it was done to: "your notes", "Strava"; '' for a verb that says it all. */
  what: string;
  /** A service of its own, which can be out of reach. */
  reach: string | null;
}

/** The tool's own name and its MCP server, if any (`mcp__claude_ai_Strava__list_activities`). */
export function splitTool(name: string): { server: string | null; tool: string } {
  if (!name.startsWith('mcp__')) return { server: null, tool: name };
  const rest = name.slice(5);
  const at = rest.indexOf('__');
  return at < 0 ? { server: rest, tool: rest } : { server: rest.slice(0, at), tool: rest.slice(at + 2) };
}

/** An MCP server's name as a person would say it: "claude_ai_Strava" is Strava, "garmin-connect" is Garmin connect. */
export function plainServerName(server: string): string {
  const words = server
    .replace(/^claude_ai_/i, '')
    .replace(/^plugin_/i, '')
    .split(/[_\-\s]+/)
    .filter(Boolean);
  // A plugin's server is named after both, often the same word twice.
  const said = words.filter((word, i) => word.toLowerCase() !== words[i - 1]?.toLowerCase()).join(' ');
  return said ? said.charAt(0).toUpperCase() + said.slice(1) : 'a connected app';
}

const READS = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead']);
const WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const COMMANDS = new Set(['Bash', 'PowerShell']);
const ONLINE = new Set(['WebSearch', 'WebFetch']);
/** Seshboard's own tools that say nothing here: the job's line, the question and the companion's words do. */
const SILENT = new Set(['start_session', 'start_orchestrator', 'message_session', 'read_session', 'wait_for_session', 'list_sessions', 'find_sessions', 'list_projects', 'list_computers', 'set_thread_summary', 'close_question', 'ask_user', 'propose_duty', 'update_duty', 'report_action', 'notify_me', 'usage', 'message_companion', 'list_canvases', 'canvas_guide', 'canvas_log']);
const SILENT_BUILT_IN = new Set(['ToolSearch', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ExitPlanMode', 'EnterPlanMode', 'AskUserQuestion', 'BashOutput', 'TaskOutput', 'KillShell', 'TaskStop', 'Skill']);

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The project a path is in: the closest one, when one project's folder is inside another's. */
function projectOf(path: string, places: PlainPlaces): string | null {
  let best: { root: string; name: string } | null = null;
  for (const project of places.projects) if (isSameOrInside(path, project.root) && (!best || project.root.length > best.root.length)) best = project;
  return best?.name ?? null;
}

/** The project a shell command names by its folder, or null. */
const projectIn = (command: string, places: PlainPlaces): string | null => places.projects.filter((p) => command.includes(p.root)).sort((a, b) => b.root.length - a.root.length)[0]?.name ?? null;

const LOOKED_ONLINE: Part = { verb: 'Looked it up online', what: '', reach: 'the web' };
const WORKED: Part = { verb: 'Worked on it', what: '', reach: null };

/** What one call did, or null for one that says nothing here. */
function partOf(name: string, input: unknown, places: PlainPlaces): Part | null {
  const { server, tool } = splitTool(name);
  const args = record(input);
  if (server === 'seshboard' || server === 'orchestrator') {
    if (tool === 'read_notes' || tool === 'find_notes') return { verb: 'Looked at', what: 'your notes', reach: null };
    if (tool === 'write_notes') return { verb: 'Saved to', what: 'your notes', reach: null };
    if (tool === 'open_canvas' || tool === 'canvas_action') return { verb: 'Looked at', what: 'your canvas', reach: null };
    return SILENT.has(tool) ? null : WORKED;
  }
  if (server === 'browser') return LOOKED_ONLINE;
  if (server) return { verb: 'Looked at', what: plainServerName(server), reach: plainServerName(server) };
  if (SILENT_BUILT_IN.has(tool)) return null;
  if (ONLINE.has(tool)) return LOOKED_ONLINE;
  const path = str(args.file_path) || str(args.notebook_path) || str(args.path);
  if (READS.has(tool) || WRITES.has(tool)) {
    const write = WRITES.has(tool);
    const project = path ? projectOf(path, places) : places.projects.length === 1 && !places.ownFolder ? places.projects[0]!.name : null;
    if (project) return { verb: write ? 'Updated' : 'Looked at', what: `your ${project}`, reach: null };
    // Its own folder is where its notes are; a search without a path runs there too.
    if (places.ownFolder && (!path || isSameOrInside(path, places.ownFolder))) return { verb: write ? 'Saved to' : 'Looked at', what: 'your notes', reach: null };
    return { verb: write ? 'Updated' : 'Looked at', what: 'your files', reach: null };
  }
  if (COMMANDS.has(tool)) {
    const project = projectIn(str(args.command), places) ?? (places.projects.length === 1 && !places.ownFolder ? places.projects[0]!.name : null);
    return project ? { verb: 'Worked in', what: `your ${project}`, reach: null } : WORKED;
  }
  return WORKED;
}

/** What comes back when you (or a rule) said no: not something that was out of reach. */
const REFUSED = /\b(denied|declined|rejected|did not allow|doesn['’]t want|don['’]t let|not allowed|user said no)\b/i;

const said = (part: Part) => (part.what ? `${part.verb} ${part.what}` : part.verb);

/**
 * A run of tool calls as one line that says what was done, not how: "Looked at your notes and Strava". Up to two
 * things, then "and more". Null when there is nothing to say (only calls that run, or ones the chat shows another way).
 * A service whose last call failed is what the line is about: "I couldn't reach Strava. Try again?".
 */
export function plainActivity(tools: readonly PlainTool[], places: PlainPlaces): PlainLine | null {
  const parts = new Map<string, Part>();
  const failed = new Map<string, boolean>();
  for (const tool of tools) {
    if (!tool.result) continue;
    const part = partOf(tool.name, tool.input, places);
    if (!part) continue;
    const refused = tool.result.isError && REFUSED.test(tool.result.text);
    if (part.reach) failed.set(part.reach, tool.result.isError && !refused);
    if (tool.result.isError) continue;
    parts.set(said(part), part);
  }
  const out = [...failed].filter(([, is]) => is).map(([reach]) => reach);
  if (out.length) return { text: `I couldn't reach ${out[0]}. Try again?`, retry: true };
  // "Worked on it" adds nothing next to something named.
  const named = [...parts.values()].filter((p) => p !== WORKED);
  const list = named.length ? named : [...parts.values()];
  if (!list.length) return null;
  const [first, second] = list;
  if (!second) return { text: said(first!), retry: false };
  const next = second.verb === first!.verb && second.what ? second.what : lowerFirst(said(second));
  return { text: list.length > 2 ? `${said(first!)}, ${next} and more` : `${said(first!)} and ${next}`, retry: false };
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * What a permission asks, in plain words: "May I look at your diary?". The card keeps the exact command, path or tool
 * under Details, and the same answers. Null for one of Seshboard's own cards that already says it plainly.
 */
export function plainPermission(name: string, input: unknown, places: PlainPlaces): string | null {
  const { server, tool } = splitTool(name);
  const args = record(input);
  // Seshboard's own cards carry the tool's bare name (`start_session`), its agents' calls the server's too.
  if (server === 'seshboard' || server === 'orchestrator' || (!server && /^[a-z][a-z_]*$/.test(tool))) {
    if (tool === 'start_session' || tool === 'start_orchestrator') {
      const title = str(args.title).trim();
      return title ? `May I start on “${title}”?` : 'May I start on this?';
    }
    if (tool === 'message_session') return 'May I pass this on to the session that works on it?';
    return null;
  }
  if (server === 'browser' || ONLINE.has(tool)) return 'May I look this up online?';
  if (server) return `May I use ${plainServerName(server)}?`;
  const part = partOf(name, input, places);
  if (READS.has(tool)) return `May I look at ${part?.what || 'your files'}?`;
  if (WRITES.has(tool)) return `May I change something in ${part?.what || 'your files'}?`;
  if (COMMANDS.has(tool)) return part?.what ? `May I run a command in ${part.what}?` : 'May I run a command on your computer?';
  return 'May I go ahead with this?';
}

// --- A job in the background -----------------------------------------------------------------------------------------

/** Where a background job stands, as its one line shows it. */
export type PlainJobState = 'running' | 'waiting' | 'done' | 'failed';

export interface PlainJob {
  id: string;
  title: string;
  state: JobFilterState;
  /** Its session ended with an error. */
  failed: boolean;
  summary?: { lines: readonly string[] } | null | undefined;
}

/** A line without the marks of a heading, a list, code or bold text. */
export const plainText = (line: string): string =>
  line
    .replace(/^\s*(#+|[-*]|\d+\.)\s+/, '')
    .replace(/\*\*|`/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim();

/**
 * A job's status line: its title while it runs or waits ("Update the coach's letter…"), the first line of its summary
 * once it is done, and "Couldn't finish". Never a file or a command.
 */
export function plainJobLine(job: PlainJob): { state: PlainJobState; text: string } {
  const title = plainText(job.title) || 'Working on it';
  if (job.failed) return { state: 'failed', text: "Couldn't finish" };
  if (job.state === 'needs-you') return { state: 'waiting', text: title };
  if (job.state === 'running') return { state: 'running', text: `${title.replace(/[.…\s]+$/, '')}…` };
  return { state: 'done', text: job.summary?.lines.map(plainText).find(Boolean) ?? title };
}

// --- The stream --------------------------------------------------------------------------------------------------

/** What quiet compacting says. */
export const TIDIED = 'Tidied up our conversation';
/** What Retry on a plain line sends. */
export const TRY_AGAIN = 'Try again';

/**
 * A message that went in as yours: what its bubble says, or null when Seshboard or another session sent it (a job's
 * report, a session's message, the hello a companion starts with). An answer to a question is only the answer, and a
 * message from a canvas only what you entered there.
 */
export function simplePrompt(text: string): string | null {
  if (text.trim() === COMPANION_GREETING || parseSessionUpdate(text) || parseAgentMessage(text)) return null;
  const canvas = parseCanvasMessage(text);
  if (canvas) return canvas.text;
  const answered = answeredQuestion(text);
  if (answered) return answered.answer ?? 'Dismissed';
  return parseCompanionReply(text)?.text ?? text;
}

const COMPACTED = new Set(['Conversation compacted', 'Compacted while idle']);

/** What a line of the agent's own ("Interrupted by you", a compaction) says here; null for one that says nothing here. */
export const simpleNotice = (text: string): string | null => (COMPACTED.has(text) ? TIDIED : text === 'Interrupted by you' ? 'Stopped' : null);

/** The tool `ask_user`, whichever server lists it. */
export const isAskUser = (name: string): boolean => name.startsWith('mcp__') && splitTool(name).tool === 'ask_user';
const isCloseQuestion = (name: string): boolean => splitTool(name).server === 'seshboard' && splitTool(name).tool === 'close_question';
const isCanvasAction = (name: string): boolean => splitTool(name).server === 'seshboard' && splitTool(name).tool === 'canvas_action';

/** A canvas change, with the call it came from: the canvas Show and Undo act on is the call's, never the result's. */
export interface CanvasChangeCall {
  callId: string;
  canvas: string;
  project: string | null;
  change: CanvasChange;
}

const canvasSlug = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

/** Whether two names mean one canvas: a call names it by its folder ("this-week"), a paired computer or phone knows its title ("This week"). */
export const sameCanvasName = (a: string, b: string): boolean => canvasSlug(a) === canvasSlug(b);

/** The change a `canvas_action` call made, when its result says so; null for any other call. */
export function canvasChangeCall(tool: PlainTool): CanvasChangeCall | null {
  if (!isCanvasAction(tool.name) || !tool.result || tool.result.isError) return null;
  const args = record(tool.input);
  const canvas = str(args.canvas).trim();
  const change = canvas ? canvasChangeOf(tool.result.text) : null;
  return change ? { callId: tool.id, canvas, project: str(args.project).trim() || null, change } : null;
}

/** One item of a conversation as the stream takes it. `item` is the view's own. */
export interface SimpleSource<T> {
  key: string;
  at: number | null;
  item: T;
  /**
   * `you`: your message; `companion`: the agent's words; `work`: a tool call (`tool`) or thinking; `note`: a muted line
   * (`text`); `keep`: drawn as it is (a card, a visual); `hidden`: nothing, but part of its turn's details.
   */
  as: 'you' | 'companion' | 'work' | 'note' | 'keep' | 'hidden';
  /** `companion`: it came on its own, outside the turn it stands in (a duty's result). Details, jobs and the suggested reply of the turn never go to it. */
  apart?: true;
  /** It begins a turn: a message of yours, or one Seshboard sent. */
  starts?: boolean;
  tool?: PlainTool;
  /** A note's line; of a message of yours, what went out, which can be the answer to a question. */
  text?: string;
  /** A plain line of its own, for a reply that failed. */
  line?: PlainLine;
}

/** A question of the companion's (`ask_user`), waiting or not. */
export interface SimpleQuestion {
  id: string;
  question: string;
  context?: string | undefined;
  choices: string[];
  job: string | null;
  askedAt: number;
  /** You said Not now: it still waits, but nothing holds for it. */
  later?: boolean;
}

/** How a question ended: your answer, or null when you dismissed it or it was closed another way. `key`: what settled it. */
export interface SettledQuestion {
  key: string;
  answer: string | null;
}

/** How each question ended, by its words. Asked again, only what came after the last asking counts. */
function settledQuestions<T>(sources: readonly SimpleSource<T>[]): Map<string, SettledQuestion> {
  const settled = new Map<string, SettledQuestion>();
  for (const { key, as, text, tool } of sources) {
    const answered = as === 'you' && text ? answeredQuestion(text) : null;
    if (answered) settled.set(normalizeQuestion(answered.question), { key, answer: answered.answer });
    if (!tool || tool.result?.isError) continue;
    const words = normalizeQuestion(str(record(tool.input).question).trim().replace(/^[“"]|[”"]$/g, ''));
    if (isAskUser(tool.name)) settled.delete(words);
    else if (tool.result && isCloseQuestion(tool.name)) settled.set(words, { key, answer: null });
  }
  return settled;
}

export type SimpleRow<T> =
  /** `face`: the last of a run of the companion's bubbles, with its face beside it. `details`: the last bubble of its turn, which offers Details. */
  | { kind: 'bubble'; key: string; at: number | null; side: 'you' | 'companion'; item: T; turn: string; first: boolean; face: boolean; details: boolean; apart?: true }
  | { kind: 'plain'; key: string; at: number | null; line: PlainLine; turn: string; details: boolean }
  | { kind: 'note'; key: string; at: number | null; text: string }
  | { kind: 'keep'; key: string; at: number | null; item: T }
  /** A question in a bubble; `open` while it waits, with its choices as chips. `settled`: how it ended (`answer` null: without one), unless your answer is the bubble right under it. */
  | { kind: 'question'; key: string; at: number | null; text: string; open: SimpleQuestion | null; settled: SettledQuestion | null; turn: string; first: boolean; face: boolean; job: string | null }
  /** `root`: the message its work hangs off (`companionAsks`), the same one its thread has in Detailed. */
  | { kind: 'job'; key: string; at: number | null; job: string; root: string | null }
  | { kind: 'change'; key: string; at: number | null; call: CanvasChangeCall }
  /** A turn you opened with Details: everything it did, as Detailed shows it. */
  | { kind: 'details'; key: string; at: number | null; turn: string; items: T[] };

export interface SimpleStreamOptions {
  places: PlainPlaces;
  /** The turns you opened with Details, by the turn's key. */
  opened?: ReadonlySet<string>;
  /** A companion's sessions and the messages they hang off, as its threads have them; none for a plain session. */
  asks?: Pick<ChatThreads, 'starts' | 'rootOf' | 'loose'>;
  /** Its questions that still wait for you. */
  questions?: readonly SimpleQuestion[];
}

/**
 * A conversation as one stream of bubbles, plain lines and cards. A run of tool calls is one line; thinking, reports
 * and messages between sessions are out of sight, in their turn's Details. Each job is one line under the companion's
 * message that started it, and each question a bubble where it was asked.
 */
export function simpleStream<T>(sources: readonly SimpleSource<T>[], options: SimpleStreamOptions): Array<SimpleRow<T>> {
  const waiting = [...(options.questions ?? [])].sort((a, b) => a.askedAt - b.askedAt);
  const openFor = (text: string): SimpleQuestion | null => {
    const at = waiting.findIndex((q) => normalizeQuestion(q.question) === normalizeQuestion(text));
    return at < 0 ? null : waiting.splice(at, 1)[0]!;
  };
  // Asked more than once: only the last asking carries the chips, and the earlier ones go.
  const lastAsked = new Map<string, string>();
  for (const source of sources) if (source.tool && isAskUser(source.tool.name) && !source.tool.result?.isError) lastAsked.set(normalizeQuestion(str(record(source.tool.input).question)), source.key);

  const settled = settledQuestions(sources);
  const out: Array<SimpleRow<T>> = [];
  const turns: Array<Array<SimpleSource<T>>> = [];
  for (const source of sources) {
    if (source.starts || !turns.length) turns.push([]);
    turns.at(-1)!.push(source);
  }
  for (const turn of turns) {
    const key = turn[0]!.key;
    const begins = turn[0]!.starts === true;
    const rows: Array<SimpleRow<T>> = [];
    const jobsHere: Array<{ job: string; after: number; key: string; at: number | null }> = [];
    let run: { key: string; at: number | null; tools: PlainTool[] } | null = null;
    let lastLine = '';
    const flush = () => {
      if (!run) return;
      const line = plainActivity(run.tools, options.places);
      // The same thing again in one turn says nothing new.
      if (line && (line.retry || line.text !== lastLine)) rows.push({ kind: 'plain', key: `plain:${run.key}`, at: run.at, line, turn: key, details: false });
      if (line) lastLine = line.text;
      run = null;
    };
    for (const source of turn) {
      if (source.as === 'hidden') continue;
      if (source.as === 'work') {
        const tool = source.tool;
        if (!tool) continue;
        const job = options.asks?.starts.get(source.key);
        if (job) jobsHere.push({ job, after: rows.length, key: source.key, at: source.at });
        const changed = canvasChangeCall(tool);
        if (changed) {
          flush();
          rows.push({ kind: 'change', key: `change:${tool.id}`, at: source.at, call: changed });
          continue;
        }
        if (isAskUser(tool.name)) {
          const input = record(tool.input);
          const text = str(input.question).replace(/\s+/g, ' ').trim();
          if (!text || tool.result?.isError || lastAsked.get(normalizeQuestion(text)) !== source.key) continue;
          flush();
          const open = openFor(text);
          rows.push({ kind: 'question', key: `question:${source.key}`, at: source.at, text, open, settled: open ? null : (settled.get(normalizeQuestion(text)) ?? null), turn: key, first: false, face: false, job: str(input.job) || null });
          continue;
        }
        run ??= { key: source.key, at: source.at, tools: [] };
        run.tools.push(tool);
        continue;
      }
      flush();
      if (source.as === 'note') rows.push({ kind: 'note', key: source.key, at: source.at, text: source.text ?? '' });
      else if (source.as === 'keep') rows.push({ kind: 'keep', key: source.key, at: source.at, item: source.item });
      else if (source.line) rows.push({ kind: 'plain', key: source.key, at: source.at, line: source.line, turn: key, details: false });
      else rows.push({ kind: 'bubble', key: source.key, at: source.at, side: source.as, item: source.item, turn: key, first: false, face: false, details: false, ...(source.apart ? { apart: true as const } : {}) });
    }
    flush();
    // Each job under the companion's message that started it: the next one after the call, else the one before it.
    for (const { job, after, key: callKey, at } of [...jobsHere].reverse()) {
      const next = rows.findIndex((row, i) => i >= after && inTurn(row));
      let place = next < 0 ? after : next + 1;
      while (next < 0 && rows[place]?.kind === 'plain') place++;
      rows.splice(place, 0, { kind: 'job', key: `job:${job}:${callKey}`, at, job, root: options.asks?.rootOf.get(job) ?? null });
    }
    // Details sit on the turn's last bubble, or its last plain line when it has no words.
    let carrier = rows.findLastIndex(inTurn);
    if (carrier < 0) carrier = rows.findLastIndex((row) => row.kind === 'plain');
    const carried = rows[carrier];
    if (carried?.kind === 'bubble' || carried?.kind === 'plain') carried.details = true;
    if (carried && options.opened?.has(key)) {
      // After the job lines under that bubble, so a line stays with the message it belongs to.
      let at = carrier + 1;
      while (rows[at]?.kind === 'job') at++;
      rows.splice(at, 0, { kind: 'details', key: `details:${key}`, at: carried.at, turn: key, items: turn.filter((s) => !(s === turn[0] && begins && s.as === 'you') && (s.as === 'work' || s.as === 'hidden' || s.line !== undefined)).map((s) => s.item) });
    }
    out.push(...rows);
  }
  // A job no call here started goes under the message it came after; one from before this conversation has none, and no line.
  for (const job of options.asks?.loose ?? []) {
    if (job.root === null) continue;
    const root = out.findIndex((row) => row.key === (job.after ?? job.root));
    const row = { kind: 'job' as const, key: `job:${job.id}`, at: job.at, job: job.id, root: job.root };
    let place = root < 0 ? out.length : root + 1;
    while (out[place]?.kind === 'job') place++;
    out.splice(place, 0, row);
  }
  // A question no call here asked (a duty's run asked it): by time.
  const loose = waiting.map((q) => ({ kind: 'question' as const, key: `question:${q.id}`, at: q.askedAt, text: q.question, open: q, settled: null, turn: '', first: false, face: false, job: q.job }));
  return withFaces(mergeByTime(out, loose));
}

/** The companion's words in its turn, not what came on its own meanwhile. */
const inTurn = <T>(row: SimpleRow<T>): boolean => row.kind === 'bubble' && row.side === 'companion' && !row.apart;

/** `rows` with `extra` (sorted by time) each before the first row written after it. A bubble's own job lines stay with it. */
function mergeByTime<T>(rows: ReadonlyArray<SimpleRow<T>>, extra: ReadonlyArray<SimpleRow<T> & { at: number }>): Array<SimpleRow<T>> {
  if (!extra.length) return [...rows];
  const out: Array<SimpleRow<T>> = [];
  let next = 0;
  for (const row of rows) {
    while (row.kind !== 'job' && row.kind !== 'details' && next < extra.length && row.at !== null && extra[next]!.at < row.at) out.push(extra[next++]!);
    out.push(row);
  }
  return [...out, ...extra.slice(next)];
}

/** Marks where each run of the companion's bubbles starts, and where its face goes: the last one, before you speak again. */
function withFaces<T>(rows: Array<SimpleRow<T>>): Array<SimpleRow<T>> {
  const theirs = (row: SimpleRow<T>) => row.kind === 'question' || (row.kind === 'bubble' && row.side === 'companion');
  // Anything between two bubbles (a job's line, a card) ends a run, so a face is never far from its words.
  rows.forEach((row, i) => {
    if (row.kind !== 'bubble' && row.kind !== 'question') return;
    const before = rows[i - 1];
    const after = rows[i + 1];
    const mine = theirs(row);
    const same = (other: SimpleRow<T> | undefined) => other !== undefined && (other.kind === 'bubble' || other.kind === 'question') && theirs(other) === mine;
    row.first = !same(before);
    if (mine) row.face = !same(after);
    // Your answer right under it says it already.
    if (row.kind === 'question' && row.settled && row.settled.key === after?.key) row.settled = null;
  });
  return rows;
}

/** A companion's waiting questions (open, or put off with Not now) as the stream takes them. */
export const simpleQuestions = (questions: readonly CompanionQuestion[]): SimpleQuestion[] =>
  questions.filter((q) => q.state !== 'answered').map((q) => ({ id: q.id, question: q.question, context: q.context, choices: choicesInOrder(q), job: q.job, askedAt: q.askedAt, later: q.state === 'later' }));

/** The last thing the companion said, when nothing of yours came after it: where the suggested reply goes. */
export function suggestionRow<T>(rows: ReadonlyArray<SimpleRow<T>>): string | null {
  if (rows.some((row) => row.kind === 'question' && row.open && !row.open.later)) return null;
  const last = rows.findLast((row) => row.kind === 'bubble' && !row.apart);
  return last?.kind === 'bubble' && last.side === 'companion' ? last.key : null;
}
