import { parsePeerMessage, skimMarks, VISUAL_TOOL, type CompanionAsk, type CompanionRelay, type ImageRef, type McpAppCall, type PeerMessage, type PermissionRequest, type SimpleRow, type TranscriptMessage } from '@seshboard/protocol/client';
import { withBlocked, type BlockedNotice } from '@seshboard/protocol/bridge';
import type { AnsweredQuestion } from '../../state/companionQuestions.ts';
import { answeredQuestions } from './questionAnswers.ts';

export interface ToolResultView {
  text: string;
  isError: boolean;
  truncated: boolean;
  images: ImageRef[];
  /** When the result came back (epoch ms), if known. */
  at: number | null;
}

/**
 * The tokens of the API response an assistant item came from. Claude Code writes a response as one message per content
 * block, each with the whole response's usage, so every item of it carries the same `id`: count it once.
 */
export interface ReplyUsage {
  /** The response's id (the message's uuid when Claude Code didn't keep one). */
  id: string;
  model: string | null;
  /** The Task/Agent call a subagent's reply belongs to; null for Claude's own. */
  agent: string | null;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * Every item carries `at`: when its message was written (epoch ms), if known. Items from Claude's replies carry the
 * reply's `usage` when it reported one, and `failed` when Claude Code wrote the reply itself for an API error.
 */
export type DisplayItem =
  /** `peer`: another Claude Code session sent it, not you; `text` is what it wrote. */
  | { kind: 'user'; key: string; at: number | null; text: string; images: ImageRef[]; subagent: boolean; peer?: Pick<PeerMessage, 'from' | 'name' | 'relaysOthersContent'> }
  | { kind: 'command'; key: string; at: number | null; name: string; args: string }
  | { kind: 'text'; key: string; at: number | null; text: string; subagent: boolean; usage?: ReplyUsage; failed?: true; /** What the reply's keep line quoted (Skim's marks); `text` is without the line. */ marks?: string[] }
  | { kind: 'thinking'; key: string; at: number | null; text: string; /** A subagent's: its message carries the Agent call it belongs to. */ subagent: boolean; usage?: ReplyUsage }
  | {
      kind: 'tool';
      key: string;
      at: number | null;
      id: string;
      name: string;
      input: unknown;
      inputTruncated: boolean;
      result: ToolResultView | null;
      subagent: boolean;
      usage?: ReplyUsage;
      /** The MCP App that draws this call (Codex's), when it has one. */
      app?: McpAppCall;
    }
  /** `summary`: on a compaction's line, the summary Claude Code goes on from. It wrote that, not you. */
  | { kind: 'notice'; key: string; at: number | null; text: string; summary?: string; /** On an interrupt's line: only this subagent stopped, not the turn. */ subagent?: true }
  /**
   * A background agent or task finishing: its report, handed back to the session. `toolUseId`
   * ties it to the call that started it (task notifications carry it; agent hand-backs don't).
   */
  | { kind: 'agent-report'; key: string; at: number | null; agentId: string; toolUseId: string | null; status: string; title: string; text: string; progress?: true; outputFile?: string };

const SYSTEM_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
const tag = (text: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1]?.trim() ?? null;

const NOTICE_LABELS: Record<string, string> = {
  compact_boundary: 'Conversation compacted',
  compact_boundary_idle: 'Compacted while idle',
  informational: 'Information',
  // Copilot's shell command asked for a password, which Seshboard never types (copilotDriver.ts).
  shell_password: 'A command asked for a password. Seshboard never types one: run the command in a terminal.',
};

const AGENT_MESSAGE = /<agent-message from="([^"]+)">([\s\S]*?)<\/agent-message>/;

/** `progress`: a note from a task that still runs (a monitor's event), not its end. */
type Report = { agentId: string; toolUseId: string | null; status: string; title: string; text: string; progress?: true; /** The task's output file, when the notification names it. */ outputFile?: string };

/**
 * A background agent or task reporting back, in either of Claude Code's forms: an agent hand-back
 * (`<agent-message from="…">`, desktop and terminal sessions) or a `<task-notification>` (SDK sessions,
 * also used for background commands).
 */
