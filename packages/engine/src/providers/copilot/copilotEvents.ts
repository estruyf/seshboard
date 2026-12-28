import { claudeServerName } from '@seshboard/protocol';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import { SKIPPED_ANSWERS } from './copilotPermissions.ts';

/**
 * One line of Copilot CLI's `events.jsonl`. The records have the shape of the Copilot SDK's `SessionEvent`; only the
 * fields read here are typed, since the file is undocumented and every field may be missing.
 */
export interface CopilotEvent {
  type: string;
  id?: string;
  timestamp?: string;
  parentId?: string | null;
  /** Set on a subagent's events (not on its `assistant.reasoning`, which has no `parentToolCallId`). */
  agentId?: string;
  data?: Record<string, unknown>;
}

/** Parses `events.jsonl`, skipping lines that aren't JSON (a line still being written). */
export function parseEvents(text: string): CopilotEvent[] {
  const events: CopilotEvent[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line) as CopilotEvent;
      if (event && typeof event.type === 'string') events.push(event);
    } catch {
      // A partly written last line, or a format change: leave it out.
    }
  }
  return events;
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * What the user typed. Copilot's VS Code client wraps the request in context (`<reminder>`, `<attachments>`) and keeps
 * the request itself in `<userRequest>`.
 */
export function userText(content: string): string {
  const request = /<userRequest>\s*([\s\S]*?)\s*<\/userRequest>/.exec(content);
  if (request) return request[1]!;
  return content.replace(/\s*<reminder>[\s\S]*?<\/reminder>\s*/g, '\n').replace(/\s*<attachments>[\s\S]*?<\/attachments>\s*/g, '\n').trim();
}

/** The tool Copilot ends an autopilot turn with, its reply in `summary`. */
const REPLY_TOOL = 'task_complete';

/**
 * Copilot's tools that only report to Copilot's own UI, not work done: left out of the transcript. In autopilot,
 * `task_complete` carries the turn's reply in its `summary` (the message itself is often empty): that shows as text.
 */
const HIDDEN_TOOLS = new Set(['report_intent', REPLY_TOOL]);
export const isHiddenTool = (name: string) => HIDDEN_TOOLS.has(name);

/**
 * Copilot's tools with a Claude Code counterpart, renamed (and their input reshaped) so the transcript shows them with
 * the same cards: the command of a shell call, the diff of an edit, the file of a read.
 */
export function claudeTool(name: string, args: unknown, request?: { mcpServerName?: unknown; mcpToolName?: unknown; intentionSummary?: unknown }): { name: string; input: Record<string, unknown> } {
  const a = obj(args);
  // An MCP server's tool takes Claude Code's name for it, so it reads the same (and a visual draws, `mcp__visualize__…`).
  const server = str(request?.mcpServerName);
  const tool = str(request?.mcpToolName);
  if (server && tool) return { name: `mcp__${claudeServerName(server)}__${tool}`, input: a };
  const path = str(a.path);
  switch (name) {
    case 'bash':
    case 'powershell':
      return { name: 'Bash', input: { command: str(a.command) ?? '', ...(str(a.description) ? { description: a.description } : {}) } };
    case 'view':
    case 'show_file':
      return { name: 'Read', input: { file_path: path ?? '' } };
    case 'edit':
      return { name: 'Edit', input: { file_path: path ?? '', old_string: str(a.old_str) ?? '', new_string: str(a.new_str) ?? '' } };
    case 'create':
      return { name: 'Write', input: { file_path: path ?? '', content: str(a.file_text) ?? '' } };
    case 'grep':
    case 'rg':
      return { name: 'Grep', input: { pattern: str(a.pattern) ?? '', ...(path ? { path } : {}), ...(str(a.glob) ? { glob: a.glob } : {}) } };
    case 'glob':
      return { name: 'Glob', input: { pattern: str(a.pattern) ?? '', ...(path ? { path } : {}) } };
    case 'web_fetch':
      return { name: 'WebFetch', input: { url: str(a.url) ?? '' } };
    case 'task':
      return { name: 'Agent', input: { description: str(a.description) ?? str(a.name) ?? '', prompt: str(a.prompt) ?? '', ...(str(a.agent_type) ? { subagent_type: a.agent_type } : {}) } };
    case 'update_todo':
      return { name: 'TodoWrite', input: { todos: Array.isArray(a.todos) ? a.todos : [] } };
    case 'skill':
      return { name: 'Skill', input: { skill: str(a.skill) ?? '' } };
    case 'ask_user': {
      const options = (Array.isArray(a.choices) ? a.choices : []).flatMap((c) => (str(c) ? [{ label: c, description: '' }] : []));
      return { name: 'AskUserQuestion', input: { questions: [{ question: str(a.question) ?? '', header: '', multiSelect: false, options }] } };
    }
    case 'exit_plan_mode':
      return { name: 'ExitPlanMode', input: { plan: str(a.summary) ?? '' } };
    default: {
      // A custom tool (apply_patch) takes its input as one string.
      const input = typeof args === 'string' ? { input: args } : a;
      // Copilot's own line for the call ("Waiting up to 15 seconds for command output") comes first: its row shows the first text.
      const intent = str(request?.intentionSummary);
      return { name, input: intent ? { intentionSummary: intent, ...input } : input };
    }
  }
}

