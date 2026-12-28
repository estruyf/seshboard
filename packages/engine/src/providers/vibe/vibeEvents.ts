import { claudeServerName } from '@seshboard/protocol';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import type { HistoryItem } from './vibeProtocol.ts';

/*
 * Vibe's history entries as the messages Seshboard reads from Claude Code's transcripts. Every entry is read loosely:
 * a field may be missing or of another type, and an entry may be of a kind this file doesn't know. Neither may throw;
 * the entry shows with less (a generic tool card), or not at all.
 */

type Loose = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Statuses while a tool call is still going: no result yet, as for a running turn. `blocked` waits on an approval. */
const RUNNING = new Set(['running', 'in_progress', 'pending', 'started', 'queued', 'blocked']);
/** Statuses that end a call without it having worked. */
const FAILED = new Set(['failed', 'error', 'denied', 'rejected', 'cancelled', 'canceled', 'aborted', 'timeout', 'skipped']);

/**
 * What joins the parts of the ids Vibe's messages and tool calls get. Never `:`: the transcript cuts an item's key
 * (`<uuid>:<block>`) at the first one. `~` is safe in a URL and a quoted CSS attribute value.
 */
export const ID_JOIN = '~';

/** An id part from Vibe, without the `:` the transcript would cut it at. */
const idPart = (part: string) => part.replace(/:/g, '_');

/** The id of a history entry's messages and tool calls: its turn's and its own, stable across reads. */
export const vibeItemId = (turnId: string, itemId: string) => `${idPart(turnId)}${ID_JOIN}${idPart(itemId)}`;

/** What the call's entry says beyond its name and input: the kind Vibe gave the tool, and a spawned subagent's name. */
export interface VibeToolHints {
  kind?: string | null;
  agentName?: string | null;
}

/** `mcp_<alias>.<tool>`: how Vibe 3.2.3 names an MCP server's tool in a history entry and in an approval. */
const MCP_TOOL = /^mcp_([^.]+)\.(.+)$/;

/** One of Vibe's to-dos as Claude Code's (`TodoWrite`): a cancelled one is left out, Claude Code has no such status. */
function todoItems(todos: unknown): Array<{ content: string; status: string; activeForm: string }> {
  return arr(todos)
    .map(obj)
    .flatMap((todo) => {
      const content = str(todo.content);
      const status = str(todo.status) ?? 'pending';
      return content && status !== 'cancelled' ? [{ content, status, activeForm: content }] : [];
    });
}

/**
 * A Vibe tool as Claude Code's, so it shows with the same cards. By the entry's `kind` where Vibe says it (a shell
 * call, a file read, a to-do list, a web fetch, a skill, a subagent), else by the exact name: what follows the
 * namespace's last dot (`file_system.bash` is `bash`). An MCP server's tool (`mcp_<alias>.<tool>`) takes Claude Code's
 * `mcp__<server>__<tool>`. Anything else keeps Vibe's own name, as the generic tool card. Shared by the transcript
 * (`vibeMessages`) and the permission card (`vibePermissions.ts`).
 */