export function agentReport(text: string): Report | null {
  const trimmed = text.trimStart();
  if (trimmed.startsWith('<task-notification>')) {
    const field = (name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(trimmed)?.[1]?.trim() ?? null;
    const taskId = field('task-id');
    if (!taskId) return null;
    const summary = field('summary') ?? 'Background task finished';
    const status = field('status');
    const outputFile = field('output-file');
    return { agentId: taskId, toolUseId: field('tool-use-id'), status: status ?? 'completed', title: summary, text: field('result') ?? summary, ...(status === null ? { progress: true as const } : {}), ...(outputFile ? { outputFile } : {}) };
  }
  // The saved transcript puts a line before the tag; the live stream sends the tag on its own.
  if (!/^(Another Claude session sent a message:\s*)?<agent-message from="/.test(trimmed)) return null;
  const match = AGENT_MESSAGE.exec(trimmed);
  if (!match) return null;
  const body = match[2]!;
  const start = body.indexOf('The report follows:');
  const report = (start === -1 ? body : body.slice(start + 'The report follows:'.length)).replace(/^\n/, '').replace(/^ {2}/gm, '').trim();
  return { agentId: match[1]!, toolUseId: null, status: 'completed', title: report.split('\n')[0] ?? 'Agent report', text: report };
}

/**
 * Recognises the markup Claude Code writes into user turns (slash commands, command output, interrupts, agent reports,
 * messages from other sessions).
 */
function userTextItem(text: string, key: string, at: number | null, subagent: boolean, images: ImageRef[]): DisplayItem | null {
  const report = agentReport(text);
  if (report) return { kind: 'agent-report', key, at, ...report };
  const peer = parsePeerMessage(text);
  if (peer) return { kind: 'user', key, at, text: peer.text, images, subagent, peer: { from: peer.from, name: peer.name, relaysOthersContent: peer.relaysOthersContent } };
  const name = tag(text, 'command-name');
  if (name) return { kind: 'command', key, at, name: name.startsWith('/') ? name : `/${name}`, args: tag(text, 'command-args') ?? '' };
  const stdout = tag(text, 'local-command-stdout');
  if (stdout !== null) return stdout ? { kind: 'notice', key, at, text: stdout } : null;
  if (/^\[Request interrupted by user/.test(text)) return { kind: 'notice', key, at, text: 'Interrupted by you', ...(subagent ? { subagent: true as const } : {}) };
  const cleaned = text.replace(SYSTEM_REMINDER, '').trim();
  if (!cleaned && images.length === 0) return null;
  return { kind: 'user', key, at, text: cleaned, images, subagent };
}

const SYNTHETIC = '<synthetic>';
const API_ERROR = /^\s*API Error\b/;

/** An assistant message's tokens, or null when it reported none (old sessions, remote ones, Claude Code's own notices). */
function replyUsage(message: TranscriptMessage): ReplyUsage | null {
  const usage = message.usage;
  if (!usage) return null;
  return {
    id: usage.id ?? message.uuid,
    model: message.model,
    agent: message.parentToolUseId,
    input: usage.input,
    output: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheCreation,
  };
}

/**
 * Turns transcript messages into the items the viewer renders: tool calls are
 * paired with their results (matched by id), and user turns that only carry
 * tool results disappear into those cards.
 */
export function buildDisplayItems(messages: readonly TranscriptMessage[]): DisplayItem[] {
  const results = new Map<string, ToolResultView>();
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool_result') {
        results.set(block.toolUseId, { text: block.text, isError: block.isError, truncated: block.truncated, images: block.images ?? [], at: message.timestamp });
      }
    }
  }

  const items: DisplayItem[] = [];
  for (const message of messages) {
    const subagent = message.parentToolUseId !== null;
    const at = message.timestamp;
    if (message.role === 'user') {
      const texts = message.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : []));
      const images = message.blocks.flatMap((b) => (b.type === 'image' && b.ref ? [b.ref] : []));
      if (texts.length === 0 && images.length === 0) continue;
      const item = userTextItem(texts.join('\n\n'), message.uuid, at, subagent, images);
      if (item) items.push(item);
      continue;
    }

    if (message.role === 'system') {
      for (const [i, block] of message.blocks.entries()) {
        const key = `${message.uuid}:${i}`;
        const summary = i === 0 && message.compactSummary ? { summary: message.compactSummary } : {};
        if (block.type === 'text') items.push({ kind: 'notice', key, at, text: block.text, ...summary });
        else if (block.type === 'unknown') items.push({ kind: 'notice', key, at, text: NOTICE_LABELS[block.kind] ?? block.kind.replace(/_/g, ' '), ...summary });
      }
      continue;
    }

    const usage = replyUsage(message);
    const extra = usage ? { usage } : {};
    // Claude Code writes an API error as a reply of its own, without a model behind it.
    const failed = message.model === SYNTHETIC ? { failed: true as const } : {};
    for (const [i, block] of message.blocks.entries()) {
      const key = `${message.uuid}:${i}`;
      switch (block.type) {
        case 'text':
          if (block.text.trim()) {
            const { text, quotes } = skimMarks(block.text);
            items.push({ kind: 'text', key, at, text, subagent, ...extra, ...(API_ERROR.test(block.text) ? failed : {}), ...(quotes?.length ? { marks: quotes } : {}) });
          }
          break;
        case 'thinking':
          if (block.text.trim()) items.push({ kind: 'thinking', key, at, text: block.text, subagent, ...extra });
          break;
        case 'tool_use':
          items.push({
            kind: 'tool',
            key,
            at,
            id: block.id,
            name: block.name,
            input: block.input,
            inputTruncated: block.truncated,
            result: results.get(block.id) ?? null,
            subagent,
            ...(block.app ? { app: block.app } : {}),
            ...extra,
          });
          break;
        default:
          break;
      }
    }
  }
  return items;
}

