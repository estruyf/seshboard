/** Vibe's app-server methods Seshboard calls, and their params and results. All keys are camelCase. */

/** `initialize`: who is asking. Every other request before the `initialized` notification fails with `not_initialized`. */
export interface InitializeParams {
  /**
   * `entrypoint` says what kind of client this is. Vibe lets only `cli`, `acp` and `programmatic` connections use the
   * login `vibe --setup` made (Keychain, Mistral sign-in); without it (`unknown`) it reads an API key and nothing else.
   * `programmatic` is the headless host: no titles, no terminal-specific prompt, as with `unknown`.
   */
  clientInfo: { name: string; version: string; entrypoint?: 'cli' | 'acp' | 'desktop' | 'programmatic' | 'unknown' };
  /**
   * What this client takes part in. Vibe delivers nothing it wasn't told the client can take: without
   * `callbackKinds` it refuses its approval and question callbacks outright (a turn then goes on without them).
   */
  capabilities?: { callbackKinds?: Array<'approval' | 'user_input'> };
}

/** `setup/status`: whether Vibe is signed in. Needs no open session. Never hands over the key itself. */
export interface SetupStatus {
  hasApiKey: boolean;
  /** Where the credential lives, for example `os_keyring`. Seshboard never reads it. */
  activeCredentialSource: string | null;
  /** The model new sessions would use. A session's own `model` stands above it: they can differ. */
  activeModel: string | null;
}

/** A session as `session/list` gives it. */
export interface VibeSessionItem {
  id: string;
  /** What the session is called; null when Vibe hasn't named it: the first prompt stands in. */
  title: string | null;
  /** The first prompt. */
  preview: string | null;
  cwd: string | null;
  /** Milliseconds. */
  createdAt: number;
  /** Milliseconds. */
  updatedAt: number;
  /** The session's own model, which can differ from `setup/status`'s `activeModel`. */
  model: string | null;
  /** Set on a subagent's session and on a fork of one: a subagent is told by `subagent_spawn_key` in its `listing-summary.json` (`vibeSubagentCheck`). */
  parentSessionId: string | null;
  rootSessionId: string | null;
  /** Set once Vibe archived it: left out of the list. */
  archivedAt: number | null;
  /** The policy the session runs (a start's or resume's state; left out by older Vibe versions). */
  approvalPolicy?: { name?: string } | null;
  /** What the session has spent so far (`token_usage`): its prompt and completion tokens, cached ones named. */
  tokenUsage: TokenUsage | null;
  /** What the session's context window holds (`context_usage`): what a later `session/context/read` answers too. */
  contextUsage?: TokenUsage | null;
  /**
   * Where the session is now, for a session held by any process (a turn another Vibe is running shows here too):
   * between turns, a turn under way, a turn waiting on an approval or a question, or failed.
   */
  status?: { type: 'idle' | 'running' | 'blocked' | 'failed' | 'archived'; activeTurnId?: string; message?: string };
}

/** What a session's tokens are, as `tokenUsage` and `contextUsage` have them. */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens: number;
}

/** `session/history/list`'s page. */
export interface HistoryPage {
  cursor: string | null;
  limit: number;
  /** Vibe pages newest first unless told `forward`; Seshboard reads oldest first. */
  direction?: 'forward' | 'backward';
}

/** One turn's text block. */
export interface TextBlock {
  type: 'text';
  text: string;
}

/** An entry of a session's history: a prompt, a reply, or a tool call. */
export interface HistoryItem {
  id: string;
  turnId: string;
  /** Milliseconds. */
  createdAt: number;
  type: 'message' | 'effect';
  /** For `type: 'message'`. */
  role?: 'user' | 'assistant' | 'system';
  content?: TextBlock[];
  /** For `type: 'effect'`: the tool call (`toolName` like `file_system.bash`) and how it went. */
  detail?: { toolName?: string; input?: unknown };
  /** `error.message` is on a failed call, `reason` on a cancelled or skipped one. */
  state?: { status?: string; outputText?: string; error?: { message?: string }; reason?: string };
}

/** One of a session's MCP sources: a server (config's or the session's own) or one of Mistral's connectors. */
export interface VibeMcpSource {
  name: string;
  kind?: string;
  status?: string;
  tools?: Array<{ name: string; description?: string | null; enabled?: boolean }>;
  error?: string | null;
  pluginName?: string | null;
}

