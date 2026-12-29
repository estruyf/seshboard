import { z } from 'zod';
import { CANVAS_ICONS } from './canvasIcon.ts';
import { OPTIONAL_PROVIDERS } from './providerConstants.ts';
import { isBranchName } from './githubRepo.ts';
import { UsageLimitHit } from './usageLimit.ts';
import { isWorktreeBase, type WorktreeBase } from './worktreeBase.ts';

/** Permission modes the UI can switch between (bypassPermissions is deliberately not offered). */
export const PermissionMode = z.enum(['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions']);
export type PermissionMode = z.infer<typeof PermissionMode>;

export const Effort = z.enum(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
export type Effort = z.infer<typeof Effort>;

/** One of the models Auto can pick. */
export const AutoTierSchema = z.enum(['haiku', 'sonnet', 'opus', 'fable']);

/** The efforts Auto sets with its pick: never past `high`, where a bigger model is often cheaper. */
export const AutoEffortSchema = z.enum(['low', 'medium', 'high']);

/** What Auto decided for a session (see `AutoPickInfo`): kept with the session, so it survives a restart. */
export const AutoPick = z.object({
  /** Null: picking failed, and the session runs on the default model. */
  model: AutoTierSchema.nullable(),
  reason: z.string().max(500),
  at: z.number(),
  tokens: z.number().int().min(0),
  allowed: z.array(AutoTierSchema).max(4),
  /** The effort Auto started it with; null or missing when your own effort was kept (or for an older pick). */
  effort: AutoEffortSchema.nullable().optional(),
  /** You changed the model since. */
  left: z.boolean().optional(),
});
export type AutoPick = z.infer<typeof AutoPick>;

/** State of a session this app is running (an active Claude Code process owned by the engine). */
export const HostState = z.enum(['starting', 'running', 'needs-you', 'idle', 'closed', 'error']);
export type HostState = z.infer<typeof HostState>;

/** The context window's contents, as Claude Code's /context counts them. */
export const ContextUsage = z.object({
  totalTokens: z.number(),
  maxTokens: z.number(),
  percentage: z.number(),
  model: z.string(),
  categories: z.array(z.object({ name: z.string(), tokens: z.number(), color: z.string(), kind: z.string() })),
});
export type ContextUsage = z.infer<typeof ContextUsage>;

/** What rewinding files to a message changes (or would change, for a dry run). */
export const RewindResult = z.object({
  canRewind: z.boolean(),
  error: z.string().nullable(),
  files: z.array(z.string()),
  insertions: z.number(),
  deletions: z.number(),
});
export type RewindResult = z.infer<typeof RewindResult>;

/** Work Claude Code keeps running after a turn ends: a background shell command, subagent or workflow. */
export const BackgroundTask = z.object({
  taskId: z.string(),
  /** Claude Code's task type, e.g. `local_bash` or `local_agent`. */
  type: z.string(),
  description: z.string(),
  /** When this app first saw it running (Claude Code doesn't report the start of tasks begun before a restart). */
  startedAt: z.number(),
  /** A one-line status of what the task does now (an agent's progress summary). Missing: none yet. */
  summary: z.string().optional(),
  /** The background agent's task that started this one (a command an agent runs). Missing: Claude started it, or that agent is gone. */
  parentTaskId: z.string().optional(),
});
export type BackgroundTask = z.infer<typeof BackgroundTask>;

/**
 * One agent of a workflow run, as Claude Code last reported it (`workflow_progress` on its task messages). Claude Code
 * holds these rows back while agents use tools, so a running agent's last tool can be a few seconds old.
 */
export const WorkflowAgent = z.object({
  /** Its place in the run, from 1: the key that stays the same while the agent waits, starts and ends. */
  index: z.number().int(),
  /** The script's label for it (`review:engine`). */
  label: z.string(),
  /** The phase it runs in, by its index from 1 (null: the script gave it none). */
  phaseIndex: z.number().int().nullable(),
  /** Its subagent id, which names its transcript. Null while it waits for a slot. */
  agentId: z.string().nullable(),
  model: z.string().nullable(),
  /** Claude Code's word for its state: `start`, `progress`, `done`, or another as it came (see `workflowAgentState`). */
  state: z.string(),
  queuedAt: z.number().nullable(),
  startedAt: z.number().nullable(),
  /** Which try this is (2 and up after a retry). */
  attempt: z.number().int().nullable(),
  lastToolName: z.string().nullable(),
  lastToolSummary: z.string().nullable(),
  tokens: z.number().nullable(),
  toolCalls: z.number().int().nullable(),
  /** How long it ran, once it is done. */
  durationMs: z.number().nullable(),
  /** The start of its prompt and of its result, as Claude Code cut them. */
  promptPreview: z.string().nullable(),
  resultPreview: z.string().nullable(),
  /** Why it failed, when Claude Code said. */
  error: z.string().nullable(),
});
export type WorkflowAgent = z.infer<typeof WorkflowAgent>;

/** A workflow (Claude Code's Workflow tool: a script that runs subagents in phases) this session runs or ran. */
export const WorkflowRun = z.object({
  /** Claude Code's task id: what `session.stopTask` stops, and what its background task row carries. */
  taskId: z.string(),
  /** The Workflow tool call that started it. */
  toolUseId: z.string().nullable(),
  /** The script's `meta.name` (null: Claude Code didn't send one). */
  name: z.string().nullable(),
  /** The script's `meta.description`. */
  description: z.string(),
  status: z.enum(['running', 'completed', 'failed', 'stopped']),
  /** When this app first saw it. */
  startedAt: z.number(),
  endedAt: z.number().nullable(),
  /** The script's phases, in order (`meta.phases`). */
  phases: z.array(z.object({ index: z.number().int(), title: z.string() })),
  /** The agents the script started so far: a phase it hasn't reached has none yet. */
  agents: z.array(WorkflowAgent),
  /** Agents Claude Code left out of its list (a big run). */
  omitted: z.number().int(),
  /** Why the run failed, when Claude Code said. */
  error: z.string().nullable(),
});
export type WorkflowRun = z.infer<typeof WorkflowRun>;

/** A message waiting for Claude's turn to end. Images stay in the engine; the window only sees their names. */
export const QueuedMessage = z.object({
  id: z.string(),
  text: z.string(),
  /** Names of the attached images (a generic name when one has none). */
  attachments: z.array(z.string()),
  createdAt: z.number(),
});
export type QueuedMessage = z.infer<typeof QueuedMessage>;

/**
 * Claude's short answer to a message you sent while it worked (Answer while working), shown under that message. It is
 * not part of the conversation. `messageUuid` is the message's uuid in the transcript, and the id it has in Up next.
 */
export const MidTurnReply = z.object({
  messageUuid: z.string(),
  /** Null while Claude is answering. */
  text: z.string().nullable(),
  at: z.number(),
});
export type MidTurnReply = z.infer<typeof MidTurnReply>;

/** What a message does while Claude is working: wait for the turn to end, join the turn at its next step, or stop it. */
export const SendMode = z.enum(['queue', 'steer', 'now']);
export type SendMode = z.infer<typeof SendMode>;

/** One retry Claude Code is waiting on: which try of how many, the HTTP status that failed it (null: no response, a dropped connection), how long it waits, and when this was reported. */
export const ApiRetry = z.object({
  attempt: z.number().int(),
  maxRetries: z.number().int(),
  delayMs: z.number(),
  status: z.number().int().nullable(),
  at: z.number(),
  /** The API sent no response at all within the first-byte window (its own, smaller, retry count). Missing: it failed. */
  noResponse: z.boolean().optional(),
});
export type ApiRetry = z.infer<typeof ApiRetry>;

/** The call a session is in now (`liveStepOf`): what its live line says (`liveLine`, #424 board 16). */
export const LiveStepSchema = z.object({
  tool: z.string().max(200),
  file: z.string().max(1000).optional(),
  command: z.string().max(400).optional(),
  query: z.string().max(400).optional(),
  agent: z.string().max(200).optional(),
});

export const SessionHostInfo = z.object({
  sessionId: z.string(),
  /** The session's working directory (the worktree path for worktree sessions, once known). */
  cwd: z.string(),
  state: HostState,
  model: z.string().nullable(),
  permissionMode: PermissionMode,
  effort: Effort.nullable(),
  /**
   * Fast mode as Claude Code last reported it, each turn (`cooldown`: paused after a rate limit, at standard speed until
   * it comes back). `on` is what was asked for: see `fastModeBlocked` for a turn that fell back. Missing: off.
   */
  fastMode: z.enum(['off', 'on', 'cooldown']).optional(),
  /**
   * Why fast mode isn't serving: Claude Code's reason (`free`, `extra_usage_disabled`, …), or `credits_exhausted` when
   * requests fall back to standard speed while it still reports `on`. Null or missing: nothing stands in its way.
   */
  fastModeBlocked: z.string().nullable().optional(),
  /**
   * The model the last turn ran on when that was the fallback model (`fallbackModel`) and not the session's own: the
   * full id Claude Code reported. Null or missing: the last turn ran on the session's model.
   */
  fallbackRan: z.string().nullable().optional(),
  /** Cost reported by Claude Code for this process so far. */
  costUsd: z.number(),
  contextPercent: z.number().nullable(),
  /** Tokens in the context window now, and its size (from Claude Code, once it has started). */
  contextTokens: z.number().nullable(),
  contextMax: z.number().nullable(),
  /**
   * When the conversation last used Anthropic's prompt cache (its last request), and for how long the cache keeps it
   * (`contextCache.ts`). Null or missing until a turn ran here.
   */
  cacheAt: z.number().nullable().optional(),
  cacheTtl: z.enum(['5m', '1h']).nullable().optional(),
  error: z.string().nullable(),
  /**
   * The turn it runs now came from a companion (#424): a message_session to a session it started, never a new piece of
   * work, so the focus limit doesn't count it while it works. Missing: you or Claude Code started it.
   */
  companionTurn: z.boolean().optional(),
  /**
   * After a failure (`state: 'error'`): how many messages you sent that Claude Code never got, because it failed before
   * it started. `session.retry` sends them again. Missing: none.
   */
  unsent: z.number().int().optional(),
  startedAt: z.number(),
  /** When you last sent a message (null before the first). The Working list orders by it, so sessions don't trade places as they write. */
  promptedAt: z.number().nullable(),
  /**
   * Messages you queued while Claude was busy, in the order they will be sent: one when each turn ends. They are not
   * in the transcript until they are sent.
   */
  queue: z.array(QueuedMessage),
  /**
   * Why the queue isn't sending by itself: you stopped Claude, its turn failed, or the messages were kept from before
   * the session stopped or the app quit (`saved`). Null while it moves on its own.
   */
  queueHold: z.enum(['stopped', 'error', 'saved']).nullable(),
  /** The Claude profile (login) this process runs with. */
  profileId: z.string(),
  /** Background tasks still running; the session can be idle (ready for a message) while these work. */
  backgroundTasks: z.array(BackgroundTask),
  /**
   * The workflows this session ran while Seshboard ran it, oldest first, the running ones and the last finished ones
   * (`MAX_FINISHED_WORKFLOWS`). Missing: none.
   */
  workflows: z.array(WorkflowRun).optional(),
  /**
   * The call of its own it is in now, while it runs (`liveStepOf`): what a companion's job card and thread say it does
   * (`liveLine`). Missing: between calls, or a session Seshboard doesn't run.
   */
  step: LiveStepSchema.optional(),
  /** A command or an agent the turn waits for runs in the foreground: Run in background (Ctrl+B) has something to send. Missing: nothing does. */
  canBackground: z.boolean().optional(),
  /** Claude Code is compacting the conversation (a `/compact` or an automatic one). Missing: it isn't. */
  compacting: z.boolean().optional(),
  /**
   * Claude Code is retrying a failed API call (overloaded, rate limited, a dropped connection), until the reply
   * comes. Missing: it isn't.
   */
  apiRetry: ApiRetry.optional(),
  /**
   * What the agent waits on of its own, for the working line ("Starting MCP servers", "Codex is checking its reply").
   * Missing: nothing.
   */
  waitLine: z.string().max(200).optional(),
  /**
   * Claude Code's guess at your next message, after a turn ("go", "yes, run the tests"): the message box offers it as
   * a quick reply. Gone once the next turn starts. Missing: none (the first turn, plan mode, near a usage limit).
   */
  suggestion: z.string().optional(),
  /** Auto picked the model this session started on (null or missing: it didn't). */
  autoPick: AutoPick.nullable().optional(),
  /** Auto is still picking the model this session starts on; your first message waits for it. */
  autoChoosing: z.boolean().optional(),
  /** Seshboard is still making the new session's worktree; Claude Code starts in it once it is there. Missing: it isn't. */
  preparing: z.boolean().optional(),
  /** Its profile is at a plan usage limit: what is queued waits, and new sessions in the profile wait too. */
  usageLimit: UsageLimitHit.nullable().optional(),
  /**
   * Keep awake until done (#241): the computer doesn't sleep until this session is done, background tasks and Up next
   * included. The flag goes by itself once it is. Missing: off.
   */
  keepAwake: z.boolean().optional(),
  /** Another provider runs it (GitHub Copilot), through its driver; missing: Claude Code. */
  provider: z.enum(OPTIONAL_PROVIDERS).optional(),
  /** What another provider's session has spent, in that provider's unit (Copilot's premium requests). */
  providerUsage: z.object({ amount: z.number(), unit: z.string() }).optional(),
});
export type SessionHostInfo = z.infer<typeof SessionHostInfo>;

/**
 * Seshboard's approval card (docs/seshboard-tools.md): a tool on a session's `seshboard` server wants to save or start
 * something. The card shows what matters for its kind, in full, and you allow, deny or open it in the editor.
 */
export const APPROVAL_KINDS = ['pipeline', 'trigger', 'schedule', 'action', 'pause', 'delete', 'run', 'later', 'worktrees', 'handOff', 'clone', 'canvas', 'link', 'message', 'folder'] as const;
export const APPROVAL_EDITORS = ['pipeline', 'trigger', 'schedule', 'action'] as const;
export type ApprovalEditor = (typeof APPROVAL_EDITORS)[number];
/** A picker on an approval card: one value out of a few, set to `value` until picked. */
export const ApprovalChoice = z.object({ key: z.string().max(60), label: z.string().max(200), value: z.string().max(100), options: z.array(z.object({ value: z.string().max(100), label: z.string().max(200), detail: z.string().max(300).nullable() })).min(1).max(12) });
export type ApprovalChoice = z.infer<typeof ApprovalChoice>;
export const ApprovalCard = z.object({
  kind: z.enum(APPROVAL_KINDS),
  /** The main button: "Save", "Run", "Delete". */
  allowLabel: z.string().max(40),
  /** The preview, one line each; `depth` indents a line under the one before (a pipeline's steps). */
  lines: z.array(z.object({ text: z.string().max(300), detail: z.string().max(300).nullable(), depth: z.number().int().min(0).max(3) })).max(60),
  /** Text shown in full, never cut: a prompt, a command, a filter written by the agent. */
  blocks: z.array(z.object({ label: z.string().max(80), text: z.string().max(40_000) })).max(12),
  /** Choices that change what is saved, each unticked unless `checked`: what goes without you, or watches at once. */
  options: z.array(z.object({ key: z.string().max(60), label: z.string().max(200), detail: z.string().max(300).nullable(), checked: z.boolean() })).max(12),
  /**
   * Pickers that change what is started: one value out of a few, set to `value` until you pick another (run_pipeline's
   * tool for the steps). The answer sends the picked values by `key` (`ApprovalReply.choices`); the engine checks them
   * against what it offered.
   */
  choices: z.array(ApprovalChoice).max(4).optional(),
  /** Open in editor: the editor it opens, filled in with `draft`. Null: none. */
  editor: z.enum(APPROVAL_EDITORS).nullable(),
  /** What the editor opens with: the draft as the save RPC takes it, plus its project. */
  draft: z.json().nullable(),
  /** A canvas's icon (save_canvas), drawn on the card as the rails will draw it. */
  icon: z.union([z.object({ kind: z.literal('lucide'), name: z.enum(CANVAS_ICONS) }), z.object({ kind: z.literal('svg'), svg: z.string().max(16_384) })]).nullable().optional(),
});
export type ApprovalCard = z.infer<typeof ApprovalCard>;

/** How you answered an approval card: the options you ticked, or what the editor saved (`saved`). Sent as `updatedInput`. */
export interface ApprovalReply {
  options?: Record<string, boolean>;
  /** What you picked in the card's pickers, by key (`ApprovalCard.choices`). */
  choices?: Record<string, string>;
  /** Open in editor: you saved it there; its id and name. */
  saved?: { id: string; name: string };
}

/**
 * A tool asks on an approval card: its full name (`mcp__seshboard__save_pipeline`), its input, and the card. `title`
 * goes after the agent's name, which the host that runs the session puts first ("wants to save a pipeline: …").
 */
export interface ApprovalAsk {
  tool: string;
  input: Record<string, unknown>;
  title: string;
  description: string;
  card: ApprovalCard;
  /** The card also offers Always allow, with what that covers ("Allow … on mystic in app"). Left out: only this once. */
  alwaysLabel?: string | null;
}

/** Your answer: allowed with what you ticked or saved, or denied with what you typed instead (`message`). */
export interface ApprovalAnswer {
  allowed: boolean;
  message: string | null;
  reply: ApprovalReply;
  /** You picked Always allow, on a card that offered it (`ApprovalAsk.alwaysLabel`). */
  always?: boolean;
}

/** Reads an approval card's answer from the decision's `updatedInput`, whatever came. */
export function approvalReplyOf(input: unknown): ApprovalReply {
  const record = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const options: Record<string, boolean> = {};
  if (record.options && typeof record.options === 'object') for (const [key, value] of Object.entries(record.options)) if (typeof value === 'boolean') options[key] = value;
  const choices: Record<string, string> = {};
  if (record.choices && typeof record.choices === 'object') for (const [key, value] of Object.entries(record.choices)) if (typeof value === 'string' && value.length <= 100) choices[key] = value;
  const saved = record.saved && typeof record.saved === 'object' ? (record.saved as Record<string, unknown>) : null;
  return { options, ...(Object.keys(choices).length ? { choices } : {}), ...(saved && typeof saved.id === 'string' ? { saved: { id: saved.id, name: typeof saved.name === 'string' ? saved.name : saved.id } } : {}) };
}

/** One field of an MCP server's form: flat values only, as the MCP spec allows. Every text is the server's, untrusted. */
export const ElicitationField = z.object({
  key: z.string().max(200),
  label: z.string().max(200),
  description: z.string().max(1000).nullable(),
  kind: z.enum(['text', 'number', 'integer', 'boolean', 'choice']),
  required: z.boolean(),
  /** A choice's values and their labels. */
  options: z.array(z.object({ value: z.string().max(500), label: z.string().max(200) })).max(100).optional(),
  default: z.union([z.string().max(2000), z.number(), z.boolean()]).nullable(),
});
export type ElicitationField = z.infer<typeof ElicitationField>;

/**
 * An MCP server asks you something in the middle of a tool call (an elicitation): a form to fill in, or a page to open
 * (`url`, `host`: its full host, shown before Open). Accept sends the form's values as the decision's `updatedInput`;
 * Deny declines. `refused`: why Seshboard won't show it (a secret, a field it can't show), so Decline is the only answer.
 */
export const ElicitationCard = z.object({
  server: z.string().max(200),
  message: z.string().max(4000),
  mode: z.enum(['form', 'url']),
  fields: z.array(ElicitationField).max(30),
  url: z.string().max(4096).nullable(),
  host: z.string().max(300).nullable(),
  refused: z.string().max(300).nullable(),
  /** Who asks: an MCP server (the default), or a command the agent runs (a Copilot shell prompt: `server` is the program). */
  source: z.enum(['mcp', 'command']).optional(),
});
export type ElicitationCard = z.infer<typeof ElicitationCard>;

export const PermissionRequest = z.object({
  requestId: z.string(),
  sessionId: z.string(),
  toolName: z.string(),
  toolUseId: z.string().nullable(),
  input: z.json(),
  /** `input` is shorter than what Claude sent (a very long string): Allow approves all of it, so the card says so. */
  truncated: z.boolean().optional(),
  /** Claude Code's own prompt text, e.g. "Claude wants to run npm test". */
  title: z.string().nullable(),
  description: z.string().nullable(),
  decisionReason: z.string().nullable(),
  blockedPath: z.string().nullable(),
  /** What "Always allow" would do, in a few words for its button, e.g. `Allow npm test commands here`. Null when not offered. */
  alwaysLabel: z.string().nullable(),
  /** Everything "Always allow" saves, one change a line with where it goes (`Allow Bash(npm test:*) in this project (just you)`), for its tooltip. */
  alwaysDetail: z.string().optional(),
  /** The card also offers "Allow for this session" (the browser tools' cards): kept in memory until the engine restarts. */
  sessionAllow: z.boolean().optional(),
  /**
   * A companion's call that reaches outside its projects and folders: the card also offers "Always allow" this folder,
   * which adds it to the companion's folders (its reach becomes Its projects and these folders) and allows the call.
   */
  alwaysFolder: z.string().optional(),
  /** What the call does, in words, for the line under the title (a browser card's "Click “Sign in”"); the input otherwise. */
  detail: z.string().optional(),
  /** Set when a subagent asked. */
  agentId: z.string().nullable(),
  createdAt: z.number(),
  /** Seshboard's approval card for one of its own tools: the card shows this instead of the tool's input. */
  approval: ApprovalCard.optional(),
  /** An MCP server's question (`ELICITATION_TOOL` in attention.ts): the card shows its form or link instead of a tool's input. */
  elicitation: ElicitationCard.optional(),
});
export type PermissionRequest = z.infer<typeof PermissionRequest>;

export const PermissionDecision = z.discriminatedUnion('behavior', [
  z.object({
    behavior: z.literal('allow'),
    /** Apply Claude Code's suggested rule so it doesn't ask again. */
    always: z.boolean().default(false),
    /** "Allow for this session", on a card that offers it (`sessionAllow`). */
    session: z.boolean().optional(),
    /** "Always allow" the card's folder (`alwaysFolder`), for a companion. */
    folder: z.boolean().optional(),
    /** Replaces the tool input, e.g. AskUserQuestion answers or an edited command. */
    updatedInput: z.record(z.string(), z.json()).optional(),
  }),
  z.object({
    behavior: z.literal('deny'),
    message: z.string().default('The user declined this action.'),
    /** Also stop the current turn. */
    interrupt: z.boolean().default(false),
  }),
]);
export type PermissionDecision = z.input<typeof PermissionDecision>;

/** Incremental output of the block Claude is writing right now (cleared when the block is complete). */
export const StreamDelta = z.object({
  sessionId: z.string(),
  kind: z.enum(['text', 'thinking', 'tool', 'clear']),
  /** Text to append for text/thinking; the tool name for `tool`. */
  text: z.string(),
});
export type StreamDelta = z.infer<typeof StreamDelta>;

/** The most a tool's live output keeps: its last characters, about a screen of a build's lines. */
export const TOOL_OUTPUT_TAIL = 4_000;

/**
 * What a running tool shows while it runs, by its card's `tool_use` id: the tail of what a command printed so far
 * (`output`), or the latest status line of an MCP call (`progress`). Null `text`: it ended, its result has the rest.
 */
export const ToolOutput = z.object({
  sessionId: z.string(),
  toolUseId: z.string(),
  kind: z.enum(['output', 'progress']),
  text: z.string().max(TOOL_OUTPUT_TAIL).nullable(),
});
export type ToolOutput = z.infer<typeof ToolOutput>;

export const ImageAttachment = z.object({
  type: z.literal('image'),
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']),
  /** Base64 without the data: prefix. ~7.5 MB of image max. */
  data: z.string().max(10_000_000),
  name: z.string().max(200).optional(),
});
export type ImageAttachment = z.infer<typeof ImageAttachment>;

export const SlashCommand = z.object({
  name: z.string(),
  description: z.string(),
  argumentHint: z.string(),
});
export type SlashCommand = z.infer<typeof SlashCommand>;

export const ModelOption = z.object({
  value: z.string(),
  /** The full model id an alias resolves to (`opus` → `claude-opus-…`), so a running session's model can be matched to its row. */
  resolvedModel: z.string().optional(),
  displayName: z.string(),
  description: z.string(),
  supportsEffort: z.boolean(),
  /** The effort levels it takes, when it says (GitHub Copilot's models); every level otherwise. */
  efforts: z.array(Effort).optional(),
  /** It can run in fast mode. Missing: it can't (never assumed, since fast mode bills differently). */
  supportsFastMode: z.boolean().optional(),
});
export type ModelOption = z.infer<typeof ModelOption>;

/**
 * A branch a new worktree starts from, which the engine makes itself (`git/worktreeFrom.ts`): Claude Code's own setting
 * only knows `fresh` and `head`. With `pullRequest`, the branch is that pull request's: it is fetched first
 * (`pull/<n>/head`, which works for forks too) and the worktree works on it, at the pull request's latest commit.
 */
export const WorktreeBranchBase = z.object({
  branch: z.string().min(1).max(250).refine(isBranchName, 'Not a branch name git takes'),
  /** Start from this remote's copy of the branch (`origin/dev`), fetched first, rather than the local branch. */
  remote: z.string().regex(/^[A-Za-z0-9._][A-Za-z0-9._-]{0,99}$/, 'Not a remote name').optional(),
  pullRequest: z.number().int().positive().optional(),
  /** The pull request is from a fork: its branch isn't on this repository's remote, so the worktree tracks nothing. */
  fork: z.boolean().optional(),
  /**
   * A pull request's branch checked out in another folder (the session that wrote it, an earlier review): `ownBranch`
   * makes the worktree a branch of its own from the pull request's latest commit, tracking nothing, instead of refusing.
   * A trigger's review asks for it: a push from there doesn't update the pull request.
   */
  ifTaken: z.literal('ownBranch').optional(),
});
export type WorktreeBranchBase = z.infer<typeof WorktreeBranchBase>;

/**
 * A worktree base as New session, a project's defaults, the queue and triggers keep it: `fresh`, `head`, or a branch's
 * full ref (`refs/heads/dev`, `refs/remotes/origin/dev`). `worktreeRequestBase` turns it into what `session.create` takes.
 */
export const WorktreeBaseSchema = z.custom<WorktreeBase>(isWorktreeBase, 'Choose fresh, head or a branch');

export const WorktreeRequest = z.object({
  name: z.string().regex(/^[A-Za-z0-9._-]{1,60}$/, 'Use letters, digits, dot, dash or underscore'),
  /** `fresh` = from origin's default branch (Claude Code's default); `head` = from the current local HEAD; or a branch. */
  baseRef: z.union([z.enum(['fresh', 'head']), WorktreeBranchBase]),
});
export type WorktreeRequest = z.infer<typeof WorktreeRequest>;
/** A worktree Claude Code makes itself (`--worktree`): from origin's default branch or the local HEAD. */
export type ClaudeWorktreeRequest = WorktreeRequest & { baseRef: 'fresh' | 'head' };

export const ProjectInspection = z.object({
  path: z.string(),
  /** True only for a folder. */
  exists: z.boolean(),
  /** The path is a file, so `exists` is false; New session says so instead of "no longer exists". */
  isFile: z.boolean().optional(),
  isGitRepo: z.boolean(),
  root: z.string(),
  branch: z.string().nullable(),
});
export type ProjectInspection = z.infer<typeof ProjectInspection>;

/** A folder offered while typing a path in New session (`fs.folders`). */
export const FolderEntry = z.object({
  name: z.string(),
  path: z.string(),
  /** The folder is the top of a git checkout. */
  isGit: z.boolean(),
  branch: z.string().nullable(),
});
export type FolderEntry = z.infer<typeof FolderEntry>;

/**
 * Why the Files panel leaves a folder closed, or dims an entry: git ignores it, it is dependencies or build output that
 * git doesn't ignore (`heavy`), or neither (`plain`, a guarded folder in the home folder or a repository in this one).
 */
export const FilesEntryKind = z.enum(['ignored', 'heavy', 'plain']);
export type FilesEntryKind = z.infer<typeof FilesEntryKind>;

/** The Files panel's tree (`files.tree`): paths relative to the folder, with `/`. */
export const FilesTree = z.object({
  files: z.array(z.string()),
  /** Files git ignores, outside the closed folders. */
  ignored: z.array(z.string()),
  /** Folders nothing has looked into: `files.folder` reads one when the user opens it. */
  closed: z.array(z.object({ path: z.string(), kind: FilesEntryKind })),
  truncated: z.boolean(),
});
export type FilesTree = z.infer<typeof FilesTree>;

/** One level of a closed folder (`files.folder`). */
export const FilesFolder = z.object({
  entries: z.array(z.object({ name: z.string(), dir: z.boolean(), kind: FilesEntryKind })),
  truncated: z.boolean(),
});
export type FilesFolder = z.infer<typeof FilesFolder>;

export const EditorInfo = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['editor', 'terminal', 'finder']),
  /** The app's bundle (macOS) or program (Windows), whose icon the app shows next to its name. Left out when there is none to show. */
  icon: z.string().optional(),
});
export type EditorInfo = z.infer<typeof EditorInfo>;

