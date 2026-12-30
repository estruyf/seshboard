import { z } from 'zod';
import { SESSION_NOTE_MAX } from './sessionNote.ts';
import { AbsolutePath } from './absolutePath.ts';
import { Effort, PermissionMode, WorktreeBaseSchema } from './host.ts';
import { SESSION_PROVIDERS } from './providerConstants.ts';
import { MAX_ORCHESTRATOR_INSTRUCTIONS } from './orchestrator.ts';
import { MAX_PLAN_MODE_INSTRUCTIONS } from './projectConstants.ts';
import type { ModelMenuOrder } from './modelMenu.ts';

/** Where a session was started, derived from Claude Code's `entrypoint`. */
export const SessionOrigin = z.enum(['cli', 'desktop', 'ide', 'sdk', 'app', 'unknown']);
export type SessionOrigin = z.infer<typeof SessionOrigin>;

export const WorktreeInfo = z.object({
  /** Folder name under `<repo>/.claude/worktrees/` (or the worktree folder name). */
  name: z.string(),
  /** Current branch checked out in the worktree, read from git. */
  branch: z.string().nullable(),
});
export type WorktreeInfo = z.infer<typeof WorktreeInfo>;

/** One session in the sidebar. Built from the transcript on disk; never the source of truth. */
/**
 * What a session's replies left for its row (Highlights in replies, #535): `decide`, its last reply ends with an open
 * Decision; `deleted`, how many Deleted blocks its replies had; `needs`, the name of a block that marks it as Needs you.
 */
export const SessionHighlights = z.object({ decide: z.boolean(), deleted: z.number().int().min(0), needs: z.string().max(80).nullable() });
export type SessionHighlights = z.infer<typeof SessionHighlights>;

/** A block Seshboard collected (Settings › Conversation › Collected). `restorable`: the paths in it that git can bring back. */
export const CollectedHighlight = z.object({
  id: z.number().int(),
  sessionId: z.string(),
  /** Its session's title, when the session is still there. */
  title: z.string().nullable(),
  token: z.string(),
  body: z.string(),
  cwd: z.string().nullable(),
  at: z.number(),
  restorable: z.array(z.string()),
});
export type CollectedHighlight = z.infer<typeof CollectedHighlight>;

