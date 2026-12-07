/**
 * Session linking: the brief about another session that goes with a message (docs/session-linking.md). The message box
 * writes a stub (the label line and a fence with only `session:`), and the engine fills in the rest right before Claude
 * reads it. Plain TypeScript, no zod: the renderer, the engine and the remote app all parse briefs with it.
 */

import { defuseFences, fencedBlocks, fenceFor, GITHUB_FENCE, RUN_FENCE, SESSION_FENCE } from './contextBlocks.ts';

/** The fence's info string (a code block with any other one is never a brief), and the fence for a text. */
export { fenceFor, SESSION_FENCE };
/** At most this many linked sessions in one message. */
export const MAX_LINKS_PER_MESSAGE = 5;
/** The most characters one brief takes, and all briefs of one message together. */
export const BRIEF_BUDGET = 4_000;
export const BRIEFS_BUDGET = 12_000;
/** The longest label: a session's title is cut to this, on a word. */
export const LINK_LABEL_MAX = 60;

const LABEL_PREFIX = 'Linked session: ';

/** The `key: value` lines of a brief, in the order they're written. */
export const BRIEF_FIELDS = ['project', 'folder', 'branch', 'pull request', 'state', 'asked'] as const;
export type BriefField = (typeof BRIEF_FIELDS)[number];
/** The fields a brief never drops to fit its budget. */
const KEPT: readonly BriefField[] = ['project', 'folder', 'branch', 'pull request', 'state'];

export interface Brief {
  /** The words in the text and on the chip: the session's title, cut and made unique in the message. */
  label: string;
  sessionId: string;
  /** Only `session:`, as the message box writes it; the engine fills in the rest. */
  stub: boolean;
  fields: Partial<Record<BriefField, string>>;
  /** The branch's own commits, newest first (`<short sha> <subject>`). */
  commits: string[];
  did: string[];
  skipped: string[];
  next: string | null;
  /**
   * The plan you approved in it (`ExitPlanMode`'s input), for a pipeline's plan step (#179): a step that links it gets
   * the plan. Never dropped to fit the budget, only cut when it alone is too long.
   */
  plan: string | null;
  lastReply: string | null;
  /** What was left out to fit the budget ("last reply left out"); null when nothing was. */
  shortened: string | null;
}

/** A brief with only its session: what the message box writes. */
export const stubBrief = (label: string, sessionId: string): Brief => ({ label, sessionId, stub: true, fields: {}, commits: [], did: [], skipped: [], next: null, plan: null, lastReply: null, shortened: null });

/** The indent of a plan's lines in a brief, so the brief reads on after it. */
const PLAN_INDENT = '  ';
/** The shortest a plan is cut to when it alone doesn't fit. */
const PLAN_MIN = 1_000;

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** A session's title as a label: one line, cut to `LINK_LABEL_MAX` on a word. */
export function linkLabel(title: string): string {
  const line = oneLine(title) || 'Untitled session';
  if (line.length <= LINK_LABEL_MAX) return line;
  const cut = line.slice(0, LINK_LABEL_MAX);
  const space = cut.lastIndexOf(' ');
  return (space > LINK_LABEL_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, '');
}

/** `label`, or `label (2)` and on when a label in `taken` already says it. */
export function uniqueLabel(label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(label)) return label;
  let n = 2;
  while (used.has(`${label} (${n})`)) n++;
  return `${label} (${n})`;
}

function body(brief: Brief): string {
  const lines = [`session: ${brief.sessionId}`];
  if (brief.stub) return lines.join('\n');
  for (const key of BRIEF_FIELDS) {
    const value = brief.fields[key];
    if (value) lines.push(`${key}: ${oneLine(value)}`);
  }
  const list = (key: string, items: readonly string[]) => items.length && lines.push(`${key}:`, ...items.map((item) => `- ${oneLine(item)}`));
  list('commits', brief.commits);
  list('did', brief.did);
  list('skipped', brief.skipped);
  if (brief.next) lines.push(`next: ${oneLine(brief.next)}`);
  if (brief.plan) lines.push('plan:', ...brief.plan.replace(/\n+$/, '').split('\n').map((line) => `${PLAN_INDENT}${line}`));
  if (brief.shortened) lines.push(`shortened: ${brief.shortened}`);
  // Last, since it runs to the end of the block and may have lines of its own.
  if (brief.lastReply) lines.push('last reply:', brief.lastReply.replace(/\n+$/, ''));
  return lines.join('\n');
}

