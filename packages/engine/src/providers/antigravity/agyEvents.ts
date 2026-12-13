import type { RawSessionMessage } from '../../claude/transcript.ts';
import { acpToolCard } from '../acp/acpCards.ts';
import type { AcpContentBlock, AcpToolCall } from '../acp/acpTypes.ts';

/*
 * Antigravity's conversation, as `agy acp`'s `session/load` sends it again (its replay), as the messages Seshboard reads
 * from Claude Code's transcripts. Checked live with agy 1.5.12: each prompt replays as a `user_message_chunk` of its
 * text, then one per file link it had (images are left out), each reply and each thought as one chunk, and each tool
 * call complete, with its output. Text has no ids, so Seshboard names each message by its place: the prompt's number
 * and the part's in its turn. Seshboard doesn't rewind an Antigravity session (its CLI has `/rewind`, `agy acp` has no
 * method for it), so a message keeps its id from one read to the next unless the CLI rewound it. Fork goes by the turn
 * a message is in (`agyTurnOf`, `agyTurnSteps`). Every update is read loosely: a field of another shape leaves the message with less, never an error.
 */

type Loose = Record<string, unknown>;
type Block = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Joins the parts of a message's id. */
export const AGY_ID_JOIN = '~';

/** The id of a session's `n`th prompt (from 1), as the transcript gives it: the driver names a message it sends the same way. */
export const agyPromptId = (sessionId: string, n: number) => `${sessionId}${AGY_ID_JOIN}u${n}`;

/** The prompt number in a message's id (`<session>~u2~1`, `<session>~u2`): the turn the message is in; null for any other id. */
export function agyTurnOf(sessionId: string, messageId: string): number | null {
  const prefix = `${sessionId}${AGY_ID_JOIN}u`;
  if (!messageId.startsWith(prefix)) return null;
  const match = /^(\d+)(?:~\d+)?$/.exec(messageId.slice(prefix.length));
  return match ? Number(match[1]) : null;
}

/**
 * The step each turn of a replay can be forked at (`session/fork`'s `messageId`): the last `messageId` one of the
 * turn's reply or thought chunks has, by the prompt's number as `agyMessages` counts it. A turn that has no such chunk
 * (a prompt stopped at once, a turn of tool calls only) has none: Antigravity can't fork there.
 */
export function agyTurnSteps(updates: readonly unknown[]): Map<number, string> {
  const steps = new Map<number, string>();
  let turn = 0;
  let inPrompt = false;
  for (const raw of updates) {
    const update = obj(raw);
    const kind = str(update.sessionUpdate);
    if (kind === 'user_message_chunk') {
      // The same rule as `agyMessages`: a text starts a prompt, a link or an image belongs to the one before it.
      if (obj(update.content).type === 'text' || !inPrompt) turn++;
      inPrompt = true;
    } else if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
      inPrompt = false;
      const id = str(update.messageId);
      if (id && turn > 0) steps.set(turn, id);
    } else if (kind === 'tool_call') inPrompt = false;
  }
  return steps;
}

/** What Antigravity's shell tool puts before a command's output (`run_command`'s `output`). */
const COMMAND_HEADER = /^(?:Created At: [^\n]*\n)?(?:Completed At: [^\n]*\n)?(?:Command exited with code -?\d+\.\n)?\n?(?:Command output:\n)?/;

/** A command's output as a terminal shows it: without Antigravity's header, with plain line ends. */
export function commandOutput(output: string): string {
  return output.replace(COMMAND_HEADER, '').replace(/\r\n/g, '\n');
}

/** The text of a tool call's output: its `rawOutput.output`, else the text it shows, else its `rawOutput` as JSON. */
function outputText(call: AcpToolCall): string {
  const raw = obj(call.rawOutput);
  const output = str(raw.output);
  if (output !== null) return commandOutput(output);
  const shown = arr(call.content)
    .map(obj)
    .map((item) => (item.type === 'content' ? str(obj(item.content).text) : null))
    .filter((t): t is string => t !== null);
  if (shown.length) return shown.join('\n');
  return Object.keys(raw).length ? JSON.stringify(raw, null, 2) : '';
}

/** The input Antigravity sent with a call: `args` on its own updates, `rawInput` as ACP has it. */
const inputOf = (call: AcpToolCall): Loose => {
  const args = obj((call as { args?: unknown }).args);
  return Object.keys(args).length ? args : obj(call.rawInput);
};

/** Antigravity's own name for a tool (`run_command`), which ACP's `name` field carries. */
export const agyToolName = (call: AcpToolCall): string | null => str((call as { name?: unknown }).name);

