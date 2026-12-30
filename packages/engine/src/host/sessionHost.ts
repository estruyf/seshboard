import { randomUUID, type UUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { CanUseTool, HookCallback, ModelInfo, OnElicitation, Options, PermissionUpdate, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { BROWSER_SERVER, BROWSER_TOOL_NAMES, cacheTtlOf, liveStepOf, ORCHESTRATOR_SERVER, ORCHESTRATOR_TOOL_NAMES, SESHBOARD_TOOL_NAMES, SESSIONS_SERVER, SKIM_MARKS_PROMPT, withoutContext, type CacheTtl } from '@seshboard/protocol';
import type {
  Effort,
  HostState,
  ImageAttachment,
  LogLevel,
  ModelOption,
  PermissionMode,
  Capabilities,
  PluginInfo,
  RewindResult,
  ContextUsage,
  SessionHostInfo,
  SlashCommand,
  StreamDelta,
  ClaudeWorktreeRequest,
} from '@seshboard/protocol';
import type { RawSessionMessage } from '../claude/transcript.ts';
import { pluginsFromInit, readCapabilities } from './capabilities.ts';
import { apiRetryOf, refusalOf, supersededBy } from './apiRetry.ts';
import { systemNoticeOf } from './systemNotice.ts';
import { commandEcho } from './commandEcho.ts';
import { FAST_CREDITS_NOTIFICATION, FAST_CREDITS_OUT, fastModeReport } from './fastMode.ts';
import { isReadOnlyTool, READ_ONLY_STEP_REASON, refusalFor } from './sideQuestions.ts';
import { InputQueue } from './inputQueue.ts';
import { sessionFolder } from './sessionFolder.ts';
import { canGetReply, heldRequest, midTurnReplyOf, REPLIES_TO_HELD, REPLIES_TO_SENT, type HeldMessage, type MidTurnChange } from './midTurnReplies.ts';
import { controlRequest, modsBridge } from './modsBridge.ts';
import { ModsSurface, type ModsEvents } from './modsSurface.ts';
import { summarise, type StoredUpNext } from './upNextStore.ts';
import { limitStop, type LimitStop, type RateLimitUpdate } from '../usageLimit/usageLimit.ts';
import { isSignInError } from '../signIn/signInError.ts';
import type { McpStdioServer } from '../providers/provider.ts';
import { applyTaskMessage, endWorkflows } from './workflowRuns.ts';
import { SDK_DELIVERY } from './sdkDelivery.ts';
import { declineElicitation } from './elicitation.ts';

/** The calls Claude Code can send to the background (Ctrl+B): a command and an agent. */
const BACKGROUNDABLE_TOOLS: ReadonlySet<string> = new Set(['Bash', 'Task', 'Agent']);

/** Starts the Claude Code process for a host. Real hosts use the SDK's `query()` (or a pre-warmed one). */
export type StartQuery = (args: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => Query | Promise<Query>;

/** A Claude Code that hangs doesn't keep the Access panel waiting for its answer. */
const FOLDERS_TIMEOUT_MS = 10_000;

export interface HostEvents {
  info(info: SessionHostInfo): void;
  stream(delta: StreamDelta): void;
  /**
   * Complete messages as they happen, for the live transcript (same uuids as the file). `held`: Claude Code doesn't
   * have it yet (a new session's first message while Auto chooses), so the file won't either for a while.
   */
  messages(sessionId: string, messages: RawSessionMessage[], held?: boolean): void;
  /**
   * A line Claude Code didn't write to the transcript (a refusal moved the session to another model): it stays in the
   * conversation as long as the engine runs, in place, however often the file reloads.
   */
  notice?(sessionId: string, message: RawSessionMessage): void;
  /** Claude Code took these messages back (the refused leg of a turn): the live transcript drops them. */
  retract?(sessionId: string, uuids: string[]): void;
  log(level: LogLevel, message: string): void;
  /** Plan usage probably changed (a turn finished, or Claude Code reported a rate-limit update). */
  usageHint?(): void;
  /** Claude Code is up: from now on it can say what its permission rules are. */
  started?(): void;
  /** Claude Code's rate-limit update during a turn of this session (`rate_limit_event`), for the plan % history. */
  rateLimit?(sessionId: string, info: { rateLimitType?: string; utilization?: number; resetsAt?: number }): void;
  /** Commands already listed for this folder, for a message sent before this session has listed its own. */
  knownCommands?(): readonly SlashCommand[];
  /** The command list changed while running (a skill was added or removed), so lists cached for the profile are stale. */
  commandsChanged?(): void;
  /** Up next changed: the whole list with its images, to keep it when the app quits or the session stops. */
  queue?(sessionId: string, messages: StoredUpNext[]): void;
  /** Answer while working: Claude was asked to answer a message while its turn runs, answered it, or won't any more. */
  midTurn?(sessionId: string, change: MidTurnChange): void;
  /**
   * Claude's turn ended (its `result`): finished, or stopped with an error, with Claude Code's message. `stopped`: you
   * stopped it (Stop); `superseded`: Send now stopped it to send a message, so another turn follows at once.
   */
  turnEnded?(sessionId: string, outcome: TurnOutcome): void;
  /** A usage limit stopped Claude's turn (called before the session goes idle, so the queue already waits). */
  limitHit?(sessionId: string, stop: LimitStop): void;
  /** A turn finished without an error: whatever limit the profile was at no longer holds. */
  turnOk?(sessionId: string): void;
  /** Claude Code's login stopped working (signed out, expired) and failed the turn, with Claude Code's message. */
  signedOut?(sessionId: string, message: string | null): void;
  /** The profile is at a usage limit: what is queued waits until it is cleared. */
  limited?(): boolean;
  /** What this session's mods tell the windows; without it, mods never attach. */
  mods?: ModsEvents;
  /**
   * A message as Claude reads it: linked sessions' stubs turned into briefs (session linking). Called for every message
   * right as it goes to Claude Code, so a queued one carries what is true then. Must not wait.
   */
  expand?(sessionId: string, text: string): string;
}

export interface HostConfig {
  /**
   * The id this host runs under: the one we assign to a new session or a fork, or the one being resumed.
   * Forks get theirs up front, so the original's id never stands in for the fork.
   */
  sessionId: string;
  /** For forks: the session being forked. */
  forkFrom?: string;
  cwd: string;
  /**
   * The worktree Seshboard is still making for a new session (`git fetch` and `git worktree add`), and the folder it
   * gives: Claude Code starts there once it settles. Meanwhile the session shows (in `cwd`) and takes messages, so
   * starting one never waits on git. If it fails, the session fails with git's reason.
   */
  prepare?: Promise<{ cwd: string }>;
  /** The Claude profile (login); `env` already points at its config folder. */
  profileId: string;
  mode: 'new' | 'resume' | 'fork';
  model: string | null;
  permissionMode: PermissionMode;
  effort: Effort | null;
  /** The model Claude Code switches to when `model` is overloaded or unavailable (a name or alias; null: none). */
  fallbackModel?: string | null;
  worktree: ClaudeWorktreeRequest | null;
  env: Record<string, string>;
  claudePath: string | undefined;
  canUseTool: CanUseTool;
  /** An MCP server asks you something mid-call (docs/providers.md#mcp-elicitations): a card. Without it, declined. */
  onElicitation?: OnElicitation;
  /** The SDK's messages for a usage limit that was reached (`limitPrefixes`); empty when this SDK has none. */
  limitPrefixes?: readonly string[];
  /** Show mods (Settings › Mods): attach when Claude Code can draw mods. On unless said otherwise. */
  showMods?: boolean;
  /** Use Claude in Chrome (Settings › New sessions): start Claude Code with `--chrome`. Off unless said otherwise. */
  chrome?: boolean;
  /** Visuals in replies (Settings › New sessions): Seshboard's `visualize` MCP server, with its two tools allowed. */
  visualize?: McpStdioServer | null;
  /** The browser tools: Seshboard's `browser` MCP server, tied to this session. Its bridge checks sites and asks. */
  browser?: McpStdioServer | null;
  /** Only tools that read (`isReadOnlyTool`), through a PreToolUse hook: a read-only pipeline step (#179). */
  readOnly?: boolean;
  /**
   * A PreToolUse check for each call, read when the call comes (a companion's scope, which can change while it runs):
   * `deny` refuses it, `ask` shows its card whatever the settings allow, null lets the usual permissions decide.
   */
  scopeGuard?: (toolName: string, input: Record<string, unknown>, toolUseId: string | null) => { decision: 'deny' | 'ask'; reason: string } | null;
  /**
   * A note for the turn that runs now, asked after each step's tools ran (with `scopeGuard`: a companion's chat only).
   * A PostToolBatch hook's `additionalContext`: Claude reads it with the results, and it is no message of the user's.
   */
  turnNote?: (sessionId: string) => string | null;
  /** Let the agent mark its key sentences (Settings › Conversation): `SKIM_MARKS_PROMPT` goes after Claude Code's prompt. */
  skimMarks?: boolean;
  /** Highlights in replies (Settings › Conversation): the blocks this session's profile may use, after Skim's instruction. */
  highlights?: string | null;
  /** Show thinking (Settings › Conversation): Claude Code sends its thinking as text, whatever `showThinkingSummaries` says. */
  showThinking?: boolean;
  /** Answer while working (Settings › Conversation), as it was when the process started; `setMidTurnReplies` changes it. */
  midTurnReplies?: boolean;
  /** The orchestrator's tools (docs/orchestrator.md): Seshboard's `orchestrator` MCP server, tied to this session. */
  orchestrator?: McpStdioServer | null;
  /** Any other session's start_session (docs/orchestrator.md): Seshboard's `seshboard` MCP server, tied to this session. */
  sessions?: McpStdioServer | null;
  /** More text for after Claude Code's prompt: an orchestrator's role, a project's instructions for its sessions. */
  appendSystem?: string | null;
  /**
   * A new session's title (the SDK's `title`): Claude Code then keeps it instead of making one from the first message.
   * Set from outside instead (a rename after the start), its own title from the first turn comes later and wins.
   */
  title?: string | null;
  /** The project's own workflow text for plan mode (the SDK's `planModeInstructions`); Claude Code keeps its read-only rules. Absent or empty: its default. */
  planModeInstructions?: string | null;
  /** Folders you added in the Access panel, for the session or its project, as they are when it is called (`sendFolders`). */
  folders?: () => readonly string[];
}

/**
 * Claude Code's own system prompt, with Skim's instruction after it when on, then the highlights the profile may use,
 * then `extra` (an orchestrator's role, a project's instructions). A fork (Ask about this session) takes the same, so
 * the prompt cache still matches. In the system prompt, not a message: it never shows as yours, and it stays the same
 * text for the whole process.
 */
export const systemPromptFor = (skimMarks: boolean | undefined, extra?: string | null, highlights?: string | null): Options['systemPrompt'] => {
  const append = [skimMarks ? SKIM_MARKS_PROMPT : null, highlights?.trim() || null, extra?.trim() || null].filter(Boolean).join('\n\n');
  return append ? { type: 'preset', preset: 'claude_code', append } : { type: 'preset', preset: 'claude_code' };
};

/** A level Claude Code has: its own list never has `minimal` (Codex's), so a stray one runs as low. */
export const claudeEffort = (effort: Effort): Exclude<Effort, 'minimal'> => (effort === 'minimal' ? 'low' : effort);

/** Said instead of the SDK's own error when no `claude` was found, so the fix is clear. */
export const CLAUDE_MISSING_MESSAGE = 'Claude Code isn’t installed, or Seshboard can’t find it. Install it, then try again.';

/**
 * Without a `claude` of the user's, the SDK falls back to a native binary it doesn't ship with Seshboard and fails
 * with "Native CLI binary for darwin-arm64 not found. Reinstall @anthropic-ai/claude-agent-sdk": say what's really wrong.
 */
export function failureMessage(message: string, claudePath: string | undefined): string {
  return claudePath === undefined && /native cli binary .*not found/i.test(message) ? CLAUDE_MISSING_MESSAGE : message;
}

/** A host nobody listens to for mods (tests, helpers): it never attaches. */
const NO_MODS: ModsEvents = {
  state: () => {},
  toast: () => {},
  statuses: () => {},
  log: () => {},
  invalidate: () => {},
  panes: () => {},
  scroll: () => {},
  focus: () => {},
  ask: async () => null,
  diagnostics: () => {},
};

const STATE_FROM_SDK: Record<string, HostState> = { running: 'running', requires_action: 'needs-you', idle: 'idle' };

/** How a turn ended, as `turnEnded` reports it. */
export interface TurnOutcome {
  ok: boolean;
  error: string | null;
  stopped?: boolean;
  superseded?: boolean;
}

/** How a turn ended, from its `result`: Claude Code's first error, or its text when it flagged the result as one. */
export function resultOutcome(message: Extract<SDKMessage, { type: 'result' }>): { ok: boolean; error: string | null } {
  if (message.subtype === 'success' && !message.is_error) return { ok: true, error: null };
  // Auto mode could not check an action: the result is an error whose `result` is Claude's last text, not a reason.
  const unchecked = uncheckedTools(message);
  if (unchecked.length > 0) return { ok: false, error: `Auto mode could not check ${unchecked.join(', ')}, so Claude Code did not run it.` };
  const errors = (message as { errors?: unknown }).errors;
  const first = Array.isArray(errors) ? errors.find((e): e is string => typeof e === 'string' && e.trim() !== '') : undefined;
  const text = message.subtype === 'success' ? message.result : undefined;
  return { ok: false, error: (first ?? text ?? null)?.trim().slice(0, 300) || null };
}

/** The tools of the actions auto mode could not check in a turn (`permission_denials` with `auto_mode_unchecked`), once each. */
export function uncheckedTools(message: Extract<SDKMessage, { type: 'result' }>): string[] {
  const denials = (message as { permission_denials?: Array<{ tool_name?: unknown; auto_mode_unchecked?: unknown }> }).permission_denials ?? [];
  return [...new Set(denials.flatMap((d) => (d.auto_mode_unchecked && typeof d.tool_name === 'string' ? [d.tool_name] : [])))];
}
const STREAM_FLUSH_MS = 30;

/** The longest suggested reply kept: a predicted next message is short, and a long one is no quick reply. */
export const SUGGESTION_MAX = 500;

/** The tools of Seshboard's `visualize` server, as Claude Code names them: allowed without asking. */
const VISUALIZE_TOOLS = ['mcp__visualize__read_me', 'mcp__visualize__show_widget'];

export function buildOptions(config: HostConfig, log: HostEvents['log']): Options {
  const options: Options = {
    cwd: config.cwd,
    // Session state events drive the status dot; they are opt-in.
    // Auto mode's check can be out (a gateway that drops it): since SDK 0.3.337 Claude Code then ends the run with an error
    // and exits, which would end the session. The opt-out keeps the session alive; the refused call is still in the result's
    // `permission_denials`. Whether a streaming session exits too can't be told from the SDK's types or notes.
    env: { ...config.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1', CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR: '1' },
    pathToClaudeCodeExecutable: config.claudePath,
    ...SDK_DELIVERY,
    systemPrompt: systemPromptFor(config.skimMarks, config.appendSystem, config.highlights),
    ...(config.title ? { title: config.title } : {}),
    settingSources: ['user', 'project', 'local'],
    includePartialMessages: true,
    enableFileCheckpointing: true,
    // Claude Code predicts your next message after each turn ("go", "yes, run it"): the message box offers it to send.
    // It reuses the turn's prompt cache, so it costs next to nothing. A read-only step has nobody to answer it.
    ...(config.readOnly ? {} : { promptSuggestions: true }),
    // A background agent's row says what it does now ("Analyzing the login module"): a short question in a fork of the agent.
    ...(config.readOnly ? {} : { agentProgressSummaries: true }),
    permissionMode: config.permissionMode,
    canUseTool: config.canUseTool,
    // A read-only step has nobody to answer an MCP server's question.
    onElicitation: !config.readOnly && config.onElicitation ? config.onElicitation : declineElicitation,
    // Where auto mode can't check an action (behind a gateway that drops its check), the call comes to canUseTool as a
    // card instead of being refused: a person answers every session's cards, and a pipeline's autoAnswer stands in.
    askWhenAutoModeCannotCheck: true,
    // Stop aborts the turn and spares what runs in the background (agents, workflows, shell commands): the background
    // list has a Stop for each task, and the places that must end everything stop the tasks too (`interrupt('stop')`).
    // Without this Claude Code kills them all with every Stop.
    perTaskStopAffordance: true,
    stderr: (data) => log('debug', `[claude] ${data.trimEnd()}`),
  };
  if (config.model) options.model = config.model;
  if (config.effort) options.effort = claudeEffort(config.effort);
  const fallback = usableFallback(config.fallbackModel, config.model);
  if (fallback) options.fallbackModel = fallback;
  if (config.planModeInstructions?.trim()) options.planModeInstructions = config.planModeInstructions.trim();
  if (config.readOnly) {
    // Every tool call goes through it, whatever the mode or the settings allow.
    const guard: HookCallback = async (hook) => {
      const tool = hook as { tool_name?: string; tool_input?: unknown };
      const allowed = await isReadOnlyTool(tool.tool_name ?? '', (tool.tool_input ?? {}) as Record<string, unknown>, config.cwd);
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: allowed ? 'allow' : 'deny', ...(allowed ? {} : { permissionDecisionReason: refusalFor(tool.tool_name ?? '', (tool.tool_input ?? {}) as Record<string, unknown>, READ_ONLY_STEP_REASON) }) } };
    };
    options.hooks = { PreToolUse: [{ hooks: [guard] }] };
  } else if (config.scopeGuard) {
    const check = config.scopeGuard;
    const guard: HookCallback = async (hook, toolUseId) => {
      const tool = hook as { tool_name?: string; tool_input?: unknown; tool_use_id?: unknown };
      // The id ties an ask to the card it raises next (canUseTool gets the same one), for the card's extra choice.
      const id = toolUseId ?? (typeof tool.tool_use_id === 'string' ? tool.tool_use_id : null);
      const said = check(tool.tool_name ?? '', (tool.tool_input ?? {}) as Record<string, unknown>, id);
      return said ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: said.decision, permissionDecisionReason: said.reason } } : {};
    };
    options.hooks = { PreToolUse: [{ hooks: [guard] }] };
    const noteFor = config.turnNote;
    if (noteFor) {
      const note: HookCallback = async (hook) => {
        // A subagent's steps are not the chat's: the note is for the one the user talks to.
        const text = hook.agent_id ? null : noteFor(hook.session_id);
        return text ? { hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: text } } : {};
      };
      options.hooks.PostToolBatch = [{ hooks: [note] }];
    }
  }
  if (config.mode === 'new') options.sessionId = config.sessionId;
  else if (config.mode === 'resume') options.resume = config.sessionId;
  else {
    if (!config.forkFrom) throw new Error('A fork needs the session it forks from');
    // Claude Code accepts a custom id with --resume only together with --fork-session.
    options.resume = config.forkFrom;
    options.forkSession = true;
    options.sessionId = config.sessionId;
  }
  const extraArgs: Record<string, string | null> = {};
  if (config.worktree) {
    // Claude Code creates the worktree itself (same place and naming as `claude --worktree`).
    extraArgs.worktree = config.worktree.name;
    if (config.worktree.baseRef === 'head') options.settings = { worktree: { baseRef: 'head' } };
  }
  // Claude Code's "Enabled by default" for Claude in Chrome only applies in a terminal; an SDK host turns it on itself.
  // The SDK passes a null value as a bare flag: `--chrome`.
  if (config.chrome) extraArgs.chrome = null;
  if (Object.keys(extraArgs).length > 0) options.extraArgs = extraArgs;
  // Its tools only draw in the conversation, so they never ask; a read-only session gets nothing of Seshboard's.
  if (config.visualize && !config.readOnly) {
    options.mcpServers = { visualize: { type: 'stdio', ...config.visualize } };
    options.allowedTools = VISUALIZE_TOOLS;
  }
  // Not in `allowedTools`: each call goes through canUseTool, which lets pages on this computer and the project's sites
  // through and asks for any other site. A read-only step gets none.
  if (config.browser && !config.readOnly) {
    options.mcpServers = { ...options.mcpServers, [BROWSER_SERVER]: { type: 'stdio', ...config.browser } };
    options.allowedTools = [...(options.allowedTools ?? []), ...BROWSER_TOOL_NAMES];
  }
  // An orchestrator's tools never ask: the engine holds each start behind the focus and usage limits, and a started
  // session runs in the project's own mode.
  if (config.orchestrator && !config.readOnly) {
    options.mcpServers = { ...options.mcpServers, [ORCHESTRATOR_SERVER]: { type: 'stdio', ...config.orchestrator } };
    options.allowedTools = [...(options.allowedTools ?? []), ...ORCHESTRATOR_TOOL_NAMES];
  }
  // Allowed up front too: the engine asks you on its own card before a session starts, in every mode.
  if (config.sessions && !config.orchestrator && !config.readOnly) {
    options.mcpServers = { ...options.mcpServers, [SESSIONS_SERVER]: { type: 'stdio', ...config.sessions } };
    options.allowedTools = [...(options.allowedTools ?? []), ...SESHBOARD_TOOL_NAMES];
  }
  return options;
}