/** A brief as it goes in the message: the label line, then the fenced block. */
function render(brief: Brief): string {
  const inner = body(brief);
  const fence = fenceFor(inner);
  return `${LABEL_PREFIX}${oneLine(brief.label)}\n${fence}${SESSION_FENCE}\n${inner}\n${fence}`;
}

const cutTo = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

/**
 * A brief as text, cut to `budget` characters by dropping, in order: the last reply (to 1,500 characters, then 600,
 * then all of it), `skipped`, `did` past its first 2 lines, `asked` past 120 characters, commits past the first 5.
 * The session, where it works and the plan are never dropped; a plan that alone doesn't fit is cut, last.
 */
export function writeBrief(brief: Brief, budget = BRIEF_BUDGET): string {
  let current: Brief = { ...brief, shortened: null };
  const dropped: string[] = [];
  const steps: Array<(b: Brief) => Brief | null> = [
    (b) => (b.lastReply && b.lastReply.length > 1_500 ? { ...b, lastReply: cutTo(b.lastReply, 1_500) } : null),
    (b) => (b.lastReply && b.lastReply.length > 600 ? { ...b, lastReply: cutTo(b.lastReply, 600) } : null),
    (b) => (b.lastReply ? (dropped.push('last reply left out'), { ...b, lastReply: null }) : null),
    (b) => (b.skipped.length ? (dropped.push('skipped left out'), { ...b, skipped: [] }) : null),
    (b) => (b.did.length > 2 ? (dropped.push('did cut'), { ...b, did: b.did.slice(0, 2) }) : null),
    (b) => (b.fields.asked && b.fields.asked.length > 120 ? { ...b, fields: { ...b.fields, asked: cutTo(b.fields.asked, 120) } } : null),
    (b) => (b.commits.length > 5 ? (dropped.push('commits cut'), { ...b, commits: b.commits.slice(0, 5) }) : null),
    // Whatever else is left, past what is always kept.
    (b) => {
      const fields = Object.fromEntries(Object.entries(b.fields).filter(([key]) => KEPT.includes(key as BriefField)));
      return Object.keys(fields).length < Object.keys(b.fields).length || b.did.length || b.next ? { ...b, fields, did: [], next: null } : null;
    },
    // The plan, cut to what is left of the budget.
    (b) => {
      if (!b.plan) return null;
      const room = Math.max(PLAN_MIN, b.plan.length - (text(b).length - budget));
      if (room >= b.plan.length) return null;
      dropped.push('plan cut');
      return { ...b, plan: cutTo(b.plan, room) };
    },
  ];
  const text = (b: Brief) => render({ ...b, shortened: dropped.length ? dropped.join(', ') : null });
  for (const step of steps) {
    if (text(current).length <= budget) break;
    current = step(current) ?? current;
  }
  return text(current);
}

/**
 * Briefs for one message, fitting `BRIEFS_BUDGET` together: each gets an equal share of it, at most `BRIEF_BUDGET`.
 * `slots` counts the other blocks that share the budget too (attached issues and pull requests).
 */
export function writeBriefs(briefs: readonly Brief[], slots = briefs.length): string[] {
  const share = Math.min(BRIEF_BUDGET, Math.floor(BRIEFS_BUDGET / Math.max(1, slots, briefs.length)));
  return briefs.map((brief) => writeBrief(brief, share));
}

/** The stub the message box writes for a linked session. */
export const writeStub = (label: string, sessionId: string): string => render(stubBrief(label, sessionId));

/** The top-level fenced blocks of a text, with a brief's label line. */
const blocks = (text: string) => fencedBlocks(text, LABEL_PREFIX);

const LIST_KEYS = new Set(['commits', 'did', 'skipped']);