export const SessionSummary = z.object({
  id: z.string(),
  /** Custom title, AI title, or first prompt, in that order. */
  title: z.string(),
  firstPrompt: z.string().nullable(),
  customTitle: z.string().nullable(),
  cwd: z.string().nullable(),
  /** Grouping key: the main repository root (worktrees fold into their repo), or the cwd outside git. */
  projectRoot: z.string(),
  /** Branch recorded in the transcript. For worktree sessions prefer `worktree.branch`. */
  gitBranch: z.string().nullable(),
  worktree: WorktreeInfo.nullable(),
  origin: SessionOrigin,
  createdAt: z.number().nullable(),
  updatedAt: z.number(),
  fileSize: z.number().nullable(),
  tag: z.string().nullable(),
  /** Kept at the top of the list. */
  pinned: z.boolean(),
  /** When the user archived it by hand; new activity after this brings it back to the main list. */
  archivedAt: z.number().nullable(),
  /** When the user unarchived it by hand; it stays in the main list until there's activity after this. */
  restoredAt: z.number().nullable(),
  /** When the user last looked at it in this app. */
  viewedAt: z.number().nullable(),
  /** Changed since the user last looked at it. */
  unread: z.boolean(),
  /** Remind me later: when it comes back (ms). Out of the main list until then, unless Claude needs you or works in it. */
  remindAt: z.number().nullable().optional(),
  /** When the reminder came due: the session shows under Reminders until you open it, mark it done or snooze it again. */
  remindedAt: z.number().nullable().optional(),
  /** The pull request whose merge was handled (moved it to Done once), so Reopen sticks. Stays after a reopen. */
  donePr: z.number().nullable().optional(),
  /** The pull request that put it in Done, while it is still there from that merge ("Merged #123"); null after a reopen. */
  mergedPr: z.number().nullable().optional(),
  /** What's left to do, in your words ("push after review"), one line. Kept in Seshboard's database; null or left out: none. */
  note: z.string().max(SESSION_NOTE_MAX).nullable().optional(),
  /** Started, forked or continued in Seshboard (the default sidebar shows only these). */
  inApp: z.boolean(),
  /** The Claude profile whose config folder holds the transcript (resume and fork use it). */
  profileId: z.string(),
  /**
   * The session (or pipeline run row) it sits under in the sidebar: a pipeline's step under the session it was run
   * from (#179). Kept in Seshboard's database; Claude Code doesn't know about it.
   */
  parentId: z.string().nullable().optional(),
  /**
   * The session it was forked from, as its transcript says (`forkedFrom`, written by Claude Code's forks and the
   * SDK's). Without a parent Seshboard or the Claude app set, it is the parent. Null: not a fork; left out: not read yet.
   */
  forkedFrom: z.string().nullable().optional(),
  /**
   * The paired device that started it from afar (a phone, or another computer sharing this one), by its name; null or
   * left out: started here. Inherited from the session or run it sits under.
   */
  startedBy: z.string().max(200).nullable().optional(),
  /** The paired device that added it to its own sessions (Add to my sessions there), by its name: its row shows it before `startedBy`. Inherited from the session or run it sits under. */
  assignedTo: z.string().max(200).nullable().optional(),
  /** The session on that device whose agent started it (#419, start_session with computer), by its id there; null when a person did. */
  startedByAgent: z.string().max(200).nullable().optional(),
  /**
   * The companion that started it (#424), by its id; null or left out: none did. A finished turn makes it unread (To
   * review) as any session, but sends no notification, sound or Dock badge of its own: the companion reports back.
   */
  startedByCompanion: z.string().max(200).nullable().optional(),
  /**
   * Only on a companion's own chat, while a card it put there on its own (its brief, an event, a duty's result; #424) is
   * newer than your last look: `decision` when one asks you to decide (a proposed duty, a change), else `new`.
   * `unread` is set with it.
   */
  companionNews: z.enum(['new', 'decision']).optional(),
  /** It is unread only for such a card: no turn ended. It stays out of the Dock's badge and the nudges. */
  unreadCardOnly: z.boolean().optional(),
  /** The agent that ran it (missing: Claude Code). Other providers' sessions are read-only (`isOtherProviderSession`). */
  provider: z.enum(SESSION_PROVIDERS).optional(),
  /** Highlights in replies: the Decide badge, the count of Deleted blocks and Needs you (#535). Missing: none. */
  highlights: SessionHighlights.optional(),
});
export type SessionSummary = z.infer<typeof SessionSummary>;

export const ProjectIcon = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('image'), dataUrl: z.string().max(300_000) }),
  z.object({ kind: z.literal('emoji'), value: z.string().min(1).max(16) }),
]);
export type ProjectIcon = z.infer<typeof ProjectIcon>;

/** How the user can set a project's icon. */
export const ProjectIconChoice = z.discriminatedUnion('kind', [
  /** Go back to the detected icon (or the letter when nothing is found). */
  z.object({ kind: z.literal('auto') }),
  /** Always use the letter. */
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('emoji'), value: z.string().min(1).max(16) }),
  z.object({ kind: z.literal('file'), path: AbsolutePath }),
]);
export type ProjectIconChoice = z.infer<typeof ProjectIconChoice>;

/**
 * What a new session in a project starts with. Null fields fall back to the profile's defaults,
 * then to the global ones in Settings › New sessions. A project can skip its profile's model, effort or permission mode.
 */
