import type { ApiRetry, BackgroundTask, Capabilities, Effort, ImageAttachment, LiveStatus, LiveStep, ModelOption, OptionalProvider, PermissionDecision, PermissionMode, PermissionRequest, ProviderMode, ProviderQuota, RewindResult, SlashCommand, StreamDelta, TokenCounts, UsageSnapshot } from '@seshboard/protocol';
import { RpcError } from '@seshboard/protocol';
import type { SessionSource } from '../claude/sessionSource.ts';
import type { AskText, AskUsage } from '../host/sideQuestions.ts';
import type { RawSessionMessage } from '../claude/transcript.ts';
import type { ToolOutputUpdate } from '../host/toolOutputs.ts';
import type { RunScope } from '../companions/lookGuard.ts';

/** How a provider keeps its sessions on disk, as far as the session index needs to know. */
export interface ProviderFiles {
  /**
   * The session a changed file belongs to (its path relative to the provider's folder, as the folder's watcher reports
   * it), and the file that stands for the session; null for any other file.
   */
  sessionOf(relativePath: string): { sessionId: string; file: string } | null;
  /** Every session's file, by session id: what a full scan finds. */
  files(): Map<string, string>;
}

/**
 * Everything Seshboard knows about one agent besides Claude Code. Adding a provider is one module that returns this,
 * its id and name in `@seshboard/protocol`'s `providerConstants.ts`, and one line in `registry.ts`; the session index,
 * the sidebar, search, the transcript view and Settings › Profiles take it from there (docs/providers.md).
 *
 * `source` lists and reads sessions. `driver`, when a provider has one, starts and steers them; without it the
 * provider's sessions are read-only.
 */
export interface ProviderAdapter {
  id: OptionalProvider;
  /** The profile it is (Settings › Profiles): one adapter per profile, each with its own folder, runtime and login. */
  profileId: string;
  /** The profile's config folder (`COPILOT_HOME`, `CODEX_HOME`), which its CLI runs with. */
  home: string;
  /**
   * The environment that points its CLI at `home` (`{ CODEX_HOME: home }`), for a terminal of the profile and its Sign in.
   * Left out: the CLI's own default folder.
   */
  homeEnv?: Record<string, string>;
  /** The folder its sessions are in. Watched once the provider is allowed; Seshboard never creates or writes it. */
  folder: string;
  files: ProviderFiles;
  /**
   * Lists and reads its sessions, as Claude Code's transcript messages (`RawSessionMessage`). With `fork` and `rename`,
   * its sessions can be forked (Fork, Edit and resend) and renamed while they don't run here.
   */
  source: SessionSource;
  /** The command that continues a session in the provider's own CLI, with `{sessionId}` where the id goes. */
  resumeCommand: string;
  /** The command that signs in with the provider's own CLI, run in a terminal with the profile's environment. */
  signInCommand?: string;
  /** Starts and steers its sessions. Optional: a provider without one is read-only. */
  driver?: ProviderDriver;
  /** Whether its CLI is installed and signed in, for a provider without a driver (one with a driver asks the driver). */
  status?(): Promise<DriverStatus>;
  /** Stops what it runs to read its sessions (Codex's `app-server`), when the profile goes or the app quits. */
  dispose?(): Promise<void>;
  /**
   * The login shell answered late, so the environment it looks and runs in changed: its CLI is looked up again, and what
   * it runs starts again once nothing uses it (a running session goes on). Settles once what still ran is gone: until
   * then a status can be the old one's.
   */
  environmentChanged?(): Promise<void> | undefined;
  /** The session is open in the provider's own app right now (not through Seshboard), so it can't be resumed here. */
  inUse?(sessionId: string): Promise<boolean>;
  /**
   * The sessions among `sessionIds` open in the provider's own app right now, and how they are: the sidebar shows them
   * working or waiting, as it does Claude Code sessions in a terminal.
   */
  live?(sessionIds: readonly string[]): Promise<Array<{ sessionId: string; pid: number; status: LiveStatus; updatedAt: number | null }>>;
  /** A subagent's own conversation, by the tool call that started it (the Agents panel); empty while it has none. */
  subagent?(sessionId: string, toolUseId: string): Promise<{ agentType: string | null; messages: RawSessionMessage[] }>;
  /**
   * What Delete moves to the Trash for a session (its folder in the provider's, Codex's rollout file), all inside `home`.
   * Without it, its sessions can't be deleted here.
   */
  trashPaths?(sessionId: string): string[];
}

/** The provider's CLI as Settings › Profiles shows it: its driver's status, else the adapter's own; null without either. */
export function providerStatus(adapter: ProviderAdapter, open?: boolean): Promise<DriverStatus> | null {
  return adapter.driver?.status(open) ?? adapter.status?.() ?? null;
}