/** A file icon theme an editor (VS Code, Cursor, …) has installed (`fileIcons.themes`). */
export const FileIconThemeInfo = z.object({
  /** `publisher.extension/theme`, what the `fileIconTheme` preference saves. */
  id: z.string(),
  label: z.string(),
  /** The editor it was found in, such as "VS Code". */
  editor: z.string(),
});
export type FileIconThemeInfo = z.infer<typeof FileIconThemeInfo>;

const IconMap = z.record(z.string(), z.string());

/**
 * Which icon a file or folder gets, as VS Code's icon themes say it: icon ids by file name, extension (without the
 * dot, `test.ts` before `ts`), folder name and language. Names are in lower case.
 */
export const FileIconAssociations = z.object({
  file: z.string().optional(),
  folder: z.string().optional(),
  folderExpanded: z.string().optional(),
  fileExtensions: IconMap.optional(),
  fileNames: IconMap.optional(),
  folderNames: IconMap.optional(),
  folderNamesExpanded: IconMap.optional(),
  languageIds: IconMap.optional(),
});
export type FileIconAssociations = z.infer<typeof FileIconAssociations>;

/** A loaded file icon theme (`fileIcons.theme`); the icons themselves come from `fileIcons.icons`. */
export const FileIconTheme = z.object({
  id: z.string(),
  label: z.string(),
  /** The theme shows open and closed folder icons in place of the arrows, as VS Code does with it. */
  hidesExplorerArrows: z.boolean(),
  base: FileIconAssociations,
  /** What changes in light mode. */
  light: FileIconAssociations.nullable(),
  /** The language of a file, by extension (without the dot) and by name, both in lower case. */
  languages: z.object({ extensions: IconMap, fileNames: IconMap }),
});
export type FileIconTheme = z.infer<typeof FileIconTheme>;