/** Copilot's note after a shell command's output, for the model: not part of the output. */
const SHELL_FOOTER = /\n?<shellId: [^>]*>\s*$/;

/** A tool's output as text: what Copilot showed, else what the model got, else the error. */
function resultText(data: Record<string, unknown>): string {
  const result = obj(data.result);
  const error = obj(data.error);
  return (str(result.detailedContent) ?? str(result.content) ?? str(error.message) ?? '').replace(SHELL_FOOTER, '');
}

/**
 * Copilot's answer to `ask_user` ("User selected: Hello") as Claude Code writes AskUserQuestion's (`"question"="answer"`),
 * so the transcript shows the question with what you picked.
 */
export function questionResult(question: string, text: string): string {
  return `User has answered your questions: "${question}"="${answerOf(text)}".`;
}

/** What was answered, without Copilot's "User selected:" in front. */
const answerOf = (text: string) => text.replace(/^User [^:\n]*:\s*/, '').trim();

/**
 * Turns Copilot events into the messages Seshboard reads from Claude Code's transcripts, one event at a time: the same
 * for a session read from disk and one running here. User prompts and replies become text, tool requests `tool_use`
 * blocks, and tool results `tool_result` blocks. Subagents' own steps (events with a `parentToolCallId`) are left
 * out, like a Claude Code subagent's are from the main conversation.
 */
export class CopilotConverter {
  /** Calls of hidden tools, whose results are left out too. */
  private readonly hidden = new Set<string>();
  /** `ask_user` calls by id, with their question, whose results are reshaped as AskUserQuestion's. */
  private readonly questions = new Map<string, string>();
  /**
   * Calls not shown yet, by id. Copilot names an MCP call's App (`ui://`) only when it starts: a call shows once it
   * starts, and one with an app once it ends, with its result, as a message sent stays as it was. A plan
   * (`exit_plan_mode`) shows once it ends too: live, with the whole plan Copilot asked about, which its file doesn't keep.
   */
  private readonly held = new Map<string, { message: RawSessionMessage; block: Record<string, unknown>; server: string; page: string | null; plan?: true }>();
  /**
   * Model calls (`apiCallId`) whose thinking shows twice otherwise: Copilot fills `reasoningText` of the message on only
   * about half its replies, and sends the whole thinking live as `assistant.reasoning`. Whichever comes first shows;
   * the other leaves it out.
   */
  private readonly reasoned = new Set<string>();
  private readonly spoken = new Set<string>();
  /** The same for an event with no `apiCallId`: the thinking's own text tells the two apart. */
  private readonly thoughts = new Set<string>();
  /**
   * The bytes of `session.binary_asset` events by `assetId`. Copilot saves an image attached to a message once, as one
   * of these, and the message's blob names it instead of carrying the data.
   */
  private readonly assets = new Map<string, string>();
  private count = 0;

  /**
   * `agent`: the tool call that started a subagent: only its own steps are converted (as its own conversation), and
   * the main conversation's are left out. Without it, the other way round.
   */
  constructor(private readonly agent: string | null = null) {}

  /**
   * The images attached to a user message, as image blocks: a blob with its data inline (live), or by `assetId` (saved).
   * An image whose bytes Copilot left out shows as its name.
   */
  private images(attachments: unknown): Array<Record<string, unknown>> {
    if (!Array.isArray(attachments)) return [];
    return attachments.flatMap((item): Array<Record<string, unknown>> => {
      const a = obj(item);
      const mediaType = str(a.mimeType);
      if (a.type !== 'blob' || !mediaType?.startsWith('image/')) return [];
      const asset = str(a.assetId);
      const data = str(a.data) ?? (asset ? this.assets.get(asset) : undefined);
      if (data) return [{ type: 'image', source: { type: 'base64', media_type: mediaType, data } }];
      return [{ type: 'text', text: `[Image: ${str(a.displayName) ?? 'image'}]` }];
    });
  }