/** A brief's block read back; null when it names no session. */
function readBrief(label: string | null, inner: string): Brief | null {
  const lines = inner.split('\n');
  const brief: Brief = stubBrief(label ?? '', '');
  let list: string[] | null = null;
  let filled = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line === 'last reply:') {
      brief.lastReply = lines.slice(i + 1).join('\n');
      filled = true;
      break;
    }
    if (line === 'plan:') {
      // Its lines are indented; a blank line inside the plan is written as the indent alone.
      const plan: string[] = [];
      while (i + 1 < lines.length && lines[i + 1]!.startsWith(PLAN_INDENT)) plan.push(lines[++i]!.slice(PLAN_INDENT.length));
      brief.plan = plan.join('\n');
      list = null;
      filled = true;
      continue;
    }
    if (list && line.startsWith('- ')) {
      list.push(line.slice(2));
      continue;
    }
    list = null;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (key === 'session') brief.sessionId = value;
    else if (LIST_KEYS.has(key)) {
      list = brief[key as 'commits' | 'did' | 'skipped'];
      filled = true;
    } else if (key === 'next') {
      brief.next = value;
      filled = true;
    } else if (key === 'shortened') brief.shortened = value;
    else if ((BRIEF_FIELDS as readonly string[]).includes(key)) {
      brief.fields[key as BriefField] = value;
      filled = true;
    }
  }
  if (!brief.sessionId) return null;
  brief.stub = !filled;
  if (!brief.label) brief.label = brief.sessionId.slice(0, 8);
  return brief;
}

/** The note at the end of a message to a companion from a session, as `companionMessageFrom` writes it (and wrote it before). */
const SENT_FROM = /\n*\(Sent from the session "[^"\n]*"[^\n]*\)\s*$/;

/**
 * The briefs in a message (stubs or filled in), and the text without them, as you typed it. Only top-level blocks
 * fenced `switchboard-session` count; code blocks and fences inside other blocks are left alone.
 */
export function parseBriefs(text: string): { text: string; briefs: Brief[] } {
  const found = blocks(text).filter((b) => b.info === SESSION_FENCE);
  if (!found.length) return { text, briefs: [] };
  const briefs: Brief[] = [];
  let rest = '';
  let from = 0;
  for (const block of found) {
    const brief = readBrief(block.label, block.inner);
    if (!brief) continue;
    briefs.push(brief);
    rest += text.slice(from, block.start);
    from = block.end;
  }
  rest += text.slice(from);
  // A message to a companion from a session ends in a note for the companion (`companionMessageFrom`): the Linked row says it.
  return { text: rest.replace(SENT_FROM, '').replace(/\n{3,}/g, '\n\n').trim(), briefs };
}

/**
 * What you typed, without the briefs: for a session's first prompt, search and the catch-up's ask. Also takes off a
 * brief that was cut short (a first prompt as Claude Code keeps it may end in the middle of one).
 */
export function withoutBriefs(text: string): string {
  const typed = parseBriefs(text).text;
  const partial = new RegExp(`(^|\\n)${LABEL_PREFIX}[^\\n]*\\n\`{3,}${SESSION_FENCE}[\\s\\S]*$`).exec(typed);
  return partial ? typed.slice(0, partial.index).trim() : typed;
}

/**
 * Puts `replace(brief, block)` in place of each brief's block (the label line and the fence, as `block`), keeping the
 * rest as it is.
 */
export function replaceBriefs(text: string, replace: (brief: Brief, block: string) => string): string {
  const found = blocks(text).filter((b) => b.info === SESSION_FENCE);
  if (!found.length) return text;
  let out = '';
  let from = 0;
  for (const block of found) {
    const brief = readBrief(block.label, block.inner);
    if (!brief) continue;
    out += text.slice(from, block.start) + replace(brief, text.slice(block.start, block.end));
    from = block.end;
  }
  return out + text.slice(from);
}

/**
 * Turns every brief's fence, every attached issue's or pull request's, and every pipeline run's, into a plain `text`
 * code block, so it reads the same and never expands: for text from places that may not link sessions or attach issues
 * (a paired phone), which could otherwise name a session or a run hidden from them.
 */
export const defuseStubs = (text: string): string => defuseFences(text, [SESSION_FENCE, GITHUB_FENCE, RUN_FENCE]);