/** A model name or alias without its context-size note, lower-cased, to compare ("Opus[1m]" and "opus"). */
const modelKey = (model: string) => model.replace(/\[.*?\]/g, '').trim().toLowerCase();

/**
 * The fallback models (a comma-separated list, as the SDK takes it) to pass: none when unset, and none that are the
 * session's own model, which Claude Code refuses to fall back to. Null when nothing is left.
 */
export function usableFallback(fallback: string | null | undefined, model: string | null | undefined): string | null {
  const own = model ? modelKey(model) : null;
  const kept = (fallback ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m && modelKey(m) !== own);
  return kept.length ? kept.join(',') : null;
}

/**
 * Whether `ran` (the full model id of a reply) is one of `fallback`'s models: an alias ("sonnet") is in the id
 * ("claude-sonnet-5-5-2026…"), so a name matches when the id holds it.
 */
export function isFallbackModel(ran: string, fallback: string | null | undefined): boolean {
  const id = ran.toLowerCase();
  return (fallback ?? '')
    .split(',')
    .map(modelKey)
    .some((m) => m !== '' && m !== 'default' && id.includes(m));
}

/** The text of an assistant message (Claude Code's error messages are one text block). */
function textOf(message: Extract<SDKMessage, { type: 'assistant' }>): string | null {
  const content = message.message.content as Array<{ type: string; text?: string }>;
  const text = content.filter((block) => block.type === 'text' && block.text).map((block) => block.text).join('\n');
  return text || null;
}