export const ProjectDefaults = z.object({
  model: z.string().max(200).nullable().default(null),
  /** With no `model`: skip the profile's model and start on the global one (see `inheritedDefault`). */
  globalModel: z.boolean().optional(),
  effort: Effort.nullable().default(null),
  /** With no `effort`: skip the profile's effort and start with the global one (see `inheritedDefault`). */
  globalEffort: z.boolean().optional(),
  /** The model Claude Code switches to when `model` is overloaded or unavailable (Claude Code sessions only); null follows the profile's, then the global one. */
  fallbackModel: z.string().max(200).nullable().optional(),
  /** With no `fallbackModel`: skip the profile's and follow the global one (see `inheritedDefault`). */
  globalFallbackModel: z.boolean().optional(),
  permissionMode: PermissionMode.nullable().default(null),
  /** With no `permissionMode`: skip the profile's mode and start in the global one (see `inheritedPermissionMode`). */
  globalPermissionMode: z.boolean().optional(),
  workspace: z.enum(['current', 'worktree']).nullable().default(null),
  /** For a new worktree: branch from origin's default branch (`fresh`), the local HEAD, or a branch of this repository. */
  baseRef: WorktreeBaseSchema.nullable().default(null),
  /** For the current folder: a branch to check out before the session starts (null keeps what is checked out). */
  branch: z.string().min(1).max(250).nullable().default(null),
  /**
   * The branch this project treats as its default, in place of the remote's (GitHub's): new worktrees from origin
   * start from it, pull requests go into it and changes compare against it. Null follows the remote.
   */
  defaultBranch: z.string().min(1).max(250).nullable().default(null),
  /** Sites the browser tools may use without asking in this project, as origins (docs/browser.md); this computer always may. */
  browserSites: z.array(z.string().min(1).max(500)).max(50).optional(),
  /**
   * What the project's orchestrator and every session it starts read after the agent's own system prompt
   * (docs/orchestrator.md): which branch to start from, how to check the work, what needs your go-ahead.
   */
  orchestratorInstructions: z.string().max(MAX_ORCHESTRATOR_INSTRUCTIONS).optional(),
  /**
   * Replaces the workflow text Claude Code shows in plan mode (the SDK's `planModeInstructions`); its read-only rules
   * stay. Claude Code sessions only, read when a session starts. Empty is not saved.
   */
  planModeInstructions: z.string().max(MAX_PLAN_MODE_INSTRUCTIONS).optional(),
  /**
   * Sites where the browser tools' scripts (evaluate, network) may run without asking in this project, as origins
   * (docs/browser.md, the script guard); this computer always may. Apart from `browserSites`: a script reaches more.
   */
  browserScriptSites: z.array(z.string().min(1).max(500)).max(50).optional(),
  /**
   * Which of the `seshboard` server's tools this project's sessions get (docs/seshboard-tools.md): `sessions` only
   * starts sessions and the helpers around that, `all` (left out) adds pipelines, triggers, schedules and actions. Read
   * when a session starts. Fewer tools leave more context for agents without tool search.
   */
  sessionTools: z.enum(['sessions', 'all']).optional(),
  /** The project's canvases (`.seshboard/canvases`) turned off in its settings: they run nowhere and show on no rail. */
  canvasesOff: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/)).max(50).optional(),
  /** Never clean up this project's worktrees on the schedule (Settings › Clean up worktrees); left out: they take part. */
  keepWorktrees: z.boolean().optional(),
});
export type ProjectDefaults = z.infer<typeof ProjectDefaults>;

/** A provider profile's model menu: values in your order, and the hidden ones (`ModelMenuOrder`). */
export const ModelMenu: z.ZodType<ModelMenuOrder> = z.object({ order: z.array(z.string().max(200)).max(500), hidden: z.array(z.string().max(200)).max(500) });

/**
 * What a new session with a Claude profile starts with, where its project sets nothing. Null fields
 * fall back to the global defaults. No branch, no default branch and no branch to start a worktree from: branches belong to a repository.
 */
export const ProfileDefaults = ProjectDefaults.omit({ branch: true, defaultBranch: true, globalModel: true, globalEffort: true, globalPermissionMode: true, globalFallbackModel: true, browserSites: true, browserScriptSites: true, orchestratorInstructions: true, planModeInstructions: true, sessionTools: true, canvasesOff: true, keepWorktrees: true }).extend({
  baseRef: z.enum(['fresh', 'head']).nullable().default(null),
  /** A provider profile's model menu (Settings › Profiles): its models in your order, some hidden (`inMenuOrder`). */
  modelMenu: ModelMenu.nullable().optional(),
});
export type ProfileDefaults = z.infer<typeof ProfileDefaults>;

export const ProjectInfo = z.object({
  root: z.string(),
  /** The name you gave the project, else its folder's name. */
  name: z.string(),
  /** `custom` when you renamed it. */
  nameSource: z.enum(['custom', 'folder']),
  icon: ProjectIcon.nullable(),
  iconSource: z.enum(['custom', 'detected']).nullable(),
  /** Added to Seshboard by hand. Folders that only have Claude Code sessions are listed with `added: false`. */
  added: z.boolean(),
  exists: z.boolean(),
  /** Position in the user's project list (null: after the ordered ones). */
  order: z.number().nullable(),
  defaults: ProjectDefaults,
  /** The Claude profile new sessions here use (null: the default profile). */
  profileId: z.string().nullable(),
  /** Claude Code sessions in this folder (from every app) and when the newest one was active. */
  sessionCount: z.number(),
  lastActivity: z.number().nullable(),
  /** The profiles (by id) agents here start sessions on without a card: Always allow on a start_session card. */
  startsAllowed: z.array(z.string()).optional(),
});
export type ProjectInfo = z.infer<typeof ProjectInfo>;