export function vibeToolCard(name: string, input: Loose, hints: VibeToolHints = {}): { name: string; input: Loose } {
  const base = name.split('.').at(-1) ?? name;
  const path = str(input.file_path) ?? str(input.path) ?? str(input.filePath) ?? '';
  const kind = hints.kind ?? null;
  const is = (k: string, ...names: string[]) => kind === k || (kind === null && names.includes(base));
  if (is('shell', 'bash', 'git_bash', 'powershell')) {
    return { name: 'Bash', input: { command: str(input.command) ?? '', ...(str(input.description) ? { description: input.description } : {}) } };
  }
  if (is('file_read', 'read_file')) {
    return { name: 'Read', input: { file_path: path, ...(typeof input.offset === 'number' ? { offset: input.offset } : {}), ...(typeof input.limit === 'number' ? { limit: input.limit } : {}) } };
  }
  if (is('file_edit', 'edit')) {
    // A batch of changes in one file is Claude Code's MultiEdit.
    if (Array.isArray(input.changes)) {
      return { name: 'MultiEdit', input: { file_path: path, edits: input.changes.map(obj).map((c) => ({ old_string: str(c.old_string) ?? str(c.oldString) ?? '', new_string: str(c.new_string) ?? str(c.newString) ?? '', ...(c.replace_all === true ? { replace_all: true } : {}) })) } };
    }
    return { name: 'Edit', input: { file_path: path, old_string: str(input.old_string) ?? str(input.oldString) ?? '', new_string: str(input.new_string) ?? str(input.newString) ?? '', ...(input.replace_all === true ? { replace_all: true } : {}) } };
  }
  if (is('file_write', 'write_file')) return { name: 'Write', input: { file_path: path, content: str(input.content) ?? '' } };
  if (is('file_search', 'grep')) return { name: 'Grep', input: { pattern: str(input.pattern) ?? '', path: str(input.path) ?? '' } };
  if (is('todo', 'todo')) return { name: 'TodoWrite', input: { todos: todoItems(input.todos) } };
  if (is('web_search', 'web_search')) return { name: 'WebSearch', input: { query: str(input.query) ?? '' } };
  if (is('web_fetch', 'web_fetch')) return { name: 'WebFetch', input: { url: str(input.url) ?? '' } };
  if (is('skill', 'skill')) return { name: 'Skill', input: { skill: str(input.name) ?? '' } };
  if (is('subagent', 'task')) {
    const agent = str(input.agent) ?? str(input.agent_name);
    return { name: 'Agent', input: { description: hints.agentName ?? agent ?? '', prompt: str(input.task) ?? str(input.prompt) ?? '', ...(agent ? { subagent_type: agent } : {}) } };
  }
  if (is('user_question')) {
    const questions = arr(input.questions)
      .map(obj)
      .filter((q) => str(q.question))
      .map((q) => ({
        question: q.question,
        header: str(q.header) ?? '',
        multiSelect: q.multiSelect === true,
        options: arr(q.options)
          .map(obj)
          .flatMap((o) => (str(o.label) ? [{ label: o.label, description: str(o.description) ?? '' }] : [])),
      }));
    if (questions.length) return { name: 'AskUserQuestion', input: { questions } };
  }
  const mcp = MCP_TOOL.exec(name);
  if (mcp) return { name: `mcp__${claudeServerName(mcp[1]!)}__${mcp[2]}`, input };
  return { name, input };
}

const iso = (ms: number | null) => (ms !== null && Number.isFinite(ms) ? new Date(ms).toISOString() : undefined);

/** A `message` entry's content as blocks: its text parts in order, and a pasted image as an image (a file as a note). */
function contentBlocks(content: unknown): Array<Record<string, unknown>> {
  return arr(content).flatMap((raw): Array<Record<string, unknown>> => {
    const block = obj(raw);
    if (str(block.type) === 'text') return str(block.text)?.trim() ? [{ type: 'text', text: str(block.text)! }] : [];
    if (str(block.type) !== 'image') return [];
    const attachment = obj(block.attachment);
    const source = obj(attachment.source);
    const data = str(source.data);
    if (source.kind === 'inline' && data) return [{ type: 'image', source: { type: 'base64', media_type: str(attachment.mimeType) ?? 'image/png', data } }];
    return [{ type: 'text', text: `[Image: ${str(attachment.alias) ?? str(source.path) ?? 'image'}]` }];
  });
}

/** The text parts of a `message` entry's content, in order (for the first prompt). */
const textBlocks = (content: unknown): Array<{ type: 'text'; text: string }> =>
  arr(content)
    .map(obj)
    .filter((block) => str(block.type) === 'text' && str(block.text)?.trim())
    .map((block) => ({ type: 'text' as const, text: str(block.text)! }));

/** What later entries need of the ones before them in a session, carried from entry to entry in order. */
export interface VibeContext {
  /** The subagents spawned, by their session's id: the spawn's tool_use id, so the agent's report goes to its card. */
  spawns: Map<string, string>;
}

export const vibeContext = (): VibeContext => ({ spawns: new Map() });

/** The text a finished call shows as its result: what Vibe says of it (its own line for a to-do list, a skill, a spawn), else what it printed. */
function resultOf(kind: string | null, state: Loose): string {
  const display = obj(state.display);
  const shown = [str(display.verb), str(display.message)].filter((part) => part?.trim()).join(' ');
  const output = obj(state.output);
  switch (kind) {
    case 'todo':
    case 'skill':
    case 'subagent':
      return shown || (str(state.outputText) ?? '');
    case 'web_fetch':
      return str(output.content) ?? str(state.outputText) ?? '';
    case 'web_search': {
      const sources = arr(output.sources)
        .map(obj)
        .flatMap((source) => (str(source.url) ? [`- ${str(source.title) ?? source.url}: ${source.url}`] : []));
      return [str(output.answer), sources.length ? ['Sources:', ...sources].join('\n') : null].filter((part) => part?.trim()).join('\n\n') || (str(state.outputText) ?? '');
    }
    default:
      return str(state.outputText) ?? '';
  }
}