/** Stops an adapter's runtime and whatever else it runs. Never throws. */
export async function disposeProvider(adapter: ProviderAdapter): Promise<void> {
  await Promise.all([adapter.driver?.dispose().catch(() => {}), adapter.dispose?.().catch(() => {})]);
}

/**
 * Whether the provider's CLI can run sessions here. Signing in is the provider's own business: Seshboard never asks
 * for, stores or passes a credential, and only says how to sign in with the provider's CLI.
 */
export interface DriverStatus {
  /** Its CLI was found (the path, else null). */
  binary: string | null;
  version: string | null;
  signedIn: boolean;
  /** Who it is signed in as, in the provider's words (`estruyf (via gh)`). */
  account: string | null;
  /** The account's login name (`estruyf`), when the provider says it. */
  login: string | null;
  /** What to do when it can't run: install it, or sign in with its CLI. Null when it can. */
  problem: string | null;
  /** `problem` is only that it isn't signed in: its Sign in fixes it, so the app offers that where it stopped (`blocked.ts`). */
  needsSignIn?: boolean;
  /** `open` only: the account is still being read, so asking again waits for it. */
  accountPending?: boolean;
}

/** What `send` fails with when the provider took the message for the turn under way, which ended (a Stop, a crash) before it read it. */
export class UnreadError extends RpcError {
  constructor(message: string) {
    super('PROVIDER_FAILED', message);
  }
}

/** What a running session tells Seshboard, in the shapes Claude Code's sessions use (`HostEvents`). */
export interface DriverEvents {
  /** Text, thinking or a tool name as it streams; `clear` when a complete message replaces it. */
  stream(delta: Omit<StreamDelta, 'sessionId'>): void;
  /**
   * Complete messages, as the session's reader will read them from disk later. `keep`: the provider doesn't write
   * these to its file (a slash command's answer): Seshboard keeps them and puts them back when it reads the session.
   */
  messages(messages: RawSessionMessage[], options?: { keep?: boolean }): void;
  /** The turn started, ended, or failed (with the provider's message). */
  state(state: 'running' | 'idle' | 'error', error?: string): void;
  /**
   * The turn about to fail was stopped by a usage limit of the account (Codex's, Vibe's allowance, Copilot's premium
   * requests): said just before `state('error')`, so the profile is at the limit, its queues wait, and the session
   * offers to resume. `resetsAt` (ms) when the provider says when it resets; `resumes: false` when nothing should
   * resume by itself (a monthly allowance, a spend limit). Said again after the error for the same failure (a reset
   * that was read late), it merges into the limit.
   */
  limit?(stop: { kind: string | null; resetsAt: number | null; message: string | null; resumes?: boolean }): void;
  /**
   * Messages `send` handed to the turn under way that the provider never read, as the turn was stopped first: they go
   * back to Up next. By the ids `send` returned (a driver that says this gives each message its own), in the order they were sent; said before the turn's end.
   * `own`: messages the driver sent by itself, by their text (Codex's answer to a plan).
   */
  dropped?(ids: string[], own?: string[]): void;
  /** The provider asks before a tool runs; `respond` on the session answers it. */
  permission(request: Omit<PermissionRequest, 'sessionId'>): void;
  /** A request was answered or dropped (the turn was stopped). */
  permissionDone(requestId: string): void;
  /**
   * How full the context is (`categories`: what fills it, when the provider says), and what the session has spent in
   * the provider's own unit (Copilot's premium requests).
   */
  usage(usage: { contextTokens?: number; contextMax?: number; categories?: Array<{ name: string; tokens: number }>; spent?: { amount: number; unit: string } }): void;
  /** The session's model changed (by a command, or the provider's Auto picking one). */
  model(model: string): void;
  /** The session's mode changed by itself (Copilot leaving Plan mode once you approve its plan, or a command). */
  mode?(mode: PermissionMode): void;
  /** The work it keeps running in the background now (shell commands, agents), for the pill and the panel. */
  tasks?(tasks: BackgroundTask[]): void;
  /** The provider is summarising the conversation to make room (the session shows "Compacting"). */
  compacting?(on: boolean): void;
  /** The provider is retrying a failed model call (null: it got through); the session shows the retry line. */
  apiRetry?(retry: ApiRetry | null): void;
  /** The call it is in now (null: between calls), for the session's "now" line. */
  step?(step: LiveStep | null): void;
  /**
   * A running tool's live output, by its card's `tool_use` id: text it printed (`append`) or its latest status line
   * (`progress`). Null when it ended (its result has the output). Seshboard keeps a tail and sends it a few times a second.
   */
  toolOutput?(toolUseId: string, update: ToolOutputUpdate): void;
  /** What the agent waits on of its own (starting its MCP servers, a safety check), for the working line; null: nothing. */
  waiting?(text: string | null): void;
  /** The provider's guess at your next message, after a turn (null: none); the message box offers it as a quick reply. */
  suggestion?(text: string | null): void;
}