/** A run of tool calls and thinking between Claude's messages, shown as one summary line. */
export type ActivityGroup = { kind: 'activity'; key: string; items: DisplayItem[] };
/**
 * What you asked a companion from this session (`@Nova …`), with its answer under it (#424): kept apart from the
 * transcript and drawn where you asked (`withCompanionAsks`).
 */
export type CompanionAskItem = { kind: 'companion-ask'; key: string; at: number; ask: CompanionAsk };
/**
 * A companion's question in its own chat (#424): its card while it waits, then the line it folds to once answered,
 * where it asked (`withTimed`). Never in any other session's conversation.
 */
export type CompanionQuestionItem = { kind: 'companion-question'; key: string; at: number; pending: PermissionRequest | null; answered: AnsweredQuestion | null };
/**
 * A reply you sent from a companion's chat straight to one of its sessions (To the session, #424 board 10): a compact
 * row in the chat, where you sent it (`withTimed`). The text itself is in that session's conversation.
 */
export type CompanionRelayItem = { kind: 'companion-relay'; key: string; at: number; relay: CompanionRelay };
/**
 * One of a companion's cards in its own chat (#424, boards 17, 18, 22): the brief, an event, what it did on its own, a
 * draft, a notice, a proposed duty or a change to one. Kept apart from its transcript, drawn where it happened.
 */
export type CompanionCardItem = { kind: 'companion-card'; key: string; at: number; card: import('@seshboard/protocol/client').CompanionCard };
/** Seshboard stopped a call of the agent's (`blocked.ts`): the card that fixes it, under the call (`withBlockedCards`). */
export type BlockedItem = { kind: 'blocked'; key: string; at: number | null; notice: BlockedNotice };
/**
 * A row of Simple chat that has no item of its own (`simpleItems.ts`): a plain line for a run of steps, a background
 * job, a question, a canvas's change, or a turn opened with Details. Its messages and cards stay the items they are.
 */
export type SimpleItem = { kind: 'simple'; key: string; at: number | null; row: SimpleRow<RenderItem> };
export type RenderItem = DisplayItem | ActivityGroup | BlockedItem | CompanionAskItem | CompanionQuestionItem | CompanionRelayItem | CompanionCardItem | SimpleItem;