/** Normalised live state from the `~/.claude/sessions` registry. */
export const LiveStatus = z.enum(['running', 'needs-you', 'idle']);
export type LiveStatus = z.infer<typeof LiveStatus>;

export const LiveSession = z.object({
  sessionId: z.string(),
  pid: z.number(),
  cwd: z.string().nullable(),
  projectRoot: z.string().nullable(),
  status: LiveStatus,
  /** The registry's own status string, kept for display and debugging. */
  rawStatus: z.string(),
  name: z.string().nullable(),
  origin: SessionOrigin,
  startedAt: z.number().nullable(),
  updatedAt: z.number().nullable(),
  /** The profile whose config folder registered this process. */
  profileId: z.string(),
  /** Descriptions of background tasks still running. Only known for sessions running in this app. */
  background: z.array(z.string()).optional(),
  /**
   * A process this app started before it last quit or crashed, still running with nothing to talk to. Sending to the
   * session stops it and continues here, instead of forking.
   */
  leftover: z.boolean().optional(),
});
export type LiveSession = z.infer<typeof LiveSession>;

/**
 * An image in a transcript, by reference: the data stays in the engine and is
 * fetched with `transcript.image` when it scrolls into view.
 */
export const ImageRef = z.object({
  /** Stable within the session: `<message uuid>:<block>:<part>`. */
  imageId: z.string(),
  mediaType: z.string(),
  /** Approximate size of the decoded image. */
  bytes: z.number(),
  /** Pixel size, read from the image's header; missing for a format the engine can't read. */
  width: z.number().optional(),
  height: z.number().optional(),
});
export type ImageRef = z.infer<typeof ImageRef>;

/**
 * A tool call that has an MCP App (a page the MCP server draws for it, `ui://…`): the server, the page, the
 * provider's own id of the call (for reading the page it scopes), and the call's result as the server sent it
 * (`content`, `structuredContent`), which the page gets. Codex's sessions have it.
 */
export const McpAppCall = z.object({ server: z.string(), resourceUri: z.string(), callId: z.string().nullable(), result: z.json().nullable() });
export type McpAppCall = z.infer<typeof McpAppCall>;

export const TranscriptBlock = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('thinking'), text: z.string() }),
  z.object({
    type: z.literal('tool_use'),
    id: z.string(),
    name: z.string(),
    /** Tool input with long strings shortened (see `truncated`). */
    input: z.json(),
    truncated: z.boolean(),
    app: McpAppCall.optional(),
  }),
  z.object({
    type: z.literal('tool_result'),
    toolUseId: z.string(),
    isError: z.boolean(),
    text: z.string(),
    truncated: z.boolean(),
    /** Images the tool returned (e.g. Read on a screenshot). */
    images: z.array(ImageRef),
  }),
  /** `ref` is null when the image is not stored inline (e.g. a URL source). */
  z.object({ type: z.literal('image'), mediaType: z.string().nullable(), ref: ImageRef.nullable() }),
  /** Anything we don't render yet; kept so the UI can show a placeholder instead of dropping it. */
  z.object({ type: z.literal('unknown'), kind: z.string() }),
]);
export type TranscriptBlock = z.infer<typeof TranscriptBlock>;

export const TranscriptMessage = z.object({
  uuid: z.string(),
  role: z.enum(['user', 'assistant', 'system']),
  timestamp: z.number().nullable(),
  /** Set for messages produced inside a subagent (Task/Agent tool). */
  parentToolUseId: z.string().nullable(),
  model: z.string().nullable(),
  blocks: z.array(TranscriptBlock),
  /**
   * Token counts Claude reported for an assistant message (how full the context was then). Claude Code writes one
   * message per content block and repeats the response's usage on each, so `id` (the API response's id) counts it once.
   * `cacheTtl`: which prompt cache it wrote to, when it wrote any (`contextCache.ts`).
   */
  usage: z
    .object({ input: z.number(), output: z.number(), cacheRead: z.number(), cacheCreation: z.number(), id: z.string().optional(), cacheTtl: z.enum(['5m', '1h']).optional() })
    .nullable()
    .optional(),
  /**
   * On the `system` line of a compaction: the summary Claude Code goes on from. Not something you wrote, so it is never
   * a message; an app that doesn't know the field shows the line alone.
   */
  compactSummary: z.string().optional(),
});
export type TranscriptMessage = z.infer<typeof TranscriptMessage>;