/** A skill as `skills/list` has it (its text left out). */
export interface VibeSkill {
  name: string;
  description?: string;
  userInvocable?: boolean;
  enabled?: boolean;
}

export interface Methods {
  'setup/status': { params: Record<string, never>; result: SetupStatus };
  'session/list': { params: { cursor?: string | null; limit?: number; cwd?: string; includeArchived?: boolean; sessionIds?: string[] }; result: { items: VibeSessionItem[]; nextCursor: string | null } };
  'session/history/list': { params: { sessionId: string; page?: HistoryPage }; result: { items: HistoryItem[]; nextCursor: string | null } };
  /** Starts a new session. `sessionOnly: true` keeps Seshboard from changing the user's default model. */
  'session/start': { params: SessionStartParams; result: { state: SessionState } };
  /** Opens an existing session (to continue it, or again after the server was stopped). */
  'session/resume': { params: SessionResumeParams; result: { state: SessionState } };
  'turn/start': { params: { sessionId: string; message: ContentBlock[]; clientUserMessageId?: string }; result: { turn: VibeTurn } };
  'turn/steer': { params: { sessionId: string; expectedTurnId: string; message: ContentBlock[]; clientUserMessageId?: string }; result: { accepted: true } };
  'turn/interrupt': { params: { sessionId: string; expectedTurnId: string }; result: { accepted: true } };
  /** Ends the session in the app-server: it closes the connection, so the process goes with it. */
  'session/stop': { params: { sessionId: string }; result: { closed: boolean } };
  /** A mode change mid-session. */
  'session/approvalPolicy/update': { params: { sessionId: string; approvalPolicy: string }; result: Record<string, unknown> };
  /** The model or the effort of a session. `sessionOnly: true` never writes the user's default. */
  'config/model/write': { params: { sessionId: string; modelAlias: string | null; reasoningEffort?: string | null; sessionOnly?: boolean }; result: Record<string, unknown> };
  /** The model catalogue (without a session: the default config's). */
  'config/read': { params: { cwd?: string }; result: { config: { models: ModelConfigView[]; activeModel: ModelConfigView | null } } };
  /** What fills the session's context window: what the meter shows, before the first `session/statsUpdated` arrives. */
  'session/context/read': { params: { sessionId: string }; result: { breakdown: { contextWindow: number; usedTokens: number; measured: boolean } } };
  /** Names a session (`Vibe's own rename). Its answer names it and when. */
  'session/rename': { params: { sessionId: string; title: string }; result: { title: string; updatedAt?: string | null; lastEventId?: number | null } };
  /**
   * Copies a session into a new one, cut at a user message (`entryId`): its whole turn is kept, everything from the
   * next one on is dropped. `attach: false` leaves the copy unattached: Seshboard only reads it back through
   * `session/list`. Its answer's `state.session.id` is the fork's id.
   */
  'session/fork': { params: { sourceSessionId: string; entryId?: string; afterTurnId?: string; attach?: boolean; agentConfig?: { cwd?: string; approvalPolicy?: string; disabledTools?: string[]; mcpServers?: VibeSessionServer[] } }; result: { sourceSessionId: string; state: SessionState } };
  /** What a session's MCP servers publish: each source's `name` is the alias, its tools' `name` the server's own (Vibe publishes `<alias>_<name>`). */
  'mcp/read': { params: { sessionId: string }; result: { mcp: { sources: VibeMcpSource[] } } };
  /** Turns one of the config's servers on or off: Vibe saves `disabled` into its config.toml, so it is not for this session alone. */
  'mcp/toggle': { params: { sessionId: string; name: string; source: 'server'; disabled: boolean }; result: Record<string, unknown> };
  /** Starts the session's MCP servers again. */
  'mcp/refresh': { params: { sessionId: string }; result: Record<string, unknown> };
  /** The skills a session (or, with `cwd`, a folder) has. */
  'skills/list': { params: { sessionId?: string; cwd?: string }; result: { skills: VibeSkill[] } };
  /** Summarises the conversation in place: the session keeps its id and gets a compaction checkpoint. */
  'session/compact': { params: { sessionId: string; extraInstructions?: string }; result: Record<string, unknown> };
  /** What rewinding to one of your messages would restore (`hasFileChanges` and which paths). */
  'session/rewind/read': { params: { sessionId: string; entryId: string }; result: { hasFileChanges: boolean; paths: string[] } };
  /**
   * Goes back to before one of your messages (`entryId`, a user message's): it and everything after is dropped, and
   * with `restoreFiles` the files the dropped turns changed are restored. `inplace` keeps the session: the only way
   * Vibe serves a rewind (`session/fork` is its non-in-place kind). `restoreErrors` names what couldn't be restored.
   */
  'session/rewind': { params: { sessionId: string; entryId: string; restoreFiles?: boolean; inplace?: boolean; stopBackgroundProcesses?: boolean }; result: { message: string; restoreErrors: string[]; restoredPaths: string[]; state: SessionState; sessionLog: unknown } };
  /**
   * The sessions a process holds right now, as a snapshot (it also subscribes the connection to changes, which
   * Seshboard ignores): which one holds each (`leaseHolder.processId`). A session nobody holds is not listed.
   */
  'session/lease/subscribe': { params: Record<string, never>; result: { held: Array<{ sessionId: string; leaseHolder: { processId?: number | null } | null }> } };
  /** The account behind the session: its plan and monthly budget (`vibeAccount.ts` reads it loosely). Needs an open session. */
  'account/read': { params: { sessionId: string }; result: { account: unknown } };
  /** Who is signed in. Needs an open session. */
  'identity/read': { params: { sessionId: string }; result: { identity: unknown } };
  /** A card's answer, after `callback/call` was acknowledged. */
  'callback/result': { params: { sessionId: string; result: { callbackId: string; output: CallbackOutput } }; result: Record<string, unknown> };
}