/** An MCP server an agent starts as a process and talks to over stdio (Seshboard's `visualize`). */
export interface McpStdioServer {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface DriverSessionConfig {
  cwd: string;
  /** Resume this session; a new one when missing. */
  resume?: string;
  model: string | null;
  /** For a model that takes it (`ModelOption.supportsEffort`); the provider's default otherwise. */
  effort?: Effort | null;
  /** One of the driver's `modes`. */
  permissionMode: PermissionMode;
  /** Only tools that read (a pipeline's read-only step): the driver approves nothing else by itself, whatever the mode. */
  readOnly?: boolean;
  /** A pipeline step, a trigger or a schedule started it: nobody reads it while it runs, so it asks the agent for nothing a reader would use (Copilot's suggested reply). */
  unattended?: boolean;
  /** MCP servers of Seshboard's the session gets besides its own, by name (Visuals in replies: `visualize`). */
  mcpServers?: Record<string, McpStdioServer>;
  /** Text for after the provider's own system prompt (Skim's marks), for a driver that takes it. */
  appendSystem?: string;
  /**
   * What this session itself reads after the provider's system prompt: an orchestrator's role, a project's
   * instructions for the sessions its orchestrator starts (docs/orchestrator.md).
   */
  instructions?: string;
  /**
   * The personal memory (docs/device-sync.md, Shared memory for every tool): what the session reads about it (its
   * index, with full paths, and how to add to it), and its folder, which the session may read and write.
   */
  personalMemory?: { text: string; dir: string };
  /**
   * A note for the turn that runs now, asked after each step (a companion's chat, `chatTurns.ts`; null for none). Only a
   * driver with `turnNotes` asks: the agent reads it with that step's result, and no message shows.
   */
  turnNote?(): string | null;
}

/** One running session of a provider. */
export interface DriverSession {
  readonly sessionId: string;
  /**
   * Sends a message; resolves once the provider took it. Returns the message's id. `steer` hands it to the turn under
   * way at its next step instead of after it.
   */
  send(text: string, attachments: readonly ImageAttachment[], steer?: boolean): Promise<string>;
  /** False while the turn under way takes no message (Vibe's compaction): a steer waits in Up next instead. Missing: it can. */
  canSteer?(): boolean;
  /** Switches to another of the driver's `modes`. */
  setMode(mode: PermissionMode): Promise<void>;
  /**
   * The provider's slash commands for this session, for the message box's `/` list. A message that starts with one
   * runs it (`send`): a command that answers in words without a turn ends with `state('idle')`.
   */
  commands(): Promise<SlashCommand[]>;
  /** What the session can use (Tools): its MCP servers, agents and skills. */
  capabilities(): Promise<Capabilities>;
  /** Has the provider read the session's skills again (Reload skills), so a skill added meanwhile shows in `commands()`. */
  reloadSkills?(): Promise<void>;
  /** Turns one of its MCP servers on or off, or connects it again. */
  mcp(server: string, action: 'enable' | 'disable' | 'reconnect'): Promise<void>;
  /** Stops the current turn. */
  interrupt(): Promise<void>;
  setModel(model: string | null): Promise<void>;
  /** Sets the reasoning effort of its model (null: the model's default). */
  setEffort?(effort: Effort | null): Promise<void>;
  /** Renames it, in the provider's own list too. */
  rename?(title: string): Promise<void>;
  /**
   * Goes back to before one of your messages (`messageId`): the conversation from there is dropped and the files the
   * provider changed since are restored. `dryRun` says what would change. Refused while a turn runs.
   */
  rewind?(messageId: string, dryRun: boolean): Promise<RewindResult>;
  /** Stops one of its background tasks (`DriverEvents.tasks`). */
  stopTask?(taskId: string): Promise<void>;
  respond(requestId: string, decision: PermissionDecision): void;
  /** Lets go of the session (it stays on disk, to resume later). */
  close(): Promise<void>;
}

export interface ProviderDriver {
  /**
   * Seshboard's permission modes this provider has, with what each means for it (its own words where it differs from
   * Claude Code's). The message box offers these; the first is the default.
   */
  modes: ProviderMode[];
  /** Hands `DriverSessionConfig.turnNote` to a running turn, unseen in the conversation and without stopping a step. */
  turnNotes?: boolean;
  /**
   * `open`: Settings is showing this profile. A provider whose account read is costly (Vibe's starts a session, and so
   * the config's MCP servers) reads it only then, else it answers with its last read.
   */
  status(open?: boolean): Promise<DriverStatus>;
  /** The account's premium requests this period (Copilot's), when the provider has them. */
  quota?(): Promise<ProviderQuota | null>;
  /**
   * The account's rate limits as Claude Code's plan usage (Codex's 5-hour and weekly windows), when the provider has
   * them: `usage.get` answers with it for the profile, `error` saying why there are none (signed out, an API key) or
   * why the last read failed. `refresh` reads now instead of reusing a read from the last minute. `open`: a view that
   * shows this profile's usage is open (the Usage view); a provider whose read is costly (Vibe's) reads only then or on
   * `refresh`, else it answers with its last read, which says when it was made (`fetchedAt`).
   */
  planUsage?(refresh: boolean, maxAgeMs?: number, open?: boolean): Promise<{ usage: UsageSnapshot | null; error: string | null }>;
  /** Hears every change of `planUsage` the provider reports by itself, for `usage.changed`. Returns the function that stops. */
  onPlanUsage?(listener: (usage: UsageSnapshot | null) => void): () => void;
  models(): Promise<ModelOption[]>;
  /** The slash commands a new session has, before one runs here. */
  commands(): Promise<SlashCommand[]>;
  /**
   * What a session not running here can use in `cwd` (Tools, `live: false`), read without starting anything (no MCP
   * server of the user's). Without it, Tools shows only its commands until the session runs here.
   */
  capabilities?(cwd: string): Promise<Capabilities>;
  start(config: DriverSessionConfig, events: DriverEvents): Promise<DriverSession>;
  /**
   * The provider saves the system text with the session when it starts and takes no other on a resume (Antigravity's),
   * so a restart can't bring a text that changed since: `systemOutdated` doesn't close an idle session for it.
   */
  keepsSystemText?: boolean;
  /**
   * Ask about this session: a throwaway fork of it answers `prompt` with tools that only read, beside whatever the
   * session does, and nothing reaches its conversation. `onFork` names the fork as soon as it exists (to keep it out of
   * the sidebar); it is gone when this resolves. `spent`: what the answer cost in the provider's unit.
   */
  ask?(params: { sessionId: string; cwd: string; model: string | null; prompt: string; onText(text: AskText): void; onFork(forkId: string): void }): Promise<{ answer: string | null; error?: string; spent: number }>;
  /**
   * A companion's background look (#424): one turn in a throwaway fork of its session, as Ask's, with Seshboard's
   * `server` for this fork only, and only reading and the server's `tools` allowed (anything else is declined). It is
   * gone when this resolves. `spent`: what it cost in the provider's unit, when it says. `usage`: its tokens by model,
   * for Usage under the companion's chat; null when the provider reported none (shown as unknown, never as 0).
   */
  look?(params: { sessionId: string; cwd: string; prompt: string; server: { name: string; config: McpStdioServer }; tools: readonly string[]; /** What it reaches: the folders it may read and the repositories gh may use. A driver that asks about each call checks it. */ scope: RunScope; onFork(forkId: string): void; /** The companion's system text (who it is, its notes index), for a provider that starts the run fresh instead of forking its chat. */ system?: string | null }): Promise<{ answer: string | null; error?: string; spent: number; usage: AskUsage[] | null }>;
  /**
   * One question without a session (Fit with AI), as Claude Code's `HostManager.answerOnce`: `system` and `prompt` are
   * answered with no tools at all (none offered, and any the provider still asks for declined), in a folder with
   * nothing in it, and the throwaway session is deleted after. `onStart` names it before it exists (to keep it out of
   * the sidebar). `model` null: the provider's default. `usage`: its tokens by model, null when the provider reported
   * none. Only a provider that can turn every tool off has it; Fit with AI is unavailable on the others.
   */
  answerOnce?(params: { model: string | null; system: string; prompt: string; timeoutMs: number; onStart(sessionId: string): void }): Promise<{ answer: string | null; error?: string; usage: AskUsage[] | null }>;
  /** The cheapest model the account has (for a small helper question such as a catch-up summary), null when it can't tell: then `answerOnce` takes the default. */
  cheapModel?(): Promise<string | null>;
  /**
   * MCP Apps (pages an MCP server draws for its tool calls), when the provider shows them (Codex's, Copilot's). A page can be read
   * for any of its sessions; a tool call needs the session running here.
   */
  mcpApps?: {
    /** A resource of the session's server, as `resources/read` gives it (`contents`). `callId`: the call it draws. */
    resource(params: { sessionId: string; server: string; uri: string; callId: string | null }): Promise<unknown[]>;
    /** The server's tools by name, as it lists them (for what an app may call). */
    tools(params: { sessionId: string; server: string }): Promise<Record<string, unknown>>;
    /** Calls one of them; resolves with the `CallToolResult`. */
    callTool(params: { sessionId: string; server: string; tool: string; arguments: unknown }): Promise<unknown>;
  };
  /** Stops the provider's runtime (the app quits). */
  dispose(): Promise<void>;
}