/** A user message that carries a tool's result (not a prompt of yours). */
function hasToolResult(message: { message?: unknown }): boolean {
  const content = (message.message as { content?: unknown } | undefined)?.content;
  return Array.isArray(content) && content.some((b) => (b as { type?: unknown } | null)?.type === 'tool_result');
}

function toRaw(message: Extract<SDKMessage, { type: 'assistant' | 'user' }>): RawSessionMessage {
  return {
    type: message.type,
    uuid: message.uuid ?? randomUUID(),
    message: message.message,
    parent_tool_use_id: message.parent_tool_use_id ?? null,
    timestamp: new Date().toISOString(),
  };
}

/** Claude Code's model row, as the window shows it. */
export function toModelOption(m: ModelInfo): ModelOption {
  return {
    value: m.value,
    resolvedModel: m.resolvedModel,
    displayName: m.displayName,
    description: m.description,
    supportsEffort: m.supportsEffort ?? false,
    ...(m.supportsFastMode ? { supportsFastMode: true } : {}),
  };
}

/**
 * One Claude Code process driven through the SDK in streaming-input mode.
 * Never throws out of its message loop: failures become the `error` state,
 * because one broken session must not take the engine (and every other session) down.
 */
export class SessionHost {
  private readonly input = new InputQueue<SDKUserMessage>();
  /** Messages held back until Claude's turn ends, in the order they go. Their images stay here. */
  private readonly pending: StoredUpNext[] = [];
  /**
   * Messages you sent before Claude Code started (its first init message), as typed. Claude Code never got them if it
   * fails before it starts; `session.retry` sends them again in a new process. Null once it has started.
   */
  private early: { uuid: UUID; text: string; attachments: readonly ImageAttachment[] }[] | null = [];
  private query: Promise<Query | undefined> = Promise.resolve(undefined);
  private closing = false;
  /** Claude Code sent its first init message: false while its worktree is made, and for good when it failed before that. */
  private claudeStarted = false;
  private initResolve!: (sessionId: string) => void;
  private initReject!: (error: Error) => void;
  /** Resolves with the real session id once Claude Code has started (matters for forks). */
  readonly initialized: Promise<string>;
  private streamBuffer: StreamDelta | null = null;
  private streamTimer: ReturnType<typeof setTimeout> | undefined;
  commands: SlashCommand[] = [];
  /** Plugins from Claude Code's startup message (null until it has started a turn). */
  plugins: PluginInfo[] | null = null;
  /** Commands that only work in the terminal UI (reported by Claude Code at init). */
  terminalOnly: string[] = [];
  models: ModelOption[] = [];
  lastActivity = Date.now();
  /** What you allowed on this session's cards for the session only: it goes with the process (the Access panel). */
  readonly granted: PermissionUpdate[] = [];
  /** The added folders Claude Code was last given. Null after one it didn't take: what it has is unknown then. */
  private givenFolders: readonly string[] | null = [];
  /** Claude Code, once it can take them. */
  private folderQuery: Query | null = null;
  /**
   * Tool calls Claude has made that haven't returned yet, subagents' too. Claude Code may have checked their
   * permission already (Auto mode does as they arrive), so a mode change can come too late for them.
   */
  readonly openToolCalls = new Set<string>();
  /** The prompt cache of this turn's last response: reported with the turn's end, so the window hears it once a turn. */
  private cacheSeen: { at: number; ttl: CacheTtl | null } | null = null;
  /** The model Claude Code said the session runs on (its init), to tell a reply from the fallback model apart. */
  private mainModel: string | null = null;
  /** When the process ended (closed or crashed), for telling our own exiting process apart from another window. */
  closedAt: number | undefined;
  info: SessionHostInfo;
  /** The session's Claude Code mods (attached when it reports `ui_surface_v1` and Show mods is on). */
  readonly mods: ModsSurface;
  /** Answer while working: whether you want it, and what this Claude Code can do of it (its capabilities). */
  private wantsReplies: boolean;
  private readonly replyCapabilities = new Set<string>();
  /** The messages Claude was asked to answer mid-turn, by uuid, and how that stands. */
  private readonly replies = new Map<string, 'asked' | 'settled' | 'answered'>();
  /** The held messages Claude Code was last told to answer in this turn, as sent (`[]`: none). */
  private heldSent = '[]';

  constructor(
    private readonly config: HostConfig,
    private readonly events: HostEvents,
    private readonly startQuery: StartQuery,
  ) {
    this.info = {
      sessionId: config.sessionId,
      cwd: config.cwd,
      state: 'starting',
      ...(config.prepare ? { preparing: true } : {}),
      model: config.model,
      permissionMode: config.permissionMode,
      effort: config.effort,
      costUsd: 0,
      contextPercent: null,
      contextTokens: null,
      contextMax: null,
      error: null,
      startedAt: Date.now(),
      promptedAt: null,
      queue: [],
      queueHold: null,
      profileId: config.profileId,
      backgroundTasks: [],
    };
    this.wantsReplies = config.midTurnReplies === true;
    this.mods = new ModsSurface(() => this.info.sessionId, events.mods ?? NO_MODS, events.mods !== undefined && config.showMods !== false);
    this.initialized = new Promise((resolve, reject) => {
      this.initResolve = resolve;
      this.initReject = reject;
    });
    // Nobody may be awaiting it; a rejection here must not become an unhandled rejection.
    this.initialized.catch(() => {});
  }

  get sessionId(): string {
    return this.info.sessionId;
  }

  /** Whether Claude Code ever started for this session (sent its init message). */
  get started(): boolean {
    return this.claudeStarted;
  }

  get active(): boolean {
    return this.info.state !== 'closed' && this.info.state !== 'error';
  }

  start(): void {
    this.query = (async () => {
      let config = this.config;
      if (config.prepare) {
        let cwd: string;
        try {
          ({ cwd } = await config.prepare);
        } catch (error) {
          this.failPreparing(error);
          return undefined;
        }
        config = { ...config, cwd };
        if (!this.closing) this.update({ cwd, preparing: undefined });
      }
      // Closed while its worktree was being made: Claude Code never starts.
      if (this.closing) return undefined;
      return this.startQuery({ prompt: this.input, options: buildOptions(config, this.events.log) });
    })().then(
      (query) => {
        if (!query) {
          this.input.end();
          return undefined;
        }
        // The loop catches its own failures; this is the last line, so nothing becomes an unhandled rejection.
        this.loop(query).catch((error: unknown) => this.events.log('error', `Session ${this.sessionId} broke: ${(error as Error).message}`));
        this.mods.setBridge(modsBridge(query));
        void this.readInitCapabilities(query);
        // Not in the options: a directory Claude Code started with can't be taken away again while it runs (checked live).
        // As with Show thinking below, this reaches it right behind the first prompt, before its first tool call.
        this.folderQuery = query;
        this.keepFolders();
        // Show thinking: only how thinking is sent, never whether it happens (`thinking` in the options would turn it on for
        // a user who set it off). The SDK doc says null lifts a limit, but checked live (Haiku 4.5, Sonnet 4.6, Opus 4.6) a
        // session with thinking off (MAX_THINKING_TOKENS=0, or alwaysThinkingEnabled false) stayed off, and one that thinks
        // sent summarised text. The display lasts for the rest of the session. A new, a resumed and a pre-warmed process
        // all start here, so all get it.
        // shortcut: the query only exists after startQuery, so this reaches Claude Code right behind the first prompt, not
        // before it; in the check it was in time, and a turn that beat it shows its thinking folded, as before.
        if (this.config.showThinking) {
          Promise.resolve()
            .then(() => query.setMaxThinkingTokens(null, 'summarized'))
            .catch((error: unknown) => this.events.log('debug', `Show thinking: summarised thinking was not set (${(error as Error).message})`));
        }
        return query;
      },
      (error: unknown) => {
        this.fail(error);
        this.input.end();
        return undefined;
      },
    );
    this.events.info(this.info);
  }

  /** Whether Claude is in the middle of a turn (working, or waiting on you). */
  get busy(): boolean {
    return this.info.state === 'running' || this.info.state === 'needs-you';
  }

  /**
   * Whether a Stop would stop a turn: one is starting or working. A turn that ended on its own while background tasks run
   * (Claude Code says no `idle` then) is not one, so a Stop there has no end to report.
   */
  get inTurn(): boolean {
    return this.info.state === 'starting' || (this.busy && (this.turnOpen || this.info.backgroundTasks.length === 0));
  }