/** The tokens one subagent used (all its replies), for the turn that started it. */
export const AgentUsage = z.object({
  /** The Task/Agent tool call that started it. */
  toolUseId: z.string(),
  /** Its model, when all its replies used one. */
  model: z.string().nullable(),
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  replies: z.number(),
});
export type AgentUsage = z.infer<typeof AgentUsage>;

/** One message matching a search. `snippet` marks matched words with \u0002 … \u0003. */
export const SearchHit = z.object({
  sessionId: z.string(),
  messageUuid: z.string(),
  role: z.enum(['user', 'assistant', 'system']),
  at: z.number().nullable(),
  snippet: z.string(),
});
export type SearchHit = z.infer<typeof SearchHit>;

export const SessionsSnapshot = z.object({
  sessions: z.array(SessionSummary),
  live: z.array(LiveSession),
  /** False while the list comes from the cache and the first scan of ~/.claude has not finished. */
  complete: z.boolean(),
});
export type SessionsSnapshot = z.infer<typeof SessionsSnapshot>;

export const SessionsChanged = z.object({
  upserted: z.array(SessionSummary),
  removed: z.array(z.string()),
  complete: z.boolean(),
});
export type SessionsChanged = z.infer<typeof SessionsChanged>;

export const TranscriptUpdate = z.object({
  sessionId: z.string(),
  /**
   * `append` when the new messages extend what was sent before; `splice` when they take the place of everything from
   * `at` on (a line only the transcript file has, among messages that came live); `replace` after rewinds or compaction.
   */
  mode: z.enum(['append', 'replace', 'splice']),
  messages: z.array(TranscriptMessage),
  /** With `splice`: how many of the messages sent before stay; the new ones follow them. */
  at: z.number().int().nonnegative().optional(),
  /** Set (with an empty `replace`) when the first read of the transcript failed; `transcript.diagnose` says more. */
  error: z.string().optional(),
});
export type TranscriptUpdate = z.infer<typeof TranscriptUpdate>;

/** One transcript file for a session, as found on disk, and what is in it. */
export const TranscriptFileCheck = z.object({
  path: z.string(),
  size: z.number(),
  modifiedAt: z.number(),
  lines: z.number(),
  /** Lines that aren't valid JSON (Claude Code's reader skips them). */
  badLines: z.number(),
  /** Your prompts and Claude's replies (and tool results) in the file, before any compaction is applied. */
  messages: z.number(),
  compactions: z.number(),
  /** False when the last line has no newline yet: Claude Code may still be writing it. */
  complete: z.boolean(),
});
export type TranscriptFileCheck = z.infer<typeof TranscriptFileCheck>;

/** What one Claude profile's folder holds for a session, and what Claude Code's reader made of it. */
export const TranscriptProfileCheck = z.object({
  profileId: z.string(),
  configDir: z.string(),
  files: z.array(TranscriptFileCheck),
  /** Messages the reader returned; null when it failed. */
  read: z.number().nullable(),
  readMs: z.number(),
  error: z.string().nullable(),
  /** The error's stack, shortened, for a bug report. */
  stack: z.string().nullable(),
});
export type TranscriptProfileCheck = z.infer<typeof TranscriptProfileCheck>;

export const TranscriptFinding = z.object({
  tone: z.enum(['error', 'warn', 'info', 'ok']),
  text: z.string(),
});
export type TranscriptFinding = z.infer<typeof TranscriptFinding>;

/** Why a session's conversation shows the way it does (or doesn't): `transcript.diagnose`. */
export const TranscriptDiagnosis = z.object({
  sessionId: z.string(),
  checkedAt: z.number(),
  /** The file Seshboard's session list knows the session by, if any. */
  indexedPath: z.string().nullable(),
  profiles: z.array(TranscriptProfileCheck),
  /** Plain-language conclusions, most serious first. */
  findings: z.array(TranscriptFinding),
});
export type TranscriptDiagnosis = z.infer<typeof TranscriptDiagnosis>;