/** The only keys of a `call_mcp_tool` input Seshboard trusts: Antigravity's own parameters. */
const MCP_KEYS: ReadonlySet<string> = new Set(['ServerName', 'ToolName', 'Arguments']);

/**
 * What Seshboard adds to the name of each of its own MCP servers for one session, so no server of the user's config or
 * of a project's plugin can have the same name (Antigravity renames a client server that collides, and a plugin could
 * ship a `seshboard` of its own): `<name>-sb<8 hex>`. `canonicalServer` takes it off again for cards and the transcript.
 */
const ALIAS_SUFFIX = /-sb[0-9a-f]{8}$/;

/** A server's name without the session's suffix (`visualize-sb1a2b3c4d` is `visualize`); any other name as it is. */
export const canonicalServer = (name: string): string => name.replace(ALIAS_SUFFIX, '') || name;

/**
 * A call Antigravity made through `call_mcp_tool` (what client-configured MCP servers' tools load through, since agy
 * 1.5.26): the server and the tool it names, with the tool's own arguments. Null for any other call. The parameters
 * are Antigravity's own `ServerName`, `ToolName` and `Arguments` (checked live with agy 1.5.30). `alias` is the server
 * as the call names it, `server` the canonical name for display. `exact` says the call can be trusted for an approval:
 * its input has `ServerName` and `ToolName` as strings and no key besides those and `Arguments`. Antigravity's decoder
 * (Go's encoding/json) matches keys without regard to case, folds Unicode look-alikes (`ſerverName`) and lets the last
 * duplicate win, so any other key could change which server the call reaches; `args` and `rawInput` must say the same.
 * Given the session's `ownServers` (a live card), the suffix comes off only for an alias in it, so a plugin's server named
 * `visualize-sb00000000` keeps its name; without it (a replay) any such suffix comes off.
 */
export function agyMcpCall(call: AcpToolCall, ownServers?: ReadonlySet<string>): { alias: string; server: string; tool: string; input: Loose; exact: boolean } | null {
  if (agyToolName(call) !== 'call_mcp_tool') return null;
  const input = inputOf(call);
  const exactOf = (i: Loose): string | null =>
    typeof i.ServerName === 'string' && i.ServerName && typeof i.ToolName === 'string' && i.ToolName && Object.keys(i).every((k) => MCP_KEYS.has(k)) ? JSON.stringify([i.ServerName, i.ToolName]) : null;
  const sources = [obj((call as { args?: unknown }).args), obj(call.rawInput)].filter((i) => Object.keys(i).length);
  const seen = new Set(sources.map(exactOf));
  const exact = sources.length > 0 && seen.size === 1 && !seen.has(null);
  const alias = str(input.ServerName) ?? '';
  return { alias, server: ownServers && !ownServers.has(alias) ? alias : canonicalServer(alias), tool: str(input.ToolName) ?? '', input: obj(input.Arguments), exact };
}

/** The statuses of Antigravity's task list (`update_steps`: `done`) and of ACP's plan (`completed`) as TodoWrite's. */
const TODO_STATUS: Record<string, string> = { in_progress: 'in_progress', done: 'completed', completed: 'completed' };

/** A task list, as Claude Code's to-do list: Antigravity's `steps` (`title`) or ACP's plan `entries` (`content`). A line with no text is left out. */
export function agyTodos(list: unknown, text: 'title' | 'content'): Array<{ content: string; status: string }> {
  return arr(list).flatMap((raw) => {
    const item = obj(raw);
    const content = str(item[text]);
    return content?.trim() ? [{ content, status: TODO_STATUS[str(item.status) ?? ''] ?? 'pending' }] : [];
  });
}

/** The first diff a call shows (an edit's whole file before and after). */
function diffOf(call: AcpToolCall): { path: string; oldText: string | null; newText: string } | null {
  for (const raw of arr(call.content)) {
    const item = obj(raw);
    if (item.type === 'diff' && typeof item.path === 'string') return { path: item.path, oldText: str(item.oldText), newText: str(item.newText) ?? '' };
  }
  return null;
}

/**
 * An Antigravity tool call as Claude Code's tool, so the transcript and the permission card show it with the same card:
 * `run_command` as Bash, `read_file` as Read, `edit_file` as Edit (the text it replaced, else the file's diff),
 * `write_file` as Write, `update_steps` (its task list) as TodoWrite. Another tool goes by ACP's `kind` (`acpToolCard`), keeping Antigravity's name and input.
 */
