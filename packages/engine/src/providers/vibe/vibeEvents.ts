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

/**
 * A Vibe tool as Claude Code's, by its exact name: what follows the namespace's last dot (`file_system.bash` is
 * `bash`). Anything else keeps Vibe's own name, as the generic tool card. Shared by the transcript (`vibeMessages`)
 * and the permission card (`vibePermissions.ts`).
 */
export function vibeToolCard(name: string, input: Loose): { name: string; input: Loose } {
  const base = name.split('.').at(-1) ?? name;
  const path = str(input.file_path) ?? str(input.path) ?? str(input.filePath) ?? '';
  switch (base) {
    case 'bash':
    case 'git_bash':
    case 'powershell':
      return { name: 'Bash', input: { command: str(input.command) ?? '' } };
    case 'read_file':
      return { name: 'Read', input: { file_path: path } };
    case 'edit':
      return { name: 'Edit', input: { file_path: path, old_string: str(input.old_string) ?? str(input.oldString) ?? '', new_string: str(input.new_string) ?? str(input.newString) ?? '' } };
    case 'write_file':
      return { name: 'Write', input: { file_path: path, content: str(input.content) ?? '' } };
    case 'grep':
      return { name: 'Grep', input: { pattern: str(input.pattern) ?? '', path: str(input.path) ?? '' } };
    default:
      return { name, input };
  }
}

const iso = (ms: number | null) => (ms !== null && Number.isFinite(ms) ? new Date(ms).toISOString() : undefined);

/** A `message` entry's text blocks: the text parts it has, in order. */
function textBlocks(content: unknown): Array<{ type: 'text'; text: string }> {
  return arr(content)
    .map(obj)
    .filter((block) => str(block.type) === 'text')
    .map((block) => ({ type: 'text' as const, text: str(block.text) ?? '' }))
    .filter((block) => block.text.trim().length > 0);
}

/** One `effect` entry as a tool call and its result. `at` null (no time on the entry): no timestamp, never `0`. */
function effectMessages(item: Loose, id: string, model: string | null, at: number | null): RawSessionMessage[] {
  const detail = obj(item.detail);
  const state = obj(item.state);
  const name = str(detail.toolName)?.trim();
  // Without a tool name the entry says nothing the transcript could show.
  if (!name) return [];
  const input = obj(detail.input);
  const { name: tool, input: toolInput } = vibeToolCard(name, input);
  const status = str(state.status);
  // What the call printed, then why it failed (`error.message`) or was cancelled or skipped (`reason`).
  const output = [str(state.outputText), str(obj(state.error).message) ?? str(state.reason)].filter((part) => part?.trim()).join('\n');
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

/**
 * A Vibe session's history (oldest first, read through the app-server) as the messages Seshboard reads from Claude
 * Code, with the session's own `model` on its replies. Pure. A prompt is a user message, a reply an assistant one,
 * and a tool call an assistant message with its `tool_use` block followed by a user message with its `tool_result`
 * (none while it runs). An entry of a kind this file doesn't know, or a `system` message, is left out.
 */
export function vibeMessages(items: readonly HistoryItem[], model: string | null = null): RawSessionMessage[] {
  const out: RawSessionMessage[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const item = obj(raw);
    let id = vibeItemId(str(item.turnId) ?? 'turn', str(item.id) ?? String(out.length));
    // Two entries with the same id: each keeps its own place, the way the read found them.
    if (seen.has(id)) id = `${id}${ID_JOIN}${out.length}`;
    seen.add(id);
    const at = typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : null;
    if (item.type === 'message') {
      const blocks = textBlocks(item.content);
      if (!blocks.length) continue;
      // Vibe's own `system` entries (its instructions, notices) are not something the person or the model said.
      if (item.role !== 'assistant' && item.role !== 'user') continue;
      const role = item.role;
      out.push({
        type: role,
        uuid: id,
        parent_tool_use_id: null,
        ...(iso(at) ? { timestamp: iso(at) } : {}),
        message: { role, ...(role === 'assistant' && model ? { model } : {}), content: blocks },
      });
    } else if (item.type === 'effect') {
      out.push(...effectMessages(item, id, model, at));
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