  /** You stopped the turn, and the notice is written: Copilot can write two `abort`s for one stop. */
  private stopped = false;

  /** The messages one event makes (none for most). */
  push(event: CopilotEvent): RawSessionMessage[] {
    const index = this.count++;
    const data = obj(event.data);
    const uuid = event.id ?? `copilot-${index}`;
    const base = { uuid, parent_tool_use_id: null, ...(event.timestamp ? { timestamp: event.timestamp } : {}) };
    if (event.type === 'session.binary_asset') {
      // Kept whoever's message it is: a subagent's conversation may name an asset the main one saved, and the other way round.
      const asset = str(data.assetId);
      const bytes = str(data.data);
      if (asset && bytes) this.assets.set(asset, bytes);
      return [];
    }
    const parent = str(data.parentToolCallId);
    if (this.agent ? parent !== this.agent : parent) return [];
    if (event.type === 'user.message' || event.type === 'assistant.message') this.stopped = false;
    switch (event.type) {
      case 'user.message': {
        const text = userText(str(data.content) ?? '');
        // Images go first, as Claude Code's own messages have them (`SessionHost.push`).
        const content = [...this.images(data.attachments), ...(text ? [{ type: 'text', text }] : [])];
        return content.length ? [{ ...base, type: 'user', message: { role: 'user', content } }] : [];
      }
      case 'assistant.reasoning': {
        // The complete thinking, live only: Copilot doesn't save it. It has no `parentToolCallId`, so a subagent's is told apart by `agentId`.
        const thinking = str(data.content);
        const call = str(data.apiCallId);
        // shortcut: it comes after the message of its call, so it shows below that message's text; hold the message if that matters.
        if (!thinking?.trim() || this.agent || event.agentId || (call ? this.spoken.has(call) : this.thoughts.has(thinking.trim()))) return [];
        if (call) this.reasoned.add(call);
        else this.thoughts.add(thinking.trim());
        return [{ ...base, type: 'assistant', message: { role: 'assistant', model: str(data.model) ?? undefined, content: [{ type: 'thinking', thinking }] } }];
      }
      case 'assistant.message': {
        const content: unknown[] = [];
        const reasoning = str(data.reasoningText);
        const call = str(data.apiCallId);
        if (reasoning?.trim() && !(call ? this.reasoned.has(call) : this.thoughts.has(reasoning.trim()))) {
          content.push({ type: 'thinking', thinking: reasoning });
          if (call) this.spoken.add(call);
          else this.thoughts.add(reasoning.trim());
        }
        const text = str(data.content);
        if (text?.trim()) content.push({ type: 'text', text });
        for (const request of Array.isArray(data.toolRequests) ? data.toolRequests : []) {
          const r = obj(request);
          const id = str(r.toolCallId) ?? '';
          const name = str(r.name) ?? 'unknown';
          if (isHiddenTool(name)) {
            this.hidden.add(id);
            const summary = name === REPLY_TOOL ? str(obj(r.arguments).summary) : null;
            if (summary?.trim() && summary.trim() !== text?.trim()) content.push({ type: 'text', text: summary });
            continue;
          }
          const tool = claudeTool(name, r.arguments, r);
          if (name === 'ask_user') this.questions.set(id, str(obj(r.arguments).question) ?? '');
          const block = { type: 'tool_use', id, name: tool.name, input: tool.input };
          const server = str(r.mcpServerName);
          if (name === 'exit_plan_mode') {
            this.held.set(id, { message: { ...base, uuid: `${uuid}-${id}`, type: 'assistant', message: { role: 'assistant', model: str(data.model) ?? undefined, content: [block] } }, block, server: '', page: null, plan: true });
            continue;
          }
          if (server) {
            this.held.set(id, { message: { ...base, uuid: `${uuid}-${id}`, type: 'assistant', message: { role: 'assistant', model: str(data.model) ?? undefined, content: [block] } }, block, server, page: null });
            continue;
          }
          content.push(block);
        }
        return content.length ? [{ ...base, type: 'assistant', message: { role: 'assistant', model: str(data.model) ?? undefined, content } }] : [];
      }
      case 'tool.execution_start': {
        const id = str(data.toolCallId) ?? '';
        const call = this.held.get(id);
        if (!call || call.plan) return [];
        const page = str(obj(obj(obj(data.toolDescription)._meta).ui).resourceUri);
        if (page?.startsWith('ui://')) {
          call.page = page;
          return [];
        }
        this.held.delete(id);
        return [call.message];
      }
      case 'exit_plan_mode.requested': {
        // Live only: the whole plan, in place of the summary its call has. It is kept as a note, for a read.
        const plan = str(data.planContent);
        const call = [...this.held.values()].findLast((c) => c.plan);
        if (plan?.trim() && call) {
          call.block.input = { plan };
          call.message.replaces = true;
        }
        return [];
      }
      case 'session.idle':
      case 'session.error':
      case 'session.shutdown':
      case 'session.resume':
        // A call that never started or ended (declined, stopped) still shows, where it was made. Idle isn't written to
        // disk, so a stop, a shutdown and a resume end them too.
        return this.flush();
      case 'abort':
        // You stopped it: the notice Claude Code writes, so your next message begins a turn of its own.
        if (this.stopped) return this.flush();
        this.stopped = true;
        return [...this.flush(), { ...base, type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }];
      case 'session.compaction_complete':
        // Claude Code's note for it. A compaction that failed changed nothing: no note.
        return data.success === false ? [] : [{ ...base, type: 'system', message: { subtype: 'compact_boundary' } }];
      case 'session.warning': {
        // Copilot's own warning for the timeline (a model's rate limit, a policy): a notice, as Claude Code's are.
        const text = str(data.message)?.trim();
        return text ? [{ ...base, type: 'system', message: { role: 'system', content: [{ type: 'text', text }] } }] : [];
      }
      case 'tool.execution_complete': {
        const id = str(data.toolCallId) ?? '';
        if (this.hidden.has(id)) return [];
        const call = this.held.get(id);
        this.held.delete(id);
        if (call?.page) call.block.app = { server: call.server, resourceUri: call.page, callId: id, result: callToolResult(data) };
        const question = this.questions.get(id);
        // Skipped (or stopped) shows as Claude Code's does: not answered, with why.
        const skipped = question !== undefined && SKIPPED_ANSWERS.has(answerOf(resultText(data)));
        const text = skipped ? answerOf(resultText(data)) : question !== undefined && data.success !== false ? questionResult(question, resultText(data)) : resultText(data);
        const content = [{ type: 'tool_result', tool_use_id: id, is_error: data.success === false || skipped, content: text }];
        return [...(call ? [call.message] : []), { ...base, type: 'user', message: { role: 'user', content } }];
      }
      default:
        return [];
    }
  }