/** One `effect` entry as a tool call and its result. `at` null (no time on the entry): no timestamp, never `0`. */
function effectMessages(item: Loose, id: string, model: string | null, at: number | null, context: VibeContext): RawSessionMessage[] {
  const detail = obj(item.detail);
  const state = obj(item.state);
  const name = str(detail.toolName)?.trim();
  // Without a tool name the entry says nothing the transcript could show.
  if (!name) return [];
  const kind = str(detail.kind);
  const agentName = str(detail.agentName);
  const input = obj(detail.input);
  // A to-do list that was only read has no items in its input: the call's output has them.
  const card = vibeToolCard(name, kind === 'todo' && !Array.isArray(input.todos) ? { ...input, todos: obj(state.output).todos } : input, { kind, agentName });
  const { name: tool, input: toolInput } = card;
  const child = str(detail.childSessionId);
  if (kind === 'subagent' && child) context.spawns.set(child, id);
  const status = str(state.status);
  // What the call printed, then why it failed (`error.message`) or was cancelled or skipped (`reason`).
  const output = [resultOf(kind, state), str(obj(state.error).message) ?? str(state.reason)].filter((part) => part?.trim()).join('\n');
  const result =
    status === null || RUNNING.has(status)
      ? null
      : { text: output, isError: FAILED.has(status) || undefined };
  const out: RawSessionMessage[] = [
    {
      type: 'assistant',
      uuid: id,
      parent_tool_use_id: null,
      ...(iso(at) ? { timestamp: iso(at) } : {}),
      message: { role: 'assistant', ...(model ? { model } : {}), content: [{ type: 'tool_use', id, name: tool, input: toolInput }] },
    },
  ];
  if (result) {
    out.push({
      type: 'user',
      uuid: `${id}${ID_JOIN}result`,
      parent_tool_use_id: null,
      ...(iso(at) ? { timestamp: iso(at) } : {}),
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: !!result.isError, content: result.text }] },
    });
  }
  return out;
}

/** A note in the transcript, as Claude Code's own notices (`system`, with text). */
const note = (id: string, text: string, at: number | null): RawSessionMessage => ({
  type: 'system',
  uuid: id,
  parent_tool_use_id: null,
  ...(iso(at) ? { timestamp: iso(at) } : {}),
  message: { role: 'system', content: [{ type: 'text', text }] },
});

/** Notices Vibe writes for itself that say nothing to the person: a title it set, a hook starting, an entry it couldn't read. */
const QUIET_NOTICES = new Set(['session_title_updated', 'unreadable_entry', 'hook_run_started', 'hook_started', 'hook_run_completed', 'hook_completed']);