/** One block of a turn's message: its text, or a pasted image as inline data (Vibe's `ImageContentBlock`). */
export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; attachment: { source: { kind: 'inline'; data: string } | { kind: 'file'; path: string }; alias: string; mimeType: string } };

/** `session/start`'s params: the folder, the policy, the model of this session alone. */
/** Seshboard's own MCP servers for one session (`agentConfig.mcpServers`, Vibe's `SessionMCPStdioServer`). */
export interface VibeSessionServer {
  transport: 'stdio';
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface SessionStartParams {
  /** `disabledTools`: names (globs) of Vibe's tools the session doesn't offer, added to the config's own `disabled_tools`. */
  agentConfig: { cwd: string; approvalPolicy?: string; instructions?: string; mcpServers?: VibeSessionServer[]; accessRoots?: string[]; disabledTools?: string[] };
  model?: string;
  reasoningEffort?: string;
  /** Always true from Seshboard: a model picked here never becomes the user's default. */
  sessionOnly?: boolean;
}

/** `session/resume`'s params. */
export interface SessionResumeParams {
  sessionId: string;
  agentConfig?: { cwd?: string; approvalPolicy?: string; instructions?: string; mcpServers?: VibeSessionServer[]; accessRoots?: string[]; disabledTools?: string[] };
}

/** A turn as the notifications carry it. */
export interface VibeTurn {
  id: string;
  sessionId: string;
  status: 'in_progress' | 'completed' | 'failed' | 'interrupted';
  /** The history entry that holds the message the turn started with (its id in the transcript). */
  inputEntryId: string | null;
  startedAt: number;
  completedAt: number | null;
  error: { message: string; code?: string | null } | null;
}

/** One of Vibe's models, from `config/read`'s catalogue. */
export interface ModelConfigView {
  name: string;
  alias: string;
  displayName: string;
  /** The levels this model takes (`off` never offered). */
  thinkingLevels: string[];
}

/** What a session's entries and turns are at one moment. */
export interface SessionState {
  session: VibeSessionItem;
  history?: HistoryItem[];
  turns?: VibeTurn[];
}

/** The output of an answered callback, sent with `callback/result`. */
export type CallbackOutput =
  | { type: 'approval'; decision: { type: 'approve' | 'approve_for_session' | 'approve_permanently' | 'deny' | 'cancel_turn' } }
  | { type: 'user_input'; result: { answers: Array<{ question: string; answer: string; isOther?: boolean }>; cancelled?: boolean } };