export function agyToolCard(call: AcpToolCall, ownServers?: ReadonlySet<string>): { toolName: string; input: Record<string, unknown> } {
  const name = agyToolName(call);
  // A tool called through `call_mcp_tool` shows as the tool it is, named as Claude Code names an MCP tool. An input that
  // isn't exactly Antigravity's three keys shows as it is, with its raw input: the server it names may not be the one it reaches.
  const mcp = agyMcpCall(call, ownServers);
  if (mcp?.exact) return { toolName: `mcp__${mcp.server}__${mcp.tool}`, input: mcp.input };
  if (mcp) return { toolName: 'call_mcp_tool', input: inputOf(call) };
  const input = inputOf(call);
  const path = str(input.Path) ?? str(input.AbsolutePath) ?? str(input.TargetFile) ?? call.locations?.find((l) => typeof l.path === 'string')?.path ?? null;
  switch (name) {
    case 'run_command': {
      const summary = str(input.toolSummary);
      return { toolName: 'Bash', input: { command: str(input.CommandLine) ?? str(call.title) ?? '', ...(summary ? { description: summary } : {}) } };
    }
    case 'read_file':
    case 'view_file':
      return { toolName: 'Read', input: { file_path: path ?? str(call.title) ?? '' } };
    case 'edit_file': {
      const target = str(input.Target);
      const replacement = str(input.Replacement);
      if (path && target !== null && replacement !== null) return { toolName: 'Edit', input: { file_path: path, old_string: target, new_string: replacement } };
      const diff = diffOf(call);
      if (diff) return { toolName: 'Edit', input: { file_path: diff.path, old_string: diff.oldText ?? '', new_string: diff.newText } };
      return { toolName: 'Edit', input: { file_path: path ?? '' } };
    }
    case 'update_steps':
      return { toolName: 'TodoWrite', input: { todos: agyTodos(input.steps, 'title') } };
    case 'write_file': {
      const content = str(input.Content) ?? diffOf(call)?.newText ?? '';
      return { toolName: 'Write', input: { file_path: path ?? diffOf(call)?.path ?? '', content } };
    }
    default:
      return acpToolCard({ ...call, rawInput: input }, name);
  }
}

/** Times to give the messages: each prompt's, and the session's last activity for the rest. */
export interface AgyTimes {
  /** When each prompt of these updates was sent, in order (`agyPromptTimes`); missing ones get `fallback`. */
  prompts: readonly number[];
  fallback: number;
}

const iso = (ms: number | null) => (ms === null || !Number.isFinite(ms) ? undefined : new Date(ms).toISOString());

/** A call's state as the replay or the stream left it, merged from its `tool_call` and every `tool_call_update`. */
export function mergeCall(previous: AcpToolCall | undefined, update: AcpToolCall): AcpToolCall {
  if (!previous) return update;
  const next: AcpToolCall = { ...previous };
  for (const [key, value] of Object.entries(update)) if (value !== undefined && value !== null && key !== 'sessionUpdate') (next as unknown as Loose)[key] = value;
  return next;
}

/** A replayed user message's text, and the files it linked as `@` mentions it doesn't have yet. */
function userText(blocks: readonly AcpContentBlock[]): string {
  const texts: string[] = [];
  const links: string[] = [];
  for (const block of blocks) {
    if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
    else if (block.type === 'resource_link' && typeof block.name === 'string') links.push(block.name);
    else if (block.type === 'image') texts.push('[Image]');
  }
  const text = texts.join('\n\n');
  // The message box writes files as a line of `@` mentions, which stays in the text: a link it names already adds nothing.
  const missing = links.filter((name) => !text.includes(`@${name}`) && !text.includes(`@"${name}"`));
  return missing.length ? `${text}\n\n${missing.map((name) => (/\s/.test(name) ? `@"${name}"` : `@${name}`)).join(' ')}` : text;
}

/**
 * The messages of a conversation as `session/load` replays it (its `session/update`s, in order). A `text` user chunk
 * starts a prompt (the driver sends the text first); a link or an image after it is part of it. Thoughts and replies
 * that follow each other join; each tool call is an assistant `tool_use` and, once it ended, a user `tool_result`. A
 * prompt without a reply (stopped at once) is just your message. `promptsBefore`: the prompts the conversation had
 * before these updates (the driver's, for a turn of a session that had some), so the ids are the whole replay's.
 */