  /**
   * Hands a user message to Claude Code. It shows up in the transcript immediately, with the uuid Claude Code will store.
   * `after`: Claude Code only gets it once that has settled (Auto choosing the model of a new session).
   * While Claude works, Claude reads it at its next step (a steer); `sendNow` stops the turn first instead.
   * Sending yourself means you are back in charge of the queue, so a hold on it ends.
   * `person`: you wrote it, so Claude may answer it while its turn goes on (Answer while working).
   */
  send(text: string, attachments: readonly ImageAttachment[] = [], after?: Promise<unknown>, uuid?: UUID, person = false): string {
    if (!this.active) throw new Error('This session is not running');
    if (this.queueHold) {
      this.queueHold = null;
      this.publishQueue();
    }
    // Only a message that waits behind a turn gets an answer; one that starts a turn is answered by it.
    const asks = person && this.inOpenTurn && this.repliesTo(text);
    const sent = this.push(text, attachments, after, uuid, asks);
    if (asks) this.replyAsked(sent);
    return sent;
  }

  /**
   * An agent's message that must not wait for the turn to end (a Session update, message_session): Claude reads it at its next step, and
   * an idle session starts a turn. It waits in Up next only behind Send now, which must have the next turn, and at a
   * usage limit, where a turn would fail. Unlike `send`, it leaves a hold on Up next alone: an agent doesn't take charge
   * of your queue.
   */
  steer(text: string, attachments: readonly ImageAttachment[] = []): { id: string; queued: boolean } {
    if (!this.active) throw new Error('This session is not running');
    if (this.nowPhase || this.events.limited?.()) return { id: this.enqueue(text, attachments), queued: true };
    return { id: this.push(text, attachments), queued: false };
  }

  /** After Claude Code failed before it started: the messages it never got, oldest first (`session.retry`). */
  get unsent(): readonly { uuid: UUID; text: string; attachments: readonly ImageAttachment[] }[] {
    return this.info.state === 'error' ? (this.early ?? []) : [];
  }

  /**
   * Stops Claude's turn, then sends the message, so it runs at once. Not `priority: 'now'`: Claude Code folds such a
   * message into a turn that hasn't started answering yet instead of stopping it (spike 12). Up next waits meanwhile,
   * so it can't slip in ahead of this message.
   */
  async sendNow(text: string, attachments: readonly ImageAttachment[] = [], uuid?: UUID): Promise<string> {
    if (!this.active) throw new Error('This session is not running');
    if (!this.busy) return this.send(text, attachments, undefined, uuid);
    this.nowPhase = 'stopping';
    clearTimeout(this.nowTimer);
    try {
      await (await this.query)?.interrupt();
    } finally {
      this.nowPhase = 'sent';
      // Claude Code says `running` or answers once it takes the message; if neither comes, the queue mustn't stay stuck.
      this.nowTimer = setTimeout(() => this.nowStarted(), 5_000);
    }
    return this.send(text, attachments, undefined, uuid);
  }

  /** The message sent now has its turn: Up next may move on again when that turn ends. */
  private nowStarted(): void {
    clearTimeout(this.nowTimer);
    if (this.nowPhase === null) return;
    this.nowPhase = null;
    this.drain();
  }