/** The items with each reason's card right under the call (or the run of steps) it stopped, whichever way the steps show. */
export const withBlockedCards = (items: readonly RenderItem[], notices: readonly BlockedNotice[]): RenderItem[] =>
  withBlocked(
    items,
    notices,
    (item) => (item.kind === 'tool' ? [item.id] : item.kind === 'activity' ? item.items.flatMap((i) => (i.kind === 'tool' ? [i.id] : [])) : []),
    (notice): BlockedItem => ({ kind: 'blocked', key: `blocked:${notice.key}`, at: notice.at, notice }),
  );

/** When an item was written (an activity group: its first step), or null when it isn't known. */
const renderAt = (item: RenderItem): number | null => (item.kind === 'activity' ? (item.items.find((i) => i.at !== null)?.at ?? null) : item.at);

/**
 * The transcript's items with a session's asks of companions merged in by time, each before the first item written
 * after it: between your prompts and the turns, where you asked. Items without a time stay with the ones before them.
 * The answer is in the ask's own item, so it sits right under its question whatever the session's agent wrote since.
 */
export function withCompanionAsks(items: readonly RenderItem[], asks: readonly CompanionAsk[]): RenderItem[] {
  return withTimed(items, asks.map(askItem));
}

/** The items with `extra` (each with its time) merged in by time, each before the first item written after it. */
export function withTimed(items: readonly RenderItem[], extra: ReadonlyArray<RenderItem & { at: number }>): RenderItem[] {
  if (!extra.length) return items as RenderItem[];
  const sorted = [...extra].sort((a, b) => a.at - b.at);
  const out: RenderItem[] = [];
  let next = 0;
  for (const item of items) {
    const at = renderAt(item);
    while (next < sorted.length && at !== null && sorted[next]!.at < at) out.push(sorted[next++]!);
    out.push(item);
  }
  while (next < sorted.length) out.push(sorted[next++]!);
  return out;
}
const askItem = (ask: CompanionAsk): CompanionAskItem => ({ kind: 'companion-ask', key: `companion-ask:${ask.id}`, at: ask.at, ask });

/**
 * Plans, questions you answered, Claude's visuals and MCP Apps stay visible; everything else Claude does between messages can be
 * summarised. A question still waiting for you is a step until you answer: its card is under the conversation meanwhile.
 */
const isActivity = (item: DisplayItem) =>
  item.kind === 'thinking' ||
  item.kind === 'agent-report' ||
  (item.kind === 'tool' && item.name !== 'ExitPlanMode' && item.name !== VISUAL_TOOL && !(item.app && !item.subagent) && answeredQuestions(item) === null) ||
  ((item.kind === 'text' || item.kind === 'user') && item.subagent);

/**
 * Show thinking (Settings › Conversation): the agent's own thinking stays in the conversation, open, outside the
 * activity line. A subagent's thinking stays a step of the line.
 */
export const isOwnThinking = (item: DisplayItem): boolean => item.kind === 'thinking' && !item.subagent;

const NO_FOLDED: ReadonlySet<string> = new Set();

/** A message of Claude's that was folded into an activity group: only Skim puts one there. */
export const isFoldedMessage = (item: DisplayItem): item is Extract<DisplayItem, { kind: 'text' }> => item.kind === 'text' && !item.subagent;

/**
 * Collapses each run of activity (tool calls, thinking, subagent output) into one
 * group, like Claude Code does. Claude's messages, your prompts, commands, notices
 * and plans break a run and stay as they are. The group's key is its first item's,
 * so it stays stable while the run grows. `folded`: Claude's messages that go in the
 * group too (Skim, for a finished turn).
 */
export function groupActivity(items: readonly DisplayItem[], standalone: (item: DisplayItem) => boolean = () => false, folded: ReadonlySet<string> = NO_FOLDED): RenderItem[] {
  const out: RenderItem[] = [];
  let group: ActivityGroup | null = null;
  for (const item of items) {
    // A memory Claude saved stays a line of its own, between runs.
    if ((!isActivity(item) && !folded.has(item.key)) || standalone(item)) {
      group = null;
      out.push(item);
      continue;
    }
    if (!group) {
      group = { kind: 'activity', key: `activity:${item.key}`, items: [] };
      out.push(group);
    }
    group.items.push(item);
  }
  return out;
}