/** One entry that is not a message or a tool call: thinking, a checkpoint, a notice or a subagent's report. */
function otherMessages(item: Loose, id: string, model: string | null, at: number | null, context: VibeContext): RawSessionMessage[] {
  switch (item.type) {
    case 'reasoning': {
      if (obj(item.outcome).type === 'discarded') return [];
      const text = str(item.text)?.trim() ? str(item.text)! : arr(item.summary).filter((part): part is string => typeof part === 'string').join('\n\n');
      if (!text.trim()) return [];
      return [{ type: 'assistant', uuid: id, parent_tool_use_id: null, ...(iso(at) ? { timestamp: iso(at) } : {}), message: { role: 'assistant', ...(model ? { model } : {}), content: [{ type: 'thinking', thinking: text }] } }];
    }
    case 'checkpoint': {
      const message = str(item.message);
      // A compaction shows once it is done (the entry is written as "Compacting context" and patched), as Claude Code's.
      if (item.kind === 'compaction') return item.generationStatus === 'completed' || message === 'Context compacted' ? [{ type: 'system', uuid: id, parent_tool_use_id: null, ...(iso(at) ? { timestamp: iso(at) } : {}), message: { subtype: 'compact_boundary' } }] : [];
      // The session was moved to another folder: Vibe's own line. The rest (a summary for the model) is not for reading.
      return item.kind === 'relocation' && message ? [note(id, message, at)] : [];
    }
    case 'notice': {
      const message = str(item.message)?.trim();
      const detail = obj(item.detail);
      const kind = str(detail.kind) ?? '';
      // A hook that ended badly is worth saying; one that went well, or just started, is not.
      const hookProblem = (kind === 'hook_completed' || kind === 'hook_run_completed') && (detail.status === 'error' || detail.status === 'warning');
      if (!message || (QUIET_NOTICES.has(kind) && !hookProblem)) return [];
      return [note(id, item.level === 'error' ? `Error: ${message}` : message, at)];
    }
    case 'agent_result': {
      const child = str(item.childSessionId);
      const spawn = child ? context.spawns.get(child) : undefined;
      const outcome = str(item.outcome);
      const text = (outcome === 'completed' ? str(item.output) : [str(item.message), str(item.output)].filter((part) => part?.trim()).join('\n\n')) ?? '';
      const failed = outcome !== 'completed';
      // The agent's report goes to its own card as a later result; one whose spawn isn't known is a note.
      if (spawn) {
        return [{ type: 'user', uuid: `${id}${ID_JOIN}report`, parent_tool_use_id: null, ...(iso(at) ? { timestamp: iso(at) } : {}), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: spawn, is_error: failed, content: text || (failed ? `The agent ${outcome}` : 'The agent finished') }] } }];
      }
      const who = str(item.agentPath)?.split('/').at(-1) || 'agent';
      return text.trim() ? [note(id, `${who} ${failed ? outcome : 'finished'}: ${text}`, at)] : [];
    }
    default:
      return [];
  }
}

/**
 * A Vibe session's history (oldest first, read through the app-server) as the messages Seshboard reads from Claude
 * Code, with the session's own `model` on its replies. Pure. A prompt is a user message (with its pasted images), a
 * reply an assistant one, thinking an assistant message with a `thinking` block, and a tool call an assistant message
 * with its `tool_use` block followed by a user message with its `tool_result` (none while it runs). A compaction is
 * Claude Code's "Conversation compacted" notice, a notice or a moved session a note, and a subagent's report the
 * result of its card. An entry of a kind this file doesn't know, or a `system` message, is left out.
 * `context` carries what an entry needs of the ones before it, for a caller that reads one entry at a time.
 */
export function vibeMessages(items: readonly HistoryItem[], model: string | null = null, context: VibeContext = vibeContext()): RawSessionMessage[] {
  const out: RawSessionMessage[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const item = obj(raw);
    let id = vibeItemId(str(item.turnId) ?? 'turn', str(item.id) ?? String(out.length));
    // Two entries with the same id: each keeps its own place, the way the read found them.
    if (seen.has(id)) id = `${id}${ID_JOIN}${out.length}`;
    seen.add(id);
    const at = typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : null;
    // Vibe's history doesn't say that you stopped a turn, only which turn each entry is in.
    const turn = str(item.turnId) ? { turn: str(item.turnId)! } : {};
    if (item.type === 'message') {
      const blocks = contentBlocks(item.content);
      if (!blocks.length) continue;
      // Vibe's own `system` entries (its instructions, notices) are not something the person or the model said.
      if (item.role !== 'assistant' && item.role !== 'user') continue;
      const role = item.role;
      out.push({
        ...turn,
        type: role,
        uuid: id,
        parent_tool_use_id: null,
        ...(iso(at) ? { timestamp: iso(at) } : {}),
        message: { role, ...(role === 'assistant' && model ? { model } : {}), content: blocks },
      });
    } else if (item.type === 'effect') {
      out.push(...effectMessages(item, id, model, at, context).map((m) => ({ ...m, ...turn })));
    } else {
      out.push(...otherMessages(item, id, model, at, context).map((m) => ({ ...m, ...turn })));
    }
  }
  return out;
}

/** The first prompt's text, for a session's first prompt and title when Vibe hasn't named it. */
export function vibeFirstPrompt(items: readonly HistoryItem[]): string | undefined {
  for (const raw of items) {
    const item = obj(raw);
    if (item.type !== 'message' || item.role !== 'user') continue;
    const text = textBlocks(item.content).map((b) => b.text).join('\n').trim();
    if (text) return text;
  }
  return undefined;
}