  /**
   * `uuid`: a message sent again keeps the one it had, so the transcript shows it once. `quickReply`: Claude Code may
   * answer it while it waits (`quick_reply`, not in the SDK's types).
   */
  private push(typed: string, attachments: readonly ImageAttachment[], after?: Promise<unknown>, uuid: UUID = randomUUID(), quickReply = false): string {
    this.early?.push({ uuid, text: typed, attachments });
    this.turnOpen = true;
    // Idle only because a stopped turn's tasks still run (Claude Code says no `idle` then): the message starts a turn.
    if (this.info.state === 'idle' && this.info.backgroundTasks.length > 0) this.update({ state: 'running' });
    // A new turn: what the last one ended with is old news if the process fails now.
    this.uncheckedError = null;
    const text = this.events.expand ? this.expandSafely(typed) : typed;
    const content = [
      ...attachments.map((a) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: a.mediaType, data: a.data } })),
      ...(text ? [{ type: 'text' as const, text }] : []),
    ];
    const message: SDKUserMessage & { quick_reply?: true } = { type: 'user', uuid, parent_tool_use_id: null, message: { role: 'user', content }, ...(quickReply ? { quick_reply: true } : {}) };
    if (after) void after.then(() => this.active && this.input.push(message));
    else this.input.push(message);
    this.lastActivity = Date.now();
    // Claude Code gets the text as typed; the echo shows a slash command the way the stored transcript will.
    const commands = this.commands.length ? this.commands : (this.events.knownCommands?.() ?? []);
    const echo = attachments.length === 0 && text ? { role: 'user' as const, content: [{ type: 'text' as const, text: commandEcho(text, commands.map((c) => c.name)) }] } : message.message;
    this.events.messages(this.sessionId, [{ type: 'user', uuid, message: echo, parent_tool_use_id: null, timestamp: new Date().toISOString() }], after !== undefined);
    // You answered: the guess at your answer goes.
    this.update({ promptedAt: this.lastActivity, suggestion: undefined });
    return uuid;
  }

  /** A brief that can't be written is no reason to lose the message: it then goes as it was typed. */
  private expandSafely(text: string): string {
    try {
      return this.events.expand!(this.sessionId, text);
    } catch (error) {
      this.events.log('warn', `Could not write a linked session's brief: ${error instanceof Error ? error.message : String(error)}`);
      return text;
    }
  }

  /** You stopped Claude in this turn: its end is a stop, whatever the result says. */
  private stopRequested = false;
  /** A turn has started and its result has not come yet: a turn of Claude's own after a task ended counts too. */
  private turnOpen = false;
  /** Why the queue isn't sending by itself (see `SessionHostInfo.queueHold`). */
  private queueHold: SessionHostInfo['queueHold'] = null;
  /**
   * Send now in progress: `stopping` while the turn is being stopped, `sent` until the message's own turn starts.
   * The stopped turn's end is no failure and no cue for Up next.
   */
  private nowPhase: 'stopping' | 'sent' | null = null;
  private nowTimer: ReturnType<typeof setTimeout> | undefined;
  /** This turn's `rejected` rate-limit update, and the latest of any status: what a usage limit that stops it says. */
  private rejected: RateLimitUpdate | null = null;
  private lastRateLimit: RateLimitUpdate | null = null;
  /** The text of an error Claude Code reported as an assistant message this turn (a usage limit comes as one). */
  private assistantError: string | null = null;
  /** The SDK's error code on this turn's failed assistant message (`authentication_failed`, `rate_limit`…). */
  private assistantErrorCode: string | null = null;

  /**
   * Holds a message until Claude's turn ends, then sends it, one message per turn. The transcript doesn't show
   * it until then, so it can still be edited, moved or taken back. Returns the queue entry's id, which is the uuid its
   * message gets. `person`: you wrote it, so Claude may answer it while it waits (Answer while working).
   */
  enqueue(text: string, attachments: readonly ImageAttachment[] = [], person = false): string {
    if (!this.active) throw new Error('This session is not running');
    const id = randomUUID();
    this.pending.push({ id, text, attachments: [...attachments], createdAt: Date.now(), ...(person ? { person: true } : {}) });
    this.lastActivity = Date.now();
    this.publishQueue({ promptedAt: this.lastActivity });
    // Claude may have finished between the window's check and now.
    this.drain();
    return id;
  }

  /** Takes a queued message out; what it held goes back to the caller for the message box. An answer it got goes. */
  dequeue(id: string): { text: string; attachments: ImageAttachment[] } | null {
    const removed = this.take(id);
    if (!removed) return null;
    this.replies.delete(id);
    this.events.midTurn?.(this.sessionId, { kind: 'dropped', messageUuid: id });
    return { text: removed.text, attachments: removed.attachments };
  }

  private take(id: string): StoredUpNext | null {
    const at = this.pending.findIndex((m) => m.id === id);
    if (at < 0) return null;
    const [removed] = this.pending.splice(at, 1);
    this.publishQueue();
    return removed!;
  }

  /** Moves a queued message to a place in the queue (0 is next). */
  moveQueued(id: string, toIndex: number): void {
    const at = this.pending.findIndex((m) => m.id === id);
    if (at < 0) return;
    const [moved] = this.pending.splice(at, 1);
    this.pending.splice(Math.min(toIndex, this.pending.length), 0, moved!);
    this.publishQueue();
  }

  /** Sends one queued message right now, stopping Claude's turn when it is in one; the others keep waiting. */
  async sendQueuedNow(id: string): Promise<string | null> {
    const message = this.take(id);
    return message ? this.sendNow(message.text, message.attachments, message.id as UUID) : null;
  }

  /** Sends the next queued message and lets the queue move on by itself again (after a stopped or failed turn). */
  resumeQueue(): void {
    this.queueHold = null;
    this.publishQueue();
    this.drain();
  }

  /** Claude was stopped: what is queued stays put until you send it or move on. */
  holdQueue(reason: 'stopped' | 'error'): void {
    if (this.pending.length === 0 && reason === 'stopped') {
      this.queueHold = null;
      return;
    }
    this.queueHold = reason;
    this.publishQueue();
  }

  /**
   * Up next as it was kept from before this process (the app quit, or the session stopped). It waits for you: Send
   * next, Send now on one of them, or a message of your own lets it move on. Call before `start`.
   */
  restoreQueue(messages: readonly StoredUpNext[]): void {
    if (messages.length === 0) return;
    this.pending.splice(0, this.pending.length, ...messages);
    this.queueHold = 'saved';
    this.info = { ...this.info, queue: this.pending.map(summarise), queueHold: this.queueHold };
  }

  /** The profile left its usage limit: what is queued may move on again. */
  drainQueue(): void {
    this.drain();
  }

  /** When Claude is ready for the next message: sends the first queued one, unless the queue is on hold or the profile is at a usage limit. */
  private drain(): void {
    if (!this.active || this.busy || this.queueHold || this.nowPhase || this.pending.length === 0 || this.events.limited?.()) return;
    const next = this.pending.shift()!;
    // The flag goes along, as Claude Code's held list says: an answer it gave while the message waited stays, and its turn hears of it.
    this.push(next.text, next.attachments, undefined, next.id as UUID, next.person === true && this.repliesTo(next.text));
    this.publishQueue();
  }

  private publishQueue(extra: Partial<SessionHostInfo> = {}): void {
    // An empty queue has nothing to hold.
    if (this.pending.length === 0) this.queueHold = null;
    this.update({ queue: this.pending.map(summarise), queueHold: this.queueHold, ...extra });
    this.events.queue?.(this.sessionId, [...this.pending]);
    this.syncHeld();
  }

  /** Answer while working, on or off, from now on: off also stops the answers still coming to held messages. */
  setMidTurnReplies(on: boolean): void {
    this.wantsReplies = on;
    this.syncHeld();
  }

  /** A turn runs, and a message sent now waits behind it. */
  private get inOpenTurn(): boolean {
    return this.busy && this.turnOpen;
  }

  /** Whether this Claude Code answers `text` while it waits, sent (`quick_reply`) or held in Up next. */
  private repliesTo(text: string, capability: string = REPLIES_TO_SENT): boolean {
    return this.wantsReplies && this.replyCapabilities.has(capability) && canGetReply(withoutContext(text));
  }

  /**
   * Tells Claude Code which messages in Up next to answer while they wait. It gets the whole list each time it changed:
   * one left out has its answer stopped, and one listed again is not answered twice. The end of a turn empties it there,
   * so the next turn gets what still waits. A Claude Code that refuses is not asked again; the queue never waits for it.
   */
  private syncHeld(): void {
    if (this.pending.length === 0 && this.heldSent === '[]') return;
    const held: HeldMessage[] = this.active && this.inOpenTurn && !this.nowPhase ? this.pending.filter((m) => m.person && this.repliesTo(m.text, REPLIES_TO_HELD)).map((m) => ({ uuid: m.id, text: withoutContext(m.text), image_count: m.attachments.length })) : [];
    const key = JSON.stringify(held);
    if (key === this.heldSent) return;
    this.heldSent = key;
    void this.query
      .then((query) => (query ? controlRequest(query)?.(heldRequest(held), 10_000) : undefined))
      .catch((error: unknown) => {
        this.events.log('debug', `Session ${this.sessionId}: Claude Code did not take the messages waiting in Up next (${(error as Error).message})`);
        this.replyCapabilities.delete(REPLIES_TO_HELD);
        this.heldSent = '[]';
        this.settleReplies();
      });
    for (const { uuid } of held) if (this.replies.get(uuid) === undefined || this.replies.get(uuid) === 'settled') this.replyAsked(uuid);
  }

  private replyAsked(uuid: string): void {
    this.replies.set(uuid, 'asked');
    this.events.midTurn?.(this.sessionId, { kind: 'asked', messageUuid: uuid });
  }

  /** The turn or the process ended: no answer is coming any more to what had none. One that still does counts. */
  private settleReplies(): void {
    let open = false;
    for (const [uuid, state] of this.replies) {
      if (state !== 'asked') continue;
      this.replies.set(uuid, 'settled');
      open = true;
    }
    if (open) this.events.midTurn?.(this.sessionId, { kind: 'settled' });
  }

  /** Claude Code lists these in its answer to `initialize` (2.1.352) and not in each turn's init: one that lacks them takes nothing back. */
  private noteCapabilities(capabilities: readonly string[]): void {
    for (const capability of [REPLIES_TO_SENT, REPLIES_TO_HELD]) if (capabilities.includes(capability)) this.replyCapabilities.add(capability);
    this.syncHeld();
  }

  async capabilities(fallbackPlugins: () => PluginInfo[]): Promise<Capabilities> {
    const query = await this.query;
    if (!query) throw new Error('This session is not running');
    return readCapabilities(query, this.plugins ?? fallbackPlugins(), true);
  }

  async mcp(server: string, action: 'enable' | 'disable' | 'reconnect'): Promise<void> {
    const query = await this.query;
    if (!query) throw new Error('This session is not running');
    if (action === 'reconnect') await query.reconnectMcpServer(server);
    else await query.toggleMcpServer(server, action === 'enable');
  }

  /** Restores the files Claude changed to how they were before `userMessageId` (Claude Code's own checkpoints). */
  async rewindFiles(userMessageId: string, dryRun: boolean): Promise<RewindResult> {
    const query = await this.query;
    if (!query) throw new Error('This session is not running');
    const result = await query.rewindFiles(userMessageId, { dryRun });
    return {
      canRewind: result.canRewind,
      error: result.error ?? null,
      files: result.filesChanged ?? [],
      insertions: result.insertions ?? 0,
      deletions: result.deletions ?? 0,
    };
  }

  /**
   * Stops Claude's turn. `hold`: stopping Claude is not a reason to fire off what is queued, so it waits for you.
   * `continue`: Up next moves on once the turn has ended (Stop on a phone, where Send next is out of reach).
   * `background`: a plain stop spares the background tasks (`perTaskStopAffordance`); `stop` ends them too, first, so a
   * task that ends cannot start a turn of Claude's own before the interrupt reaches it.
   */
  async interrupt(upNext: 'hold' | 'continue' = 'hold', background: 'spare' | 'stop' = 'spare'): Promise<void> {
    // A turn that ended on its own while tasks run (Claude Code says no `idle` then): there is no turn to stop, so no
    // result will come for this interrupt, and the session is idle as far as you are concerned.
    const hadTasks = this.info.backgroundTasks.length > 0;
    if (background === 'stop') await this.stopBackground();
    // Worked out after the tasks are stopped: one that ended meanwhile may have started a turn of Claude's own.
    const noTurn = hadTasks && this.busy && !this.turnOpen;
    if (this.busy) {
      // With no turn to stop, a flag set here would make Claude's next turn of its own end as stopped.
      if (!noTurn) this.stopRequested = true;
      if (upNext === 'hold') this.holdQueue('stopped');
      else if (this.queueHold) {
        this.queueHold = null;
        this.publishQueue();
      }
    }
    await (await this.query)?.interrupt();
    if (noTurn && !this.turnOpen && this.info.state === 'running') {
      this.update({ state: 'idle' });
      this.becameIdle();
    }
  }

  /**
   * Ctrl+B: sends the shell commands and subagents the turn waits for to the background, each by its call's id (the SDK
   * says false only for an id that matched nothing in the foreground). The SDK throws when background tasks are turned
   * off for the session (`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`): that goes up as it says.
   */
  async background(): Promise<boolean> {
    const query = await this.query;
    if (!query) return false;
    const sent = await Promise.all([...this.foregroundCalls].map((id) => query.backgroundTasks(id)));
    return sent.some(Boolean);
  }

  /** Stops one background task; the next `background_tasks_changed` drops it from the list. */
  async stopTask(taskId: string): Promise<void> {
    await (await this.query)?.stopTask(taskId);
  }

  /** Stops every background task. One that ended meanwhile doesn't fail the rest, and one that hangs doesn't hold them up. */
  async stopBackground(): Promise<void> {
    const timeout = () => new Promise<void>((resolve) => setTimeout(resolve, 3_000).unref?.());
    await Promise.allSettled(this.info.backgroundTasks.map((task) => Promise.race([this.stopTask(task.taskId), timeout()])));
  }

  async setPermissionMode(mode: PermissionMode): Promise<void> {
    await (await this.query)?.setPermissionMode(mode);
    this.update({ permissionMode: mode });
  }

  async setEffort(effort: Effort | null): Promise<void> {
    await (await this.query)?.applyFlagSettings({ effortLevel: effort && claudeEffort(effort) });
    this.update({ effort });
  }

  /**
   * A flag setting lasts as long as this process and is never written to the user's settings. It is also the only way
   * in: an SDK session ignores `fastMode` in a settings file, and a typed `/fast` refuses until this has been sent.
   */
  async setFastMode(on: boolean): Promise<void> {
    await (await this.query)?.applyFlagSettings({ fastMode: on });
    this.update({ fastMode: on ? 'on' : 'off', fastModeBlocked: null });
  }

  /**
   * Gives a running Claude Code the folders added in the Access panel as they are now: it takes them at once, and drops
   * the ones that are gone. One that hasn't started gets them when it does. They are the only permissions Seshboard puts
   * in the flag settings: each call replaces the whole `permissions` there.
   */
  async sendFolders(): Promise<void> {
    const query = this.folderQuery;
    const folders = [...(this.config.folders?.() ?? [])];
    if (!query || (this.givenFolders && isDeepStrictEqual(folders, this.givenFolders))) return;
    this.givenFolders = folders;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('Claude Code did not answer')), FOLDERS_TIMEOUT_MS)));
    try {
      await Promise.race([query.applyFlagSettings({ permissions: { additionalDirectories: folders } }), late]);
    } catch (error) {
      this.givenFolders = null;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Every permission rule Claude Code goes by now, with its source (`parseLiveAccess`). The SDK has the call but not in
   * its types, so one without it, or a Claude Code that doesn't answer, is null.
   */
  async permissionRules(): Promise<unknown> {
    const query = (await this.query) as (Query & { listPermissionRules?(): Promise<unknown> }) | undefined;
    return (await query?.listPermissionRules?.()) ?? null;
  }

  /** At the start and at each turn, for a list it didn't take or a folder it moved to: nothing goes out when it has them. */
  private keepFolders(): void {
    this.sendFolders().catch((error: unknown) => this.events.log('warn', `The folders added to ${this.sessionId} were not set (${(error as Error).message})`));
  }

  async contextUsage(): Promise<ContextUsage> {
    const query = await this.query;
    if (!query) throw new Error('This session is not running');
    const usage = await query.getContextUsage({ detail: 'summary' });
    return {
      totalTokens: usage.totalTokens,
      maxTokens: usage.maxTokens,
      percentage: usage.percentage,
      model: usage.model,
      categories: usage.categories.map((c) => ({ name: c.name, tokens: c.tokens, color: c.color, kind: c.kind })),
    };
  }

  async setModel(model: string | null): Promise<void> {
    await (await this.query)?.setModel(model ?? undefined);
    // Until the next init says what it resolves to, a reply's model has nothing to be compared with.
    this.mainModel = null;
    this.update({ model, fallbackRan: null });
  }

  close(): void {
    if (this.closing) return;
    this.closing = true;
    void this.query.then((query) => {
      try {
        query?.close();
      } catch (error) {
        this.events.log('warn', `Closing session ${this.sessionId} failed: ${(error as Error).message}`);
      }
    });
    this.flushStream();
    this.update({ state: 'closed' });
    this.release();
  }

  /**
   * Lets go of the process once the host has ended. Ending the input lets the SDK finish its
   * input stream, and dropping the Query lets it be collected: closed hosts stay in the manager's
   * map (their last state is still shown), and would otherwise keep the whole Query alive until quit.
   */
  private release(): void {
    this.mods.close();
    this.input.end();
    this.query = Promise.resolve(undefined);
    this.folderQuery = null;
  }

  /** Capabilities from the initialize result, which comes before any turn's init message. */
  private async readInitCapabilities(query: Query): Promise<void> {
    try {
      const init = (await query.initializationResult()) as { capabilities?: unknown };
      if (!Array.isArray(init?.capabilities) || !this.active) return;
      const capabilities = init.capabilities.filter((c): c is string => typeof c === 'string');
      this.noteCapabilities(capabilities);
      this.mods.setCapabilities(capabilities);
    } catch {
      // The init message carries them too.
    }
  }

  /**
   * Claude Code sends its init message only with the first turn, so a process resumed with nothing to send (a restart
   * after a sync) would stay starting, shown as working. Once it has initialised with no message waiting, it is idle.
   * Only for a resume that sends nothing: a send right after start would race the initialize answer.
   */
  async idleWhenReady(): Promise<void> {
    const query = await this.query;
    if (!query) return;
    try {
      await query.initializationResult();
    } catch {
      // It failed to start: `fail` reports that.
      return;
    }
    if (!this.active || this.info.state !== 'starting' || this.early === null || this.early.length > 0) return;
    this.update({ state: 'idle' });
    void this.loadCatalogs();
    void this.refreshContext();
  }

  private retract(uuids: string[]): void {
    if (uuids.length > 0) this.events.retract?.(this.sessionId, uuids);
  }

  /** A reply, a tool result, the end of the turn or the start of the next came: Claude Code isn't retrying any more. */
  private clearApiRetry(): void {
    if (this.info.apiRetry) this.update({ apiRetry: undefined });
  }

  /** A compact is over (its boundary, the turn's result or the session going idle). */
  private endCompacting(): void {
    if (this.info.compacting) this.update({ compacting: false });
  }

  /**
   * Seshboard itself waits for you on this session's behalf (a browser site to allow): it shows as needing you meanwhile,
   * as Claude Code's own prompts do, and goes back to working after.
   */
  waitingOnYou(on: boolean): void {
    this.ownCards = Math.max(0, this.ownCards + (on ? 1 : -1));
    if (on && this.info.state === 'running') this.update({ state: 'needs-you' });
    else if (this.ownCards === 0 && !this.sdkAsks && this.info.state === 'needs-you') this.update({ state: 'running' });
  }

  /** How many of Seshboard's own cards are open: parallel calls can raise more than one. */
  private ownCards = 0;
  /** Claude Code's own state is a prompt of its own. */
  private sdkAsks = false;

  /**
   * The session goes on in another folder (its own was removed, or the agent asked to move): the header, the terminal
   * and the run button use it now. Claude Code's own folder is fixed for the life of its process, so it moves when the
   * process starts again there (`HostManager.move`).
   */
  moveTo(cwd: string): void {
    if (cwd !== this.info.cwd) this.update({ cwd });
  }

  private update(patch: Partial<SessionHostInfo>): void {
    const ended = patch.state === 'closed' || patch.state === 'error';
    if (ended && this.closedAt === undefined) this.closedAt = Date.now();
    // Nothing runs in the foreground of a process that ended: Run in background has nothing to send.
    if (ended) this.foregroundCalls.clear();
    if (ended) this.settleReplies();
    // Background tasks die with the process.
    // A retry belongs to the turn it happened in: the next turn starts without it.
    const turnStarts = patch.state === 'running' && this.info.state !== 'running' && this.info.state !== 'needs-you';
    this.info = {
      ...this.info,
      ...patch,
      ...(ended ? { backgroundTasks: [], compacting: false, step: undefined, canBackground: undefined } : {}),
      ...(ended && this.info.workflows ? { workflows: endWorkflows(patch.workflows ?? this.info.workflows, Date.now()) } : {}),
      ...(ended || (turnStarts && !('apiRetry' in patch)) ? { apiRetry: undefined } : {}),
      // A suggestion answers the turn before: a new turn, or the end of the process, leaves nothing to answer.
      ...(ended || turnStarts ? { suggestion: undefined } : {}),
    };
    try {
      this.events.info(this.info);
    } catch (error) {
      // Whoever listens failing must not stop this host from tracking its own state.
      this.events.log('warn', `Could not report session ${this.sessionId}: ${(error as Error).message}`);
    }
  }

  /**
   * Its worktree couldn't be made: the session fails with git's reason. Nothing is offered to send again (Claude Code
   * never had a folder to start in); New session's first prompt comes back in the box instead.
   */
  private failPreparing(error: unknown): void {
    const message = `Could not make the worktree: ${error instanceof Error ? error.message : String(error)}`;
    this.events.log('warn', `Session ${this.sessionId}: ${message}`);
    this.initReject(new Error(message));
    this.early = null;
    if (!this.closing) this.update({ state: 'error', error: message, preparing: undefined, ...(this.pending.length > 0 ? { queueHold: 'error' as const } : {}) });
  }

  private fail(error: unknown): void {
    const message = failureMessage(error instanceof Error ? error.message : String(error), this.config.claudePath);
    this.events.log('error', `Session ${this.sessionId} failed: ${message}`);
    this.initReject(new Error(message));
    // What was streaming goes out before the state, which drops it everywhere: none of it may come after.
    this.flushStream();
    this.update({ state: 'error', error: message, ...(this.early?.length ? { unsent: this.early.length } : {}), ...(this.pending.length > 0 ? { queueHold: 'error' as const } : {}) });
  }

  /** Why the last turn ended unchecked by auto mode, until another turn ends. */
  private uncheckedError: string | null = null;

  private async loop(query: Query): Promise<void> {
    try {
      for await (const message of query) {
        try {
          this.handle(message);
        } catch (error) {
          this.events.log('warn', `Could not handle ${message.type} message: ${(error as Error).message}`);
        }
      }
      if (!this.closing) {
        this.flushStream();
        this.update({ state: 'closed' });
      }
    } catch (error) {
      if (this.closing) return;
      this.fail(this.uncheckedError ? new Error(this.uncheckedError) : error);
    } finally {
      this.foregroundCalls.clear();
      this.flushStream();
      this.initReject(new Error('Session ended before it started'));
      // The process has ended (or failed); make sure the SDK has cleaned up after it before letting go.
      try {
        query.close();
      } catch {
        // Already closed.
      }
      this.release();
    }
  }

  private handle(message: SDKMessage): void {
    this.lastActivity = Date.now();
    this.trackToolCalls(message);
    switch (message.type) {
      case 'system':
        return this.handleSystem(message);
      case 'stream_event':
        // Tokens are coming (from Claude or a subagent: `api_retry` doesn't say which one retried): it got through.
        this.clearApiRetry();
        if (message.parent_tool_use_id === null) this.turnOpen = true;
        if (message.parent_tool_use_id === null) this.handleStreamEvent(message.event as { type: string; [key: string]: unknown });
        return;
      // Subagent messages live in their own transcript file (shown inside the Task card),
      // so only the main conversation is pushed live.
      case 'assistant':
        this.clearApiRetry();
        if (message.parent_tool_use_id !== null) return;
        // Claude answering is a turn, also one of its own after a task ended.
        this.turnOpen = true;
        // A reply that replaces what a refusal took back.
        this.retract(supersededBy(message));
        // Claude answering after Send now's message went means its turn has started (Claude Code doesn't always say `running` in between).
        if (this.nowPhase === 'sent') this.nowStarted();
        if (message.error) {
          this.assistantError = textOf(message) ?? this.assistantError;
          this.assistantErrorCode = message.error;
        }
        this.noteCache(message.message as unknown as { usage?: Record<string, unknown> | null } | undefined);
        this.noteFallback((message.message as { model?: unknown } | undefined)?.model);
        this.events.messages(this.sessionId, [toRaw(message)]);
        this.pushStream('clear', '');
        return;
      // Synthetic messages are what Claude Code adds for the model only (a loaded skill's
      // instructions, compact summaries). The transcript readers leave them out, so live does too; a compaction's
      // summary comes from the file, on its "Conversation compacted" line (`foldSummaries`).
      case 'user':
        // A tool result means the call that was retried went through, in a subagent too.
        if (hasToolResult(message)) this.clearApiRetry();
        if (message.parent_tool_use_id !== null || ('isReplay' in message && message.isReplay) || message.isSynthetic || (message as { isCompactSummary?: unknown }).isCompactSummary === true) return;
        this.events.messages(this.sessionId, [toRaw(message)]);
        return;
      case 'result': {
        // While Send now's message waits for its turn, this result is the stopped turn's: that turn is not open.
        if (this.nowPhase !== 'sent') this.turnOpen = false;
        // The end of the turn empties Claude Code's list of held messages and stops the answers still coming.
        this.heldSent = '[]';
        this.settleReplies();
        const outcome = resultOutcome(message);
        // Claude Code may then end the process with an error (0.3.337): the turn's own words say why, not its exit code.
        this.uncheckedError = !outcome.ok && uncheckedTools(message).length > 0 ? outcome.error : null;
        this.clearApiRetry();
        const stop = outcome.ok
          ? null
          : limitStop({ error: outcome.error ?? this.assistantError, rejected: this.rejected, last: this.lastRateLimit, prefixes: this.config.limitPrefixes ?? [] });
        const signedOut = !outcome.ok && !stop && isSignInError(this.assistantErrorCode, this.assistantError ?? outcome.error);
        const signInMessage = this.assistantError ?? outcome.error;
        this.rejected = null;
        this.assistantError = null;
        this.assistantErrorCode = null;
        // A failed turn leaves the queue for you to decide, unless you stopped it yourself (held already, or let go on
        // purpose) or sent a message now. A usage limit holds it instead, until the limit is cleared.
        if (!outcome.ok && !stop && !this.nowPhase && !this.queueHold && !this.stopRequested) this.holdQueue('error');
        if (stop) this.events.limitHit?.(this.sessionId, stop);
        else if (signedOut) this.events.signedOut?.(this.sessionId, signInMessage);
        else if (outcome.ok) this.events.turnOk?.(this.sessionId);
        const speed = (message.usage as { speed?: unknown } | undefined)?.speed;
        this.update({ costUsd: message.total_cost_usd ?? this.info.costUsd, ...this.takeCache(), ...(this.info.compacting ? { compacting: false } : {}), ...fastModeReport(message, speed === 'fast' ? null : this.info.fastModeBlocked) });
        void this.refreshContext();
        this.events.usageHint?.();
        const stopped = this.stopRequested;
        this.stopRequested = false;
        this.events.turnEnded?.(this.sessionId, { ...outcome, stopped, superseded: this.nowPhase !== null });
        // A stopped turn with background tasks still running: Claude Code says `idle` only when they end (live-checked),
        // and until then the session would show as working with a Stop that does nothing more. It is idle: the turn is
        // over. When a task ends Claude starts a turn of its own, and that says `running` again.
        if (stopped && this.info.state === 'running' && this.info.backgroundTasks.length > 0) {
          this.update({ state: 'idle' });
          this.becameIdle();
        }
        return;
      }
      case 'prompt_suggestion':
        // It comes after the turn's result. If your next message has started a turn already, it answers nothing.
        if (this.info.state === 'running' || this.info.state === 'needs-you' || !message.suggestion.trim()) return;
        this.update({ suggestion: message.suggestion.trim().slice(0, SUGGESTION_MAX) });
        return;
      // /clear (and leaving plan mode with a clean context) starts a new transcript under a new session id. Its
      // `new_conversation_id` is not that id (live-checked): the messages and the next init name it, and the init
      // moves the host (`HostManager.onInfo`). Nothing to do here.
      case 'conversation_reset':
        return;
      case 'rate_limit_event':
        {
          const info = message.rate_limit_info;
          const before = this.lastRateLimit;
          this.lastRateLimit = info;
          if (info.status === 'rejected') this.rejected = info;
          this.events.rateLimit?.(this.sessionId, info);
          // These arrive every few seconds in a busy session. Plan usage is only worth asking again when one says
          // something new (a warning, a limit hit, another window); the monitor keeps a floor between its fetches.
          if (!before || before.status !== info.status || before.rateLimitType !== info.rateLimitType || before.resetsAt !== info.resetsAt) this.events.usageHint?.();
        }
        return;
      default:
        this.logIgnored(message.type);
        return;
    }
  }

  /** What follows the session going idle: the stream ends, owed plugin reloads run, and Up next moves on. */
  private becameIdle(): void {
    this.clearApiRetry();
    this.pushStream('clear', '');
    if (this.pluginsReloadOwed) void this.reloadPlugins();
    this.drain();
  }

  /** Message kinds already named in the log this session. */
  private readonly ignoredKinds = new Set<string>();

  /** A message kind Seshboard doesn't use, said once per session at debug level, so a new one from the SDK shows in the log. */
  private logIgnored(type: string, subtype?: unknown): void {
    const kind = typeof subtype === 'string' ? `${type}/${subtype}` : type;
    if (this.ignoredKinds.has(kind)) return;
    this.ignoredKinds.add(kind);
    this.events.log('debug', `Session ${this.sessionId}: ignored a ${kind} message from Claude Code`);
  }

  private trackToolCalls(message: SDKMessage): void {
    const before = this.foregroundCalls.size > 0;
    this.trackCalls(message);
    if (this.foregroundCalls.size > 0 !== before) this.update({ canBackground: this.foregroundCalls.size > 0 ? true : undefined });
  }

  private trackCalls(message: SDKMessage): void {
    if (message.type === 'result') {
      this.openToolCalls.clear();
      this.foregroundCalls.clear();
      return this.setStep(null);
    }
    if (message.type !== 'assistant' && message.type !== 'user') return;
    const content = (message.message as { content?: unknown }).content;
    if (!Array.isArray(content)) return;
    // The call of its own it is in now (not a subagent's), for the live line of a companion's job (#424, board 16).
    const own = message.parent_tool_use_id === null;
    for (const block of content as Array<{ type?: string; id?: unknown; tool_use_id?: unknown; name?: unknown; input?: unknown }>) {
      if (block.type === 'tool_use' && typeof block.id === 'string') {
        this.openToolCalls.add(block.id);
        if (own && typeof block.name === 'string' && BACKGROUNDABLE_TOOLS.has(block.name)) this.foregroundCalls.add(block.id);
        if (own && typeof block.name === 'string') this.setStep({ id: block.id, name: block.name, input: block.input });
      } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
        this.openToolCalls.delete(block.tool_use_id);
        this.foregroundCalls.delete(block.tool_use_id);
        if (own && block.tool_use_id === this.stepId) this.setStep(null);
      }
    }
  }

  /** The commands and agents the turn waits for now, by call id: what Ctrl+B can send to the background (`canBackground`). */
  private readonly foregroundCalls = new Set<string>();

  /** The latest progress summary of each background task, kept for the next `background_tasks_changed`. */
  private readonly summaries = new Map<string, string>();

  private progressOf(taskId: string, summary: string): void {
    this.summaries.set(taskId, summary);
    if (this.closing || !this.info.backgroundTasks.some((t) => t.taskId === taskId)) return;
    this.update({ backgroundTasks: this.info.backgroundTasks.map((t) => (t.taskId === taskId ? { ...t, summary } : t)) });
  }

  /** The call whose step the host info shows (`SessionHostInfo.step`), by its id. */
  private stepId: string | null = null;

  private setStep(call: { id: string; name: string; input: unknown } | null): void {
    if (!call && this.stepId === null && !this.info.step) return;
    this.stepId = call?.id ?? null;
    this.update({ step: call ? liveStepOf(call.name, call.input) : undefined });
  }

  private handleSystem(message: Extract<SDKMessage, { type: 'system' }>): void {
    // Mods' toasts, statuses, panes and logs never reach the transcript.
    if (this.mods.handleSystem(message as unknown as { subtype?: unknown } & Record<string, unknown>)) return;
    if (message.subtype === 'init') {
      const init = message as Extract<SDKMessage, { subtype: 'init' }>;
      // Without an id the session would be filed under `undefined` (and break every list that looks it up): skip it.
      if (typeof init.session_id !== 'string' || !init.session_id) {
        this.events.log('warn', `Session ${this.sessionId}: ignored a startup message from Claude Code without a session id`);
        return;
      }
      // A restarted process that went idle before its first turn (`idleWhenReady`) already loaded its catalogs.
      const first = this.info.state === 'starting';
      // Every turn's init comes before any API call and names the main model (Claude Code tries it again each turn), so it is always taken as the main one: a /model change or a swap that stuck is not shown as the fallback.
      if (typeof init.model === 'string' && init.model) this.mainModel = init.model;
      this.update({
        sessionId: init.session_id,
        cwd: typeof init.cwd === 'string' && init.cwd ? sessionFolder(this.info.cwd, init.cwd) : this.info.cwd,
        model: typeof init.model === 'string' ? init.model : this.info.model,
        permissionMode: typeof init.permissionMode === 'string' ? (init.permissionMode as PermissionMode) : this.info.permissionMode,
        state: first ? 'idle' : this.info.state,
        ...fastModeReport(init, this.info.fastModeBlocked),
      });
      const terminalOnly = (init as { terminal_slash_commands?: unknown }).terminal_slash_commands;
      if (Array.isArray(terminalOnly)) this.terminalOnly = terminalOnly.filter((c): c is string => typeof c === 'string');
      this.plugins = pluginsFromInit((init as { plugins?: unknown }).plugins);
      const capabilities = (init as { capabilities?: unknown }).capabilities;
      // Every turn's init lists them: one without `ui_surface_v1` means the mods are gone.
      if (Array.isArray(capabilities)) {
        const listed = capabilities.filter((c): c is string => typeof c === 'string');
        this.noteCapabilities(listed);
        this.mods.setCapabilities(listed);
      }
      this.initResolve(init.session_id);
      this.early = null;
      const up = !this.claudeStarted;
      this.claudeStarted = true;
      // Also after a restart, which is idle before this comes.
      if (up) this.events.started?.();
      this.keepFolders();
      if (first) {
        void this.loadCatalogs();
        void this.refreshContext();
      }
      return;
    }
    if ((message as { subtype?: unknown }).subtype === 'quick_reply') {
      // Claude's answer to a message that waits behind this turn. One to a message taken back meanwhile is dropped.
      const reply = midTurnReplyOf(message);
      if (!reply || !this.replies.has(reply.messageUuid)) {
        this.events.log('debug', `Session ${this.sessionId}: ignored an answer while working ${reply ? 'to a message that is gone' : 'that was not readable'}`);
        return;
      }
      this.replies.set(reply.messageUuid, 'answered');
      this.events.midTurn?.(this.sessionId, { kind: 'answered', ...reply });
      return;
    }
    if (message.subtype === 'status') {
      // Claude Code reports mode changes it makes itself here (leaving plan mode, auto mode falling back).
      const { permissionMode: mode, status, compact_result: compactResult, compact_error: compactError } = message as { permissionMode?: PermissionMode; status?: unknown; compact_result?: string; compact_error?: string };
      // 'compacting' while Claude Code summarises the conversation; null or 'requesting' once it moves on. Kept on the
      // host so a view opened mid-compact (switching back to the session, a pop-out) still says so.
      const compacting = status === 'compacting';
      if (compactResult === 'failed') this.events.log('warn', `Session ${this.sessionId}: compacting failed${compactError ? `: ${compactError}` : ''}`);
      const patch: Partial<SessionHostInfo> = {
        ...(mode && mode !== this.info.permissionMode ? { permissionMode: mode } : {}),
        ...(compacting !== (this.info.compacting === true) ? { compacting } : {}),
      };
      if (Object.keys(patch).length > 0) this.update(patch);
      return;
    }
    if (message.subtype === 'compact_boundary') {
      this.endCompacting();
      return;
    }
    if (message.subtype === 'api_retry') {
      // Claude Code waits and tries again: the line under the reply says so until a reply (or the end of the turn) comes.
      const retry = apiRetryOf(message as { attempt?: unknown }, Date.now());
      if (retry && !this.closing) this.update({ apiRetry: retry });
      return;
    }
    if (message.subtype === 'model_refusal_fallback' || message.subtype === 'model_refusal_no_fallback') {
      // Claude Code writes no line for it: the engine keeps one in the conversation, and drops the refused messages.
      const refusal = refusalOf(message as { subtype?: unknown }, Date.now());
      if (!refusal) return;
      this.retract(refusal.retracted);
      this.events.notice?.(this.sessionId, refusal.notice);
      // The fallback stays for the rest of the session: the model chip shows what runs now.
      if (refusal.model && refusal.model !== this.info.model) this.update({ model: refusal.model });
      // That model is the session's own now, so replies from it are not the overload fallback (`fallbackRan`).
      if (refusal.model) {
        this.mainModel = refusal.model;
        if (this.info.fallbackRan) this.update({ fallbackRan: null });
      }
      return;
    }
    if (message.subtype === 'informational' || message.subtype === 'local_command_output') {
      const notice = systemNoticeOf(message as { subtype?: unknown }, Date.now());
      if (!notice || this.closing) return;
      // A command's output is in the file too (a user line in `<local-command-stdout>`): shown live only, so the file
      // decides after a reload. An informational line the file has no text for stays.
      if (message.subtype === 'local_command_output') this.events.messages(this.sessionId, [notice]);
      else this.events.notice?.(this.sessionId, notice);
      return;
    }
    if (message.subtype === 'notification') {
      if ((message as { key?: unknown }).key === FAST_CREDITS_NOTIFICATION) this.update({ fastModeBlocked: FAST_CREDITS_OUT });
      return;
    }
    if (message.subtype === 'task_started' || message.subtype === 'task_progress' || message.subtype === 'task_updated' || message.subtype === 'task_notification') {
      // Only workflows are kept (their phases and agents, for the Agents panel); other tasks come with background_tasks_changed.
      if (this.closing) return;
      const summary = (message as { summary?: unknown }).summary;
      if (message.subtype === 'task_progress' && typeof summary === 'string' && summary.trim()) this.progressOf(String((message as { task_id?: unknown }).task_id), summary.trim());
      const workflows = applyTaskMessage(this.info.workflows ?? [], message as unknown as Record<string, unknown>, Date.now());
      if (workflows) this.update({ workflows });
      return;
    }
    if (message.subtype === 'background_tasks_changed') {
      // The full set every time (replace, don't pair start/finish events). Ambient tasks such as
      // live-update watchers aren't activity, so they don't count as background work.
      const tasks = (message as { tasks?: Array<{ task_id: string; task_type: string; description: string; ambient?: boolean; parent_task_id?: string }> }).tasks ?? [];
      if (this.closing) return;
      // Keep the time a task was first seen, so its running time doesn't restart with every change.
      const seen = new Map(this.info.backgroundTasks.map((t) => [t.taskId, t.startedAt]));
      const now = Date.now();
      this.update({
        backgroundTasks: tasks
          .filter((t) => !t.ambient)
          .map((t) => ({ taskId: t.task_id, type: t.task_type, description: t.description, startedAt: seen.get(t.task_id) ?? now, ...(this.summaries.has(t.task_id) ? { summary: this.summaries.get(t.task_id) } : {}), ...(t.parent_task_id ? { parentTaskId: t.parent_task_id } : {}) })),
      });
      for (const taskId of this.summaries.keys()) if (!tasks.some((t) => t.task_id === taskId)) this.summaries.delete(taskId);
      return;
    }
    if (message.subtype === 'commands_changed') {
      // The full list after a skill appeared or went away mid-session; it replaces ours.
      if (this.setCommands((message as Extract<SDKMessage, { subtype: 'commands_changed' }>).commands)) this.events.info(this.info);
      return;
    }
    if (message.subtype === 'session_state_changed') {
      const state = STATE_FROM_SDK[(message as { state: string }).state];
      if (!state || this.closing) return;
      this.sdkAsks = state === 'needs-you';
      // Claude Code doesn't know about Seshboard's own cards: its "running" must not hide that one is open.
      this.update({ state: state === 'running' && this.ownCards > 0 ? 'needs-you' : state, ...(state === 'idle' && this.info.compacting ? { compacting: false } : {}) });
      if (state !== 'idle') {
        this.turnOpen = true;
        this.syncHeld();
      }
      if (state === 'running' && this.nowPhase === 'sent') this.nowStarted();
      if (state === 'idle') this.becameIdle();
      return;
    }
    this.logIgnored(message.type, message.subtype);
  }

  private handleStreamEvent(event: { type: string; [key: string]: unknown }): void {
    if (event.type === 'content_block_start') {
      const block = event.content_block as { type?: string; name?: string } | undefined;
      if (block?.type === 'tool_use' || block?.type === 'server_tool_use') this.pushStream('tool', block.name ?? 'tool');
      else this.pushStream('clear', '');
    } else if (event.type === 'content_block_delta') {
      const delta = event.delta as { type?: string; text?: string; thinking?: string } | undefined;
      if (delta?.type === 'text_delta' && delta.text) this.pushStream('text', delta.text);
      else if (delta?.type === 'thinking_delta' && delta.thinking) this.pushStream('thinking', delta.thinking);
    }
  }

  /** Coalesces token deltas so the UI gets ~30 updates a second instead of one per token. */
  private pushStream(kind: StreamDelta['kind'], text: string): void {
    const buffered = this.streamBuffer;
    if (buffered && buffered.kind === kind && (kind === 'text' || kind === 'thinking')) {
      buffered.text += text;
      return;
    }
    this.flushStream();
    this.streamBuffer = { sessionId: this.sessionId, kind, text };
    if (kind === 'clear' || kind === 'tool') this.flushStream();
    else this.streamTimer = setTimeout(() => this.flushStream(), STREAM_FLUSH_MS);
  }

  private flushStream(): void {
    if (this.streamTimer) clearTimeout(this.streamTimer);
    this.streamTimer = undefined;
    const buffered = this.streamBuffer;
    this.streamBuffer = null;
    if (buffered) this.events.stream(buffered);
  }

  private async loadCatalogs(): Promise<void> {
    try {
      const query = await this.query;
      if (!query) return;
      const [commands, models] = await Promise.all([query.supportedCommands(), query.supportedModels()]);
      this.setCommands(commands);
      this.models = models.map(toModelOption);
      // Let the manager see the new lists (it passes the models on to the window).
      this.events.info(this.info);
    } catch (error) {
      this.events.log('debug', `Loading commands/models failed: ${(error as Error).message}`);
    }
  }

  /**
   * Has Claude Code re-read the skill folders, so a skill written during the session (by Claude
   * itself, or in another window) shows up without restarting it. Only while idle: the list is
   * asked for when a turn ends, and a running turn is left alone.
   */
  async refreshCommands(): Promise<void> {
    if (this.info.state !== 'idle') return;
    try {
      const query = await this.query;
      if (!query) return;
      // A Claude Code that doesn't know the request may never answer it; the list we have stays.
      const reload = query.reloadSkills().then(() => query.supportedCommands());
      const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 3_000).unref?.());
      const commands = await Promise.race([reload, timeout]);
      if (commands && this.setCommands(commands)) this.events.info(this.info);
    } catch (error) {
      this.events.log('debug', `Reloading skills failed: ${(error as Error).message}`);
    }
  }

  /** A reload asked for during a turn, done when the turn ends. */
  private pluginsReloadOwed = false;

  /**
   * Has Claude Code read its plugins and MCP servers again, as /reload-plugins does in the terminal, so an
   * MCP server added to the settings or `.mcp.json` after the session started is there for its next turn.
   * A running turn is left alone: the session reloads when it ends.
   */
  async reloadPlugins(): Promise<void> {
    if (this.busy) {
      this.pluginsReloadOwed = true;
      return;
    }
    this.pluginsReloadOwed = false;
    // A session that is still starting reads the settings as it starts.
    if (this.info.state !== 'idle') return;
    try {
      const query = await this.query;
      if (!query) return;
      // Connecting a new server can take a while; a Claude Code that doesn't know the request may never answer.
      const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 15_000).unref?.());
      const result = await Promise.race([query.reloadPlugins(), timeout]);
      if (!result) return;
      this.plugins = pluginsFromInit(result.plugins) ?? this.plugins;
      if (this.setCommands(result.commands)) this.events.info(this.info);
    } catch (error) {
      this.events.log('debug', `Reloading plugins failed: ${(error as Error).message}`);
    }
  }

  /** Replaces the command list; true when it changed. A change after the first list is reported. */
  private setCommands(commands: readonly SlashCommand[]): boolean {
    const next = commands.map((c) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint }));
    if (JSON.stringify(next) === JSON.stringify(this.commands)) return false;
    const first = this.commands.length === 0;
    this.commands = next;
    if (!first) this.events.commandsChanged?.();
    return true;
  }

  /**
   * A response that read or wrote the prompt cache started its time again. Which cache it is comes from the responses
   * that wrote to it; one that only read keeps the last one known.
   */
  private noteCache(message: { usage?: Record<string, unknown> | null } | undefined): void {
    const usage = message?.usage;
    if (!usage) return;
    const touched = [usage.cache_read_input_tokens, usage.cache_creation_input_tokens].some((n) => typeof n === 'number' && n > 0);
    if (!touched) return;
    this.cacheSeen = { at: Date.now(), ttl: cacheTtlOf(usage) ?? this.cacheSeen?.ttl ?? this.info.cacheTtl ?? null };
  }

  /**
   * Claude Code reports no event when it swaps to the fallback model, so a reply is told by its model: the full id in
   * `message.model` is one of the fallback models and not the one the session runs on. Replies from the main model
   * clear it again (Claude Code tries the main model at the start of each turn).
   */
  private noteFallback(ran: unknown): void {
    const fallback = usableFallback(this.config.fallbackModel, this.config.model);
    // Synthetic messages (Claude Code's own errors) name no model.
    if (!fallback || !this.mainModel || typeof ran !== 'string' || !ran || ran.startsWith('<')) return;
    const own = modelKey(this.mainModel);
    const same = modelKey(ran) === own || modelKey(ran).includes(own) || own.includes(modelKey(ran));
    const next = !same && isFallbackModel(ran, fallback) ? ran : null;
    if ((this.info.fallbackRan ?? null) !== next) this.update({ fallbackRan: next });
  }

  private takeCache(): Pick<SessionHostInfo, 'cacheAt' | 'cacheTtl'> {
    const seen = this.cacheSeen;
    if (!seen) return {};
    this.cacheSeen = null;
    return { cacheAt: seen.at, cacheTtl: seen.ttl };
  }

  private async refreshContext(): Promise<void> {
    try {
      // `summary` answers from the last response and local estimates, without extra API calls.
      const usage = await (await this.query)?.getContextUsage({ detail: 'summary' });
      if (usage) this.update({ contextPercent: Math.round(usage.percentage), contextTokens: usage.totalTokens, contextMax: usage.maxTokens });
    } catch {
      // Context usage is informational only.
    }
  }
}