  /**
   * The MCP calls still held, as they are (the end of what was read, or a turn that ended without them). At the end of
   * a read, a call with a page still runs: it is left out, and shows once it ends, with its page (shown now, the call
   * with its page would be taken for one the transcript has, or show twice).
   */
  flush(endOfRead = false): RawSessionMessage[] {
    const calls = [...this.held.values()].filter((call) => !(endOfRead && call.page)).map((call) => call.message);
    this.held.clear();
    return calls;
  }
}

/** An MCP call's result as the server returned it (MCP's `CallToolResult`), for its app. */
function callToolResult(data: Record<string, unknown>): Record<string, unknown> {
  const result = obj(data.result);
  return {
    content: Array.isArray(result.contents) ? result.contents : [{ type: 'text', text: str(result.content) ?? '' }],
    ...(result.structuredContent !== undefined ? { structuredContent: result.structuredContent } : {}),
    ...(result.mcpResultMeta !== undefined ? { _meta: result.mcpResultMeta } : {}),
    ...(data.success === false ? { isError: true } : {}),
  };
}

/** A whole session's events as transcript messages (`CopilotConverter`). */
export function copilotMessages(events: readonly CopilotEvent[]): RawSessionMessage[] {
  const converter = new CopilotConverter();
  return [...events.flatMap((event) => converter.push(event)), ...converter.flush(true)];
}

/**
 * A subagent's own conversation, by the tool call that started it (`task`, shown as Agent): its steps, and its name
 * from `subagent.started`. Its own subagents' steps are left out, as the main conversation leaves out its.
 */
export function copilotSubagent(events: readonly CopilotEvent[], toolCallId: string): { agentType: string | null; messages: RawSessionMessage[] } {
  const converter = new CopilotConverter(toolCallId);
  const started = events.find((e) => e.type === 'subagent.started' && e.data?.toolCallId === toolCallId)?.data ?? {};
  const agentType = str(started.agentDisplayName) ?? str(started.agentName) ?? str(started.agentType);
  return { agentType, messages: [...events.flatMap((event) => converter.push(event)), ...converter.flush(true)] };
}

/** Events that mean the session did something, for its last activity (not a resume or a shutdown). */
export const ACTIVITY_EVENTS = new Set(['user.message', 'assistant.message', 'tool.execution_complete']);