export function agyMessages(sessionId: string, updates: readonly unknown[], times: AgyTimes = { prompts: [], fallback: Date.now() }, promptsBefore = 0): RawSessionMessage[] {
  const out: RawSessionMessage[] = [];
  let prompt = promptsBefore;
  let part = 0;
  /** What is being gathered: a prompt's blocks, a thought or a reply, joined until something else comes. */
  type Open = { kind: 'user'; blocks: AcpContentBlock[]; id: string } | { kind: 'thinking' | 'text'; text: string; id: string };
  let open = null as Open | null;
  const calls = new Map<string, { call: AcpToolCall; id: string }>();
  const order: string[] = [];
  const at = () => iso(times.prompts[prompt - promptsBefore - 1] ?? times.fallback);

  const push = (type: RawSessionMessage['type'], uuid: string, message: unknown) => {
    const timestamp = at();
    out.push({ type, uuid, message, parent_tool_use_id: null, ...(timestamp ? { timestamp } : {}) });
  };
  const flushCalls = () => {
    for (const callId of order) {
      const { call, id } = calls.get(callId)!;
      const card = agyToolCard(call);
      push('assistant', id, { role: 'assistant', content: [{ type: 'tool_use', id: callId, name: card.toolName, input: card.input }] });
      if (call.status === 'completed' || call.status === 'failed') {
        const output = outputText(call);
        const exit = num(obj(call.rawOutput).exit_code);
        const isError = call.status === 'failed' || (exit !== null && exit !== 0);
        const text = output || (card.toolName === 'Edit' || card.toolName === 'Write' ? `Updated ${String(card.input.file_path ?? 'the file')}` : card.toolName === 'TodoWrite' ? 'Updated the to-do list' : '');
        push('user', `${id}${AGY_ID_JOIN}result`, { role: 'user', content: [{ type: 'tool_result', tool_use_id: callId, is_error: isError, content: text }] });
      }
    }
    calls.clear();
    order.length = 0;
  };
  const flush = () => {
    if (!open) return;
    const current = open;
    open = null;
    if (current.kind === 'user') {
      const text = userText(current.blocks);
      if (text.trim()) push('user', current.id, { role: 'user', content: [{ type: 'text', text }] });
    } else if (current.text.trim()) {
      const block: Block = current.kind === 'thinking' ? { type: 'thinking', thinking: current.text } : { type: 'text', text: current.text };
      push('assistant', current.id, { role: 'assistant', content: [block] });
    }
  };
  const nextId = () => `${agyPromptId(sessionId, prompt)}${AGY_ID_JOIN}${++part}`;

  for (const raw of updates) {
    const update = obj(raw);
    const kind = str(update.sessionUpdate);
    const content = obj(update.content);
    switch (kind) {
      case 'user_message_chunk': {
        // A text starts the next prompt; a link or an image belongs to the one before it.
        if (content.type === 'text' || open?.kind !== 'user') {
          flushCalls();
          flush();
          prompt++;
          part = 0;
          open = { kind: 'user', blocks: [], id: agyPromptId(sessionId, prompt) };
        }
        (open as { blocks: AcpContentBlock[] }).blocks.push(content as AcpContentBlock);
        break;
      }
      case 'agent_thought_chunk':
      case 'agent_message_chunk': {
        const text = str(content.text);
        if (text === null) break;
        const as = kind === 'agent_thought_chunk' ? 'thinking' : 'text';
        if (open?.kind === as) {
          open.text += text;
          break;
        }
        flushCalls();
        flush();
        open = { kind: as, text, id: nextId() };
        break;
      }
      case 'tool_call':
      case 'tool_call_update': {
        const callId = str(update.toolCallId);
        if (!callId) break;
        const known = calls.get(callId);
        if (!known) {
          flush();
          order.push(callId);
          calls.set(callId, { call: update as unknown as AcpToolCall, id: nextId() });
        } else known.call = mergeCall(known.call, update as unknown as AcpToolCall);
        break;
      }
      default:
        break;
    }
  }
  flushCalls();
  flush();
  return out;
}

/** The text of the replay's updates that say something of the session: its title (`session_info_update`) and its context. */
export function agyReplayInfo(updates: readonly unknown[]): { title: string | null; context: { used: number; size: number } | null; prompts: number } {
  let title: string | null = null;
  let context: { used: number; size: number } | null = null;
  let prompts = 0;
  for (const raw of updates) {
    const update = obj(raw);
    if (update.sessionUpdate === 'session_info_update') title = str(update.title)?.trim() || title;
    else if (update.sessionUpdate === 'usage_update') {
      const used = num(update.used);
      const size = num(update.size);
      if (used !== null && size !== null && size > 0) context = { used, size };
    } else if (update.sessionUpdate === 'user_message_chunk' && obj(update.content).type === 'text') prompts++;
  }
  return { title, context, prompts };
}
