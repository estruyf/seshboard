import { z } from 'zod';
import { AbsolutePath } from './absolutePath.ts';
import type { ContractShape } from './rpc.ts';
import {
  AutoPick,
  AutoEffortSchema,
  AutoTierSchema,
  EditorInfo,
  FileIconTheme,
  FileIconThemeInfo,
  Effort,
  ImageAttachment,
  ModelOption,
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  ProjectInspection,
  FilesFolder,
  FilesTree,
  FolderEntry,
  RewindResult,
  ContextUsage,
  MidTurnReply,
  QueuedMessage,
  SendMode,
  SessionHostInfo,
  WorkflowRun,
  SlashCommand,
  StreamDelta,
  ToolOutput,
  WorktreeRequest,
} from './host.ts';
import {
  LiveSession,
  ProfileDefaults,
  ProjectDefaults,
  ProjectIcon,
  ProjectIconChoice,
  ProjectInfo,
  SearchHit,
  SessionsChanged,
  SessionsSnapshot,
  AgentUsage,
  TranscriptDiagnosis,
  TranscriptMessage,
  TranscriptUpdate,
  CollectedHighlight,
} from './sessions.ts';
import { TERMINAL_SIZE, TerminalInfo, TerminalKind } from './terminal.ts';
import { LimitsState } from './usageLimit.ts';
import { SignInState } from './signIn.ts';
import { PlanHistory, UsageBreakdown, UsageGroup, UsagePeriod, UsageScan, UsageSnapshot, WindowCost } from './usage.ts';
import { ActionRunResult, ActionSuggestion, ListedAction, ProjectAction } from './actions.ts';
import { CanvasListed, CanvasLogLine, CanvasSending, CanvasSendChoice, CanvasSendQuestion, CanvasSettings, MyCanvas } from './canvases.ts';
import { CANVAS_ID } from './canvasPrefs.ts';
import { ChangesBase, CheckLog, ChecksFinished, DiffImage, GithubStarStatus, GitChanges, GitSyncAction, PrChecks, PrDraft, PrProgress, SeenCheckout, WorktreeStatus } from './git.ts';
import { AccessSite, SessionAccess } from './access.ts';
import { Capabilities } from './capabilities.ts';
import { WorktreeCleanupChange, WorktreeCleanupPreview, WorktreeCleanupRun, WorktreeCleanupState } from './worktreeCleanupSchema.ts';
import { RepoPages, WorktreeFacts, WorktreeList, WorktreePullRequest, WorktreeRemoveItem, WorktreeRemoveResult, WorktreeSize } from './worktrees.ts';
import { BranchDeleteItem, BranchDeleteResult, BranchList } from './branches.ts';
import { ProfileColor, ProfilesSnapshot } from './profiles.ts';
import { OptionalProviderSchema, ProviderDetection, ProviderQuota, ProvidersSnapshot, ProviderStatus, SessionProviderSchema } from './providers.ts';
import { ClaudeUpdateState, ProviderUpdateState } from './claudeUpdate.ts';
import { BackupSectionSchema, FolderMapping, ImportMode, ImportPreview } from './backup.ts';
import { SYNC_PASSPHRASE_MIN, SyncActivityEntry, SyncApplied, SyncBackendInput, SyncDevice, SyncGitCheck, SyncGroupSchema, SyncHistoryEntry, SyncLineBack, SyncLineMode, SyncLinesInfo, SyncLinesShared, SyncMatchPreview, SyncMatchTarget, SyncPreview, SyncProfilesInfo, SyncProject, SyncStatus, SyncUnlock, SyncWhatInfo } from './sync.ts';
import { LaterDraft, LaterItem, QueueAuto, QueueStarted, QueueWaitFor } from './later.ts';
import { Schedule, ScheduleComputersSchema, ScheduleRunEvent, ScheduleRunsOnSchema, ScheduleSave, ScheduleSession } from './scheduleSchema.ts';
import { AutomationSwitch, TRIGGER_OUTCOME_DAYS, Trigger, TriggerEvent, TriggerFitProfile, TriggerFitProposal, TriggerGhHealth, TriggerLookResult, TriggerNotice, TriggerOutcome, TriggerRepoInfo, TriggerSave, OffUntil, TriggerSettings, TriggerSettingsChange, TriggersState, TriggerSwitchScope, TriggerVersion } from './triggerSchema.ts';
import { Pipeline, PipelineNotice, PipelineRunState, PipelineSave, PushPreview } from './pipelineSchema.ts';
import { PROJECT_NAME_MAX } from './projectConstants.ts';
import { MAX_WORKER_TITLE } from './orchestrator.ts';
import { CHAT_STYLES, MAX_CANVAS_NAME } from './companionChat.ts';
import { COMPANION_ASK_STATES, COMPANION_REACHES, MAX_COMPANION_FOLDERS, MAX_COMPANION_INSTRUCTIONS, MAX_COMPANION_NAME, MAX_COMPANION_PERSONA, RAIL_PIN_LIMIT, RULE_TOOLS, type CompanionAskState } from './companions.ts';
import { COMPANION_BODIES, COMPANION_COLOR_NAMES, COMPANION_VOICES, type CompanionColor } from './companionFaces.ts';
import { MAX_SUGGESTION } from './companionLook.ts';
import { MAX_TOKENS, MAX_WAKES, WAKE_EVENTS, WORK_MODES, type WakeEvent } from './companionWork.ts';
import { CARD_ACTIONS, CARD_ICONS, CARD_KINDS } from './companionCards.ts';
import { MAX_SOURCE_NOTES, MAX_SOURCE_REPOS, REPO_REACHES, SOURCE_KINDS, SOURCE_LEVELS } from './companionSources.ts';
import { DUTY_EVENTS, DUTY_OUTCOMES, MAX_DUTY_HOURS, MAX_DUTY_NAME, MAX_DUTY_SENTENCE, MIN_DUTY_HOURS } from './companionDuties.ts';
import { MAX_CHOICE, MAX_CHOICE_DETAIL, MAX_CHOICES, MAX_OWN_ANSWER, MAX_QUESTION, MAX_QUESTION_CONTEXT, QUESTION_ACTIONS } from './companionQuestion.ts';
import { CompanionSummary } from './companionSummary.ts';
import { ScheduleRuleSchema } from './scheduleSchema.ts';
import { AskEvent, AskThreadList } from './sideQuestions.ts';
import { ActivityDay, ActivityEntry, ActivitySummary, ActivitySummaryExtra, ActivitySummaryState } from './activity.ts';
import { CatchUp, RequestWhy } from './catchUp.ts';
import { MAX_SIDE_QUESTION_LENGTH } from './sideQuestionConstants.ts';
import { MAX_PROMPT_LENGTH, MAX_SEARCH_QUERY_LENGTH } from './promptConstants.ts';
import { ContextItem, ContextItems } from './context.ts';
import { MAX_CONTEXT_ITEMS } from './companionConstants.ts';
import { PersonaDraftSchema, PersonaIdSchema, PersonaSchema } from './personaSchema.ts';
import { PromptScope, SavedPrompt, SavedPromptId, SavedPromptInput } from './savedPromptSchema.ts';
import { GithubIssueDetail, GithubOrigin, GithubPrDetail, GithubReason, GithubSearchResult } from './github.ts';
import { CompanionTarget, TabMode } from './companion.ts';
import { AgentPageInput, AgentPageLine, AgentPolicySchema, DeviceName, RemoteCanvas, RemoteSettings, RemoteStatus, RemoteTheme } from './remote.ts';
import { AGENT_LEVELS } from './agentPolicy.ts';
import { COMPUTER_ACCESS } from './computerConstants.ts';
import { ComputerColorSchema, ComputerEvent, ComputerMethodSchema, ComputerNameSchema, ComputerNotifySchema, ComputersStatus, ForwardedServer } from './computers.ts';
import { ClonePlan, CloneProgress, CloneSettings } from './clone.ts';
import { CONTINUE_EDITORS } from './companionConstants.ts';
import { MAX_NEAR_FILES, MAX_NEAR_FOLDERS } from './fileRefs.ts';
import { REMOTE_APP_NAME_MAX } from './remoteConstants.ts';
import { KEEP_REASONS } from './retention.ts';
import {
  HookableComponentSchema,
  ModFocusParams,
  ModFocusResult,
  ModInfo,
  ModInputParams,
  ModInstance,
  ModLog,
  ModPaneRoster,
  ModPressParams,
  ModPromptAnswer,
  ModPromptAsk,
  ModRenderParams,
  ModRenderResult,
  ModScrollParams,
  ModScrollResult,
  ModSelectParams,
  ModSite,
  ModsSnapshot,
  ModsSurfaceState,
  ModStatus,
  ModToast,
} from './mods.ts';
import { ExportCandidate, HealthFinding, LoadEntry, MemoryHit, MemoryImportPreview, MemoryList, PersonalMemory, SharedMemoryStatus, SectionCopy, SharePreview, ShareTarget } from './memory.ts';


/** A canvas's id: a project's by its folder name, one of yours with `~` before it. */
const CanvasId = z.string().regex(CANVAS_ID);

export const ClaudeInstall = z.object({
  path: z.string(),
  /** Semver from `claude --version`, or null when the binary exists but the version could not be read. */
  version: z.string().nullable(),
});
export type ClaudeInstall = z.infer<typeof ClaudeInstall>;

export const SystemInfo = z.object({
  engineVersion: z.string(),
  startedAt: z.number(),
  versions: z.object({
    node: z.string(),
    electron: z.string().nullable(),
    sqlite: z.string(),
  }),
  paths: z.object({
    dataDir: z.string(),
    database: z.string(),
    claudeConfigDir: z.string(),
    /** The folder a terminal without a folder starts in. */
    home: z.string(),
  }),
  shell: z.object({
    path: z.string(),
    /** False when the login-shell environment could not be read and the app's own is used instead. */
    resolved: z.boolean(),
    /** True when the PATH is the one from a previous launch: the shell hasn't answered yet, or (not `resolved`) it didn't. */
    cached: z.boolean(),
    durationMs: z.number(),
  }),
  /** Null when no `claude` binary was found. */
  claude: ClaudeInstall.nullable(),
});
export type SystemInfo = z.infer<typeof SystemInfo>;

export const LogLevel = z.enum(['debug', 'info', 'warn', 'error']);
export type LogLevel = z.infer<typeof LogLevel>;

export const LogEntry = z.object({
  level: LogLevel,
  message: z.string(),
  at: z.number(),
});
export type LogEntry = z.infer<typeof LogEntry>;

/** An orchestrator and the sessions it started (`OrchestratorInfo`, docs/orchestrator.md). */
const OrchestratorInfoSchema = z.object({
  sessionId: z.string(),
  projectRoot: z.string(),
  createdAt: z.number(),
  workers: z.array(
    z.object({
      sessionId: z.string().nullable(),
      itemId: z.string().nullable(),
      title: z.string().max(MAX_WORKER_TITLE),
      startedAt: z.number(),
      pr: z.object({ number: z.number().int(), url: z.string(), state: z.enum(['open', 'merged', 'closed']) }).nullable().optional(),
      /** The message of yours it started from (its uuid in the chat, its first line): "Started by Nova from your message". */
      startedFrom: z.object({ key: z.string(), excerpt: z.string() }).nullable().optional(),
    }),
  ),
});
/** A session another session started (`StartedChild`): it goes under that session in the sidebar from the start. */
const StartedChildSchema = z.object({ sessionId: z.string(), parentId: z.string(), title: z.string().max(MAX_WORKER_TITLE) });
/** An agent link (`AgentLinkInfo`, #419): two sessions that may message each other. */
const AgentLinkSchema = z.object({
  id: z.number().int(),
  sessionId: z.string(),
  peerSessionId: z.string(),
  peerTitle: z.string(),
  peerComputerId: z.string().nullable(),
  peerDeviceId: z.string().nullable(),
  kind: z.enum(['started', 'link']),
  direction: z.enum(['both', 'out', 'in']),
  paused: z.boolean(),
  createdBy: z.enum(['you', 'agent']),
});
/** One of a companion's rules: Ask, Allow or Block one tool in one project (null: all of them). */
const CompanionRuleSchema = z.object({ companionId: z.string(), projectRoot: z.string().nullable(), tool: z.enum(RULE_TOOLS), choice: z.enum(['ask', 'allow', 'block']), lastAppliedAt: z.number().nullable() });
/** When a companion looks for work: off, every few hours, or a schedule's rule (`companionLook.ts`). */
const LookScheduleSchema = z.union([z.object({ kind: z.literal('off') }), z.object({ kind: z.literal('every'), hours: z.number().int().min(1).max(168) }), z.object({ kind: z.literal('at'), rule: ScheduleRuleSchema })]);
/** A brief's days and time: every day, weekdays or some days (`companionWork.ts`). */
const BriefRuleSchema = z.union([z.object({ kind: z.literal('daily'), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }), z.object({ kind: z.literal('weekdays'), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }), z.object({ kind: z.literal('weekly'), days: z.array(z.number().int().min(0).max(6)).min(1).max(7), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) })]);
const WakeSettingSchema = z.object({ on: z.boolean(), threshold: z.number().int().min(1).max(500).optional(), act: z.enum(['tell', 'do']), computer: z.string().max(200).nullable().optional(), since: z.number().optional() });
/** How a companion works for you (`CompanionWork`). */
const CompanionWorkSchema = z.object({
  mode: z.enum(WORK_MODES),
  brief: BriefRuleSchema,
  events: z.object(Object.fromEntries(WAKE_EVENTS.map((e) => [e, WakeSettingSchema])) as Record<WakeEvent, typeof WakeSettingSchema>),
  limits: z.object({ quiet: z.object({ from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), weekends: z.boolean() }).nullable(), wakes: z.number().int().min(1).max(MAX_WAKES).nullable(), tokens: z.number().int().min(10_000).max(MAX_TOKENS).nullable() }),
});
const CardActionSchema = z.object({ kind: z.enum(CARD_ACTIONS), label: z.string().max(80), arg: z.string().max(4000).optional() });
const CardChoiceSchema = z.object({ kind: z.enum(CARD_ACTIONS), label: z.string() });
/** A card in a companion's chat (`companionCards.ts`). */
const CompanionCardSchema = z.object({
  id: z.string(),
  companionId: z.string(),
  at: z.number(),
  kind: z.enum(CARD_KINDS),
  icon: z.enum(CARD_ICONS),
  title: z.string(),
  line: z.string(),
  items: z.array(z.object({ icon: z.enum(CARD_ICONS), title: z.string(), line: z.string(), actions: z.array(CardActionSchema), before: z.string().optional(), chosen: CardChoiceSchema.optional() })),
  footer: z.string().nullable(),
  actions: z.array(CardActionSchema),
  state: z.enum(['open', 'done', 'undone', 'discarded']),
  ref: z.string().nullable(),
  tokens: z.number().nullable(),
  visual: z.object({ title: z.string() }).optional(),
  answer: z.literal(true).optional(),
  chosen: CardChoiceSchema.optional(),
});
const SourceStatusSchema = z.object({ state: z.enum(['ok', 'key-missing', 'signed-out', 'failed', 'off', 'unknown']), word: z.string(), detail: z.string().nullable(), checkedAt: z.number().nullable() });
const SourceToolSchema = z.object({ name: z.string(), description: z.string().nullable(), group: z.enum(SOURCE_LEVELS) });
const SourceKeySchema = z.object({ path: z.string().nullable(), keychain: z.string().nullable(), readme: z.string().nullable() }).nullable();
/** Something that can become a companion's source (`SourceOption`). */
const SourceOptionSchema = z.object({ kind: z.enum(SOURCE_KINDS), ref: z.string(), name: z.string(), description: z.string().nullable(), status: SourceStatusSchema, serverTools: z.array(SourceToolSchema), comesWith: z.array(z.string()), key: SourceKeySchema, sender: z.boolean() });
/** GitHub's Repositories setting (`SourceRepos`). */
const SourceReposSchema = z.object({ reach: z.enum(REPO_REACHES), names: z.array(z.string().max(200)).max(MAX_SOURCE_REPOS) });
/** One of a companion's sources as Settings shows it (`SourceView`). */
const SourceViewSchema = SourceOptionSchema.extend({ id: z.string(), on: z.boolean(), level: z.enum(SOURCE_LEVELS), notes: z.string(), tools: z.record(z.string(), z.boolean()).optional(), repos: SourceReposSchema.optional(), kindWord: z.string(), usedBy: z.array(z.object({ id: z.string(), name: z.string() })) });
const DutyRunSchema = z.object({ at: z.number(), kind: z.enum(['run', 'try']), result: z.enum(['found', 'nothing', 'failed']), summary: z.string(), tokens: z.number().nullable(), error: z.string().optional(), ms: z.number().optional(), card: z.object({ title: z.string(), line: z.string(), visual: z.string().optional(), answer: z.literal(true).optional() }).nullable().optional(), session: z.string().optional(), waits: z.boolean().optional() });
const DutyWhenSchema = z.union([z.object({ kind: z.literal('brief'), days: z.array(z.number().int().min(0).max(6)).max(7).optional() }), z.object({ kind: z.literal('at'), rule: BriefRuleSchema }), z.object({ kind: z.literal('every'), hours: z.number().int().min(MIN_DUTY_HOURS).max(MAX_DUTY_HOURS) }), z.object({ kind: z.literal('event'), event: z.enum(DUTY_EVENTS), schedule: z.object({ id: z.string().min(1).max(100), name: z.string().max(200) }).optional() })]);
/** A duty as Save takes it (`CompanionDuty` without its runs). */
const DutyInputSchema = z.object({ id: z.string().max(100).optional(), name: z.string().min(1).max(MAX_DUTY_NAME), sentence: z.string().min(1).max(MAX_DUTY_SENTENCE), when: DutyWhenSchema, sources: z.array(z.string().max(100)).max(20), outcome: z.enum(DUTY_OUTCOMES), on: z.boolean().optional() });
/** One of a companion's duties as the windows show it (`DutyView`). */
const DutyViewSchema = z.object({ id: z.string(), name: z.string(), sentence: z.string(), when: DutyWhenSchema, sources: z.array(z.string()), outcome: z.enum(DUTY_OUTCOMES), on: z.boolean(), runs: z.array(DutyRunSchema), paused: z.object({ sourceId: z.string(), reason: z.string(), at: z.number() }).nullable().optional(), since: z.number().optional(), skip: z.object({ at: z.number(), reason: z.string() }).nullable().optional(), nextAt: z.number().nullable(), status: z.string() });
const DutyProposalSchema = z.object({ sentence: z.string(), name: z.string(), when: DutyWhenSchema, sources: z.array(z.string()), outcome: z.enum(DUTY_OUTCOMES), reasons: z.object({ name: z.string(), when: z.string(), sources: z.string(), outcome: z.string() }), repos: z.array(z.string()).optional() });
/** A suggestion of its background look. */
const CompanionSuggestionSchema = z.object({ id: z.string(), companionId: z.string(), projectRoot: z.string().nullable(), text: z.string().max(MAX_SUGGESTION), state: z.enum(['new', 'started', 'not-now', 'never']), createdAt: z.number() });
/** An open question of a companion's (ask_user, board 17): a card on the message that asked it, and in Waiting on you. */
const CompanionQuestionSchema = z.object({ id: z.string(), companionId: z.string(), job: z.string().nullable(), question: z.string().max(MAX_QUESTION), context: z.string().max(MAX_QUESTION_CONTEXT).optional(), choices: z.array(z.string().max(MAX_CHOICE)).min(1).max(MAX_CHOICES), details: z.array(z.string().max(MAX_CHOICE_DETAIL)).max(MAX_CHOICES).optional(), recommended: z.number().int().min(0).optional(), askedAt: z.number(), state: z.enum(['open', 'later', 'answered']), laterUntil: z.number().nullable().optional() });
/** A companion (#424), as the windows show it (`NamedCompanion`). */
const NamedCompanionSchema = z.object({
  id: z.string(),
  name: z.string().max(MAX_COMPANION_NAME),
  projects: z.array(z.string()).nullable(),
  profileId: z.string().nullable(),
  model: z.string().nullable(),
  effort: z.string().nullable(),
  instructions: z.string(),
  instructionsAt: z.number().nullable().default(null),
  sessionId: z.string().nullable(),
  paused: z.boolean(),
  folder: z.string(),
  createdAt: z.number(),
  started: z.array(
    z.object({
      sessionId: z.string(),
      title: z.string(),
      projectRoot: z.string(),
      startedAt: z.number(),
      kind: z.enum(['worker', 'orchestrator']),
      summary: CompanionSummary.nullable().optional(),
      startedFrom: z.object({ key: z.string(), excerpt: z.string() }).nullable().optional(),
      lane: z.number().int().min(0).default(0),
      /** Its pull request, as its session's (the one it opened first, else its branch's): the chip on its job card (board 16). */
      pr: z.object({ number: z.number().int(), url: z.string(), state: z.enum(['open', 'merged', 'closed']) }).nullable().optional(),
    }),
  ),
  rules: z.array(CompanionRuleSchema),
  agent: z.string(),
  lookAvailable: z.boolean(),
  look: LookScheduleSchema,
  work: CompanionWorkSchema,
  usage: z.object({ wakes: z.number(), tokens: z.number() }),
  lastLookAt: z.number().nullable(),
  nextLookAt: z.number().nullable(),
  lookSkip: z.object({ at: z.number(), reason: z.string(), waiting: z.boolean() }).nullable().default(null),
  looking: z.boolean(),
  looks: z.array(z.object({ at: z.number(), tokens: z.number().nullable(), suggestions: z.number(), error: z.string().nullable(), cards: z.number().default(0) })),
  suggestions: z.array(CompanionSuggestionSchema),
  questions: z.array(CompanionQuestionSchema),
  handled: z.array(CompanionQuestionSchema.extend({ answer: z.string().nullable(), handledAt: z.number() })).default([]),
  later: z.array(z.object({ item: z.string(), until: z.number().nullable() })).default([]),
  decides: z.array(z.object({ id: z.string(), title: z.string(), at: z.number() })).default([]),
  follows: z.record(z.string(), z.boolean()).default({}),
  newsAt: z.number().nullable().optional(),
  appearance: z.enum(['face', 'initial']),
  body: z.enum(COMPANION_BODIES),
  color: z.enum(COMPANION_COLOR_NAMES as [CompanionColor, ...CompanionColor[]]),
  voice: z.enum(COMPANION_VOICES),
  persona: z.string().max(MAX_COMPANION_PERSONA),
  personaId: PersonaIdSchema.nullable().default(null),
  personaName: z.string().nullable().default(null),
  chatStyle: z.enum(CHAT_STYLES).default('detailed'),
  canvas: z.object({ id: z.string(), project: z.string().nullable(), name: z.string().optional() }).nullable().default(null),
  canvasOpen: z.boolean().default(true),
  reach: z.enum(COMPANION_REACHES),
  folders: z.array(z.string()),
  pinnedToRail: z.boolean(),
  railOrder: z.number().int().nullable(),
  sources: z.array(SourceViewSchema).default([]),
  duties: z.array(DutyViewSchema).default([]),
});
/** A question you sent a companion from a session (`@Nova …`), and its answer (`CompanionAsk`). */
const CompanionAskSchema = z.object({
  id: z.string(),
  companionId: z.string(),
  companionName: z.string(),
  fromSessionId: z.string(),
  text: z.string(),
  attachments: z.number().int(),
  at: z.number(),
  state: z.enum(COMPANION_ASK_STATES as [CompanionAskState, ...CompanionAskState[]]),
  answer: z.string().nullable(),
  error: z.string().nullable(),
  doneAt: z.number().nullable(),
  computer: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
});
/** A reply sent from a companion's chat straight to one of its sessions (`CompanionRelay`). */
/** What you have seen of a companion's jobs: by job (its session id), the time of the newest item you saw in it. */
const CompanionSeenSchema = z.record(z.string().min(1).max(400), z.number().nonnegative()).refine((r) => Object.keys(r).length <= 2000, 'Too many threads');

const CompanionRelaySchema = z.object({
  id: z.string(),
  companionId: z.string(),
  chatSessionId: z.string(),
  sessionId: z.string(),
  title: z.string(),
  text: z.string(),
  quoteKey: z.string(),
  excerpt: z.string(),
  at: z.number(),
});
/** What New companion and Edit save; the engine checks the name against the others. */
const CompanionDraftSchema = z.object({
  name: z.string().trim().min(1).max(MAX_COMPANION_NAME),
  projects: z.array(AbsolutePath).max(500).nullable(),
  reach: z.enum(COMPANION_REACHES).optional(),
  folders: z.array(AbsolutePath).max(MAX_COMPANION_FOLDERS).optional(),
  profileId: z.string().min(1).max(100).nullable(),
  model: z.string().max(200).nullable(),
  effort: Effort.nullable(),
  instructions: z.string().max(MAX_COMPANION_INSTRUCTIONS),
  appearance: z.enum(['face', 'initial']).optional(),
  body: z.enum(COMPANION_BODIES).nullable().optional(),
  color: z.enum(COMPANION_COLOR_NAMES as [CompanionColor, ...CompanionColor[]]).nullable().optional(),
  voice: z.enum(COMPANION_VOICES).optional(),
  persona: z.string().max(MAX_COMPANION_PERSONA).optional(),
  personaId: PersonaIdSchema.nullable().optional(),
  chatStyle: z.enum(CHAT_STYLES).optional(),
  canvas: z.object({ id: CanvasId, project: AbsolutePath.nullable(), name: z.string().max(MAX_CANVAS_NAME).optional() }).nullable().optional(),
  canvasOpen: z.boolean().optional(),
  /** How it works for you, from New companion's last step; left out: On demand. Edit leaves it as it is. */
  work: z.lazy(() => CompanionWorkSchema).optional(),
});
const AppStateKey = z.string().min(1).max(200);
const SessionId = z.string().min(1).max(200);
const SharedBrowserTabs = z.array(z.object({ origin: z.string(), mode: TabMode }));
const Prompt = z.string().max(MAX_PROMPT_LENGTH);
const ProfileId = z.string().min(1).max(100);
const ProfileName = z.string().trim().min(1).max(60);
const SettingsFilePath = AbsolutePath.regex(/\.json$/i, 'Settings files end in .json');
/** The app's preferences, which main keeps: the renderer passes them in and applies what comes back. */
const PreferencesRecord = z.record(z.string(), z.unknown());
/** A Markdown heading's text: one line. */
const SectionHeading = z.string().trim().min(1).max(200).regex(/^[^\r\n]+$/, 'A heading is one line');
/** A memory's file name without `.md` (validated again in the engine). */
const MemoryName = z.string().trim().min(1).max(80);
const MemoryTypeName = z.string().trim().min(1).max(40).regex(/^[a-z][a-z0-9_-]*$/);
const MemoryBody = z.string().max(500_000);
/** `add` a new section, or `replace` the section with the same heading. */
const SharePlacement = z.enum(['add', 'replace']).default('add');
/** Theme files as main keeps them (validated where they are read). */
const ThemeFiles = z.array(z.unknown()).max(500).default([]);

/** Auto model's routing answer: the model and Haiku's reason, or why it couldn't pick. */
export const RouteResult = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    routeId: z.string(),
    model: AutoTierSchema,
    /** The effort Haiku thought fits, with the model. */
    effort: AutoEffortSchema,
    reason: z.string(),
    tokens: z.number(),
    /** What the model uses against Opus (1 is Opus, 2 twice as much); an estimate. */
    estimateVsOpus: z.number(),
    allowed: z.array(AutoTierSchema),
  }),
  z.object({ ok: z.literal(false), routeId: z.string().nullable(), reason: z.string(), tokens: z.number(), allowed: z.array(AutoTierSchema) }),
]);
export type RouteResult = z.infer<typeof RouteResult>;

/** Every request the UI can make and every event the engine can push. */
/** One thing a session left behind in git or on GitHub (`GitLooseEnd`). */
const GitLooseEndSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('uncommitted'), files: z.number() }),
  z.object({ kind: z.literal('unpushed'), commits: z.number() }),
  z.object({ kind: z.literal('checks-failing'), pr: z.number(), failed: z.number() }),
  z.object({ kind: z.literal('pr-closed'), pr: z.number() }),
]);
/** By session (or pipeline run row) id. */
const LooseEndsMap = z.record(z.string(), z.array(GitLooseEndSchema));

/** A pinned browser tab, kept by the engine so it comes back after a restart. `owner` is a session's id, or `'browser'`. */
export const PinnedBrowserTab = z.object({
  id: z.string().min(1).max(100),
  owner: z.string().min(1).max(200),
  url: z.string().min(1).max(8000),
  title: z.string().max(500),
  /** The name you gave it (Rename tab), shown in place of the page's title; null for none. Optional for an older window. */
  name: z.string().max(200).nullable().optional(),
  /** The page's icon as a small `data:` image (never an address), shown at start before the page loads. Optional for an older window. */
  favicon: z.string().max(65_536).regex(/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i).nullable().optional(),
  position: z.number().int().min(0),
  pinnedAt: z.number().int(),
  /** Its browser profile (`BrowserProfile.id`), or null for the Default one. A tab keeps it for life. Optional for an older window. */
  profileId: z.string().max(100).nullable().optional(),
});
export type PinnedBrowserTab = z.infer<typeof PinnedBrowserTab>;

/**
 * A browser favourite: a site you open often, from the toolbar's star. `favicon` is the page's icon as a `data:` image
 * (never an address, so the window loads nothing from the site), or null.
 */
export const BrowserFavorite = z.object({
  id: z.string().min(1).max(100),
  url: z.string().min(1).max(8000),
  title: z.string().max(500),
  favicon: z.string().max(65_536).regex(/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i).nullable(),
  position: z.number().int().min(0),
  createdAt: z.number().int(),
});
export type BrowserFavorite = z.infer<typeof BrowserFavorite>;

/** A page in the browser's history: its address, its last title, how often and when last it was opened. */
export const BrowserHistoryEntry = z.object({
  url: z.string().min(1).max(8000),
  title: z.string().max(500),
  visits: z.number().int().min(0),
  lastVisit: z.number().int(),
});
export type BrowserHistoryEntry = z.infer<typeof BrowserHistoryEntry>;

/**
 * One page a browser tab opened, for the History view: when, where (the Browser view, or a session and its project) and
 * whether the session's agent opened it. Kept on this computer only.
 */
export const BrowserVisit = z.object({
  id: z.number().int(),
  url: z.string().min(1).max(8000),
  title: z.string().max(500),
  favicon: z.string().nullable(),
  visitedAt: z.number().int(),
  sessionId: z.string().nullable(),
  project: z.string().nullable(),
  byAgent: z.boolean(),
  profileId: z.string().nullable(),
});
export type BrowserVisit = z.infer<typeof BrowserVisit>;

/**
 * A browser bookmark: a link to find again (⌘D or the star), in a folder ('' for none), shown for one project (its
 * root) or everywhere (null). Not kept open, unlike a favourite. `favicon` as a favourite's.
 */
export const BrowserBookmark = z.object({
  id: z.string().min(1).max(100),
  url: z.string().min(1).max(8000),
  title: z.string().max(500),
  favicon: z.string().max(65_536).regex(/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i).nullable(),
  folder: z.string().max(200),
  projectRoot: z.string().max(4096).nullable(),
  position: z.number().int().min(0),
  createdAt: z.number().int(),
});
export type BrowserBookmark = z.infer<typeof BrowserBookmark>;

/**
 * A browser profile (docs/browser.md, Browser profiles): pages with their own cookies, storage and cache, in the
 * partition `persist:browser-<id>`, for one project (its root) or everywhere (null). The built-in Default profile has
 * no row. Not a Claude profile.
 */
export const BrowserProfile = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(60),
  color: ProfileColor,
  projectRoot: z.string().max(4096).nullable(),
  position: z.number().int().min(0),
  createdAt: z.number().int(),
});
export type BrowserProfile = z.infer<typeof BrowserProfile>;

/** One recorded wait (`attention.waits`): a session in one attention state, from when it got it to when it lost it. */
const AttentionWaitSchema = z.object({
  id: z.number().int(),
  sessionId: z.string(),
  state: z.enum(['question', 'permission', 'review', 'error']),
  startedAt: z.number(),
  /** Null while it still waits. */
  endedAt: z.number().nullable(),
  title: z.string().nullable(),
});

export const contract = {
  requests: {
    'system.info': {
      params: z.object({}),
      result: SystemInfo,
    },
    'system.ping': {
      params: z.object({ sentAt: z.number() }),
      result: z.object({ sentAt: z.number(), engineTime: z.number() }),
    },
    'appState.get': {
      params: z.object({ key: AppStateKey }),
      result: z.object({ value: z.json().nullable() }),
    },
    'appState.set': {
      params: z.object({ key: AppStateKey, value: z.json() }),
      result: z.object({}),
    },
    /** Sidebar data. Answers from the cache immediately; `sessions.changed` follows when the scan finishes. */
    'sessions.list': {
      params: z.object({}),
      result: SessionsSnapshot,
    },
    /** Pin a session, or archive it (moves it to "Archived") until it has new activity. */
    'sessions.setFlags': {
      params: z.object({ sessionId: SessionId, pinned: z.boolean().optional(), archived: z.boolean().optional() }),
      result: z.object({}),
    },
    /** What sessions left behind in git and on GitHub, as last found (`sessions.looseEnds` follows). */
    'sessions.listLooseEnds': { params: z.object({}), result: z.object({ looseEnds: LooseEndsMap }) },
    /**
     * Remind me later: these sessions leave the main list until `at` (ms), then come back under Reminders with a
     * notification. Null cancels. `at` now or earlier reminds at once (Remind now in Upcoming).
     */
    'sessions.remind': { params: z.object({ sessionIds: z.array(SessionId).min(1).max(500), at: z.number().nullable() }), result: z.object({}) },
    /** A reminder that came due was seen (the session was opened): it leaves Reminders. */
    'sessions.clearReminder': { params: z.object({ sessionIds: z.array(SessionId).min(1).max(500) }), result: z.object({}) },
    /** What's left in a session, in your words: one line (`cleanNote`), or null to clear it. */
    'sessions.setNote': {
      params: z.object({ sessionId: SessionId, note: z.string().max(1000).nullable() }),
      result: z.object({}),
    },
    /**
     * What a linked session's chip shows (session linking): its branch, its pull request, and whether it is gone. Also
     * warms what the engine needs to write the brief when the message is sent (the project's pull requests, the
     * branch's commits), so sending doesn't wait for gh.
     */
    'sessions.linkInfo': {
      params: z.object({ sessionId: SessionId }),
      result: z.object({ gone: z.boolean(), branch: z.string().nullable(), pr: WorktreePullRequest.nullable() }),
    },
    /**
     * Moves a session's transcript (and its subagent transcripts) to the Trash.
     * Stops it first when it runs in this app; refuses (SESSION_BUSY_ELSEWHERE) when another window has it open.
     */
    'session.delete': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /**
     * Moves many sessions to the Trash, as `session.delete` does for one, and says which went and which stayed. Keeps
     * pinned and working sessions, ones that need you, are open in another window, or have a queued prompt or an unsent
     * message. Refuses (NO_TRASH) when nothing can move files to the Trash: it never deletes for good.
     */
    'sessions.deleteMany': {
      params: z.object({ sessionIds: z.array(SessionId).max(20_000) }),
      result: z.object({
        deleted: z.array(z.object({ id: z.string(), fileSize: z.number().nullable() })),
        skipped: z.array(z.object({ id: z.string(), reason: z.enum([...KEEP_REASONS, 'not-found', 'failed']), error: z.string().nullable() })),
      }),
    },
    /** Shows a session's transcript in Finder (Explorer on Windows). */
    'session.reveal': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /** Shows a profile's projects folder, where Claude Code keeps its transcripts. */
    'profiles.revealProjects': { params: z.object({ profileId: ProfileId }), result: z.object({}) },
    /**
     * Claude Code's own clean-up, per profile: `cleanupPeriodDays` in its config folder's `settings.json` (null when the
     * key is missing, so Claude Code uses 30 days). `error` when the file isn't readable JSON.
     */
    'profiles.cleanupPeriods': {
      params: z.object({}),
      result: z.object({ profiles: z.array(z.object({ profileId: z.string(), settingsPath: z.string(), days: z.number().nullable(), error: z.string().nullable() })) }),
    },
    /** Sets `cleanupPeriodDays` in a profile's `settings.json` (null removes it), keeping every other setting. */
    'profiles.setCleanupPeriod': { params: z.object({ profileId: ProfileId, days: z.number().int().min(1).max(36_500).nullable() }), result: z.object({}) },
    /**
     * Gives a session a title of your own, stored in its transcript like Claude Code's `/rename`,
     * so `claude --resume` shows it too. The new title arrives with `sessions.changed`.
     */
    'session.rename': { params: z.object({ sessionId: SessionId, title: z.string().trim().min(1).max(200) }), result: z.object({}) },
    /** The user is looking at this session now; clears its unread state. */
    'sessions.markViewed': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /** Mark as unread: the session counts as unread again until it is looked at. */
    'sessions.markUnviewed': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /**
     * Your projects (`added`) in your order, plus every other folder Claude Code has sessions for
     * (`added: false`), which the Add project picker offers and the sidebar uses for icons.
     */
    'projects.list': { params: z.object({}), result: z.object({ projects: z.array(ProjectInfo) }) },
    'projects.add': { params: z.object({ path: AbsolutePath }), result: z.object({}) },
    /** Removes a project from Seshboard's list. Nothing on disk changes; its sessions stay. */
    'projects.remove': { params: z.object({ root: AbsolutePath }), result: z.object({}) },
    'projects.setIcon': { params: z.object({ root: AbsolutePath, icon: ProjectIconChoice }), result: z.object({}) },
    /** Names a project in Seshboard; null (or the folder's own name) goes back to the folder's name. The folder isn't touched. */
    'projects.rename': { params: z.object({ root: AbsolutePath, name: z.string().max(PROJECT_NAME_MAX).nullable() }), result: z.object({}) },
    /** Links a project to a Claude profile; null uses the default profile. */
    'projects.setProfile': { params: z.object({ root: AbsolutePath, profileId: ProfileId.nullable() }), result: z.object({}) },
    /** Takes back Always allow for agents' starts in a project on a profile (`ProjectInfo.startsAllowed`): the next one asks again. */
    'projects.askStartsAgain': { params: z.object({ root: AbsolutePath, profileId: ProfileId }), result: z.object({}) },
    /** Replaces a project's defaults for new sessions. */
    'projects.setDefaults': { params: z.object({ root: AbsolutePath, defaults: ProjectDefaults }), result: z.object({}) },
    /** Puts your projects in this order (roots not listed keep their place after these). */
    'projects.reorder': { params: z.object({ roots: z.array(AbsolutePath).max(5000) }), result: z.object({}) },
    /**
     * A local checkout of GitHub's `owner/name`: the first of your projects, then the other folders with
     * sessions (most recently active first), with a git remote on that repository. Null when none has one.
     */
    'projects.findByRepo': { params: z.object({ repo: z.string().max(200).regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/) }), result: z.object({ root: AbsolutePath.nullable() }) },
    // --- Clone from GitHub (Settings › Projects and sessions) ------------------------------------------------------------
    'projects.cloneSettings': { params: z.object({}), result: CloneSettings },
    /** Changes Settings › Projects and sessions › Clone from GitHub; turning it on needs a folder (INVALID). `projects.cloneSettings` follows. */
    'projects.setCloneSettings': { params: CloneSettings.partial(), result: CloneSettings },
    /**
     * Where a clone of the repository a URL names would go (`name`: the folder's name, the repository's when left out),
     * and whether something is there already. INVALID for a URL that isn't a GitHub repository, with why.
     */
    'projects.clonePlan': { params: z.object({ url: z.string().max(2_000), name: z.string().max(255).optional() }), result: ClonePlan },
    /**
     * Clones the repository into the Clone into folder as `name`, then adds it to your projects. Returns at once; the
     * clone reports through `projects.cloneProgress` with `jobId`. A checkout of the same repository already there is
     * used as it is. CLONE_OFF while the setting is off, CLONE_TAKEN when something else has the name.
     */
    'projects.clone': { params: z.object({ jobId: z.string().min(1).max(100), url: z.string().max(2_000), name: z.string().min(1).max(255) }), result: z.object({}) },
    /** Stops a clone; the folder it made goes (never one that was there before). `cancelled` follows. */
    'projects.cancelClone': { params: z.object({ jobId: z.string().min(1).max(100) }), result: z.object({}) },
    /**
     * The trust question for a cloned repository was answered with Start anyway. Until then every start of Claude Code
     * in it (a session, a resume, a helper) fails with TRUST_NEEDED, with `{ root, brings }` as its details.
     */
    'projects.trustClone': { params: z.object({ root: AbsolutePath }), result: z.object({}) },
    // --- Profiles (one login per config folder, of Claude Code or another provider) -----------
    'profiles.list': { params: z.object({}), result: ProfilesSnapshot },
    /**
     * Adds a profile for a config folder (created when missing). Sign in there with `CLAUDE_CONFIG_DIR=<folder> claude`,
     * or for GitHub Copilot `COPILOT_HOME=<folder> copilot login`.
     */
    'profiles.add': {
      params: z.object({ name: ProfileName, color: ProfileColor, configDir: AbsolutePath, provider: SessionProviderSchema.default('claude') }),
      result: z.object({ id: z.string() }),
    },
    'profiles.update': { params: z.object({ id: ProfileId, name: ProfileName.optional(), color: ProfileColor.optional() }), result: z.object({}) },
    /** Removes a profile from Seshboard (its folder, login and sessions stay). Its projects fall back to the default. */
    'profiles.remove': { params: z.object({ id: ProfileId }), result: z.object({}) },
    'profiles.setDefault': { params: z.object({ id: ProfileId }), result: z.object({}) },
    /** Replaces a profile's defaults for new sessions (projects' own defaults still come first). */
    'profiles.setDefaults': { params: z.object({ id: ProfileId, defaults: ProfileDefaults }), result: z.object({}) },
    // --- Highlights in replies (#535) -----------------------------------------------------------
    /** The blocks collected (a block with Collects them in a list) since `since`, newest first, with their session's title. */
    'highlights.collected': { params: z.object({ since: z.number() }), result: z.object({ items: z.array(CollectedHighlight) }) },
    /** Takes one off the collected list. */
    'highlights.forget': { params: z.object({ id: z.number().int() }), result: z.object({}) },
    /**
     * Brings back a file a Deleted block names, from git: the version before the commit that deleted it, or the last
     * commit's for a delete not committed yet. Only a file that is gone now, inside the session's repository.
     */
    'highlights.restore': { params: z.object({ id: z.number().int(), path: z.string().max(4096) }), result: z.object({ restored: z.string() }) },
    // --- Providers: agents besides Claude Code that a profile can use -------------------------
    'providers.list': { params: z.object({}), result: ProvidersSnapshot },
    /** Whether a provider profile's CLI is installed and signed in there (it starts the profile's runtime to ask). */
    'providers.status': {
      /** `open`: Settings shows the profile: Vibe's account (its plan) is read then, else its last read is used. */
      params: z.object({ profileId: ProfileId, open: z.boolean().optional() }),
      result: ProviderStatus,
    },
    /** The models a provider profile's account offers: every one, in the provider's order. The UI puts them in the profile's menu order (`inMenuOrder`, `ProfileDefaults.modelMenu`). */
    'providers.models': { params: z.object({ profileId: ProfileId }), result: z.object({ models: z.array(ModelOption) }) },
    /** The slash commands a new session with a provider profile has (New session's `/` list). */
    'providers.commands': { params: z.object({ profileId: ProfileId }), result: z.object({ commands: z.array(SlashCommand) }) },
    /** Opens a terminal that signs a provider profile in with its own CLI (`copilot login`), in its folder. `sessionId`: in that session's terminal panel, not the window's own. */
    'providers.signIn': { params: z.object({ profileId: ProfileId, sessionId: SessionId.optional() }), result: TerminalInfo },
    /**
     * Each provider's CLI on this computer, without a profile: installed, its own folder and sessions, signed in. Asked
     * once and kept; `refresh` asks again (Check again).
     */
    'providers.detect': { params: z.object({ refresh: z.boolean().default(false) }), result: z.object({ providers: z.array(ProviderDetection) }) },
    /**
     * Opens another provider's session in its own CLI (`copilot --resume=…`), in the session's terminal, with its
     * profile's folder. Refused while Seshboard runs it.
     */
    'providers.openInCli': { params: z.object({ sessionId: SessionId }), result: TerminalInfo },
    /** A provider profile's premium requests this period; null when the provider doesn't say. */
    'providers.quota': { params: z.object({ profileId: ProfileId }), result: z.object({ quota: ProviderQuota.nullable() }) },
    /** Forces a full rescan of ~/.claude/projects. */
    'sessions.refresh': {
      params: z.object({}),
      result: z.object({}),
    },
    'transcript.get': {
      params: z.object({ sessionId: SessionId }),
      result: z.object({ sessionId: z.string(), messages: z.array(TranscriptMessage) }),
    },
    /** One image from a transcript, as base64. */
    'transcript.image': {
      params: z.object({ sessionId: SessionId, imageId: z.string().min(1).max(300) }),
      result: z.object({ mediaType: z.string(), data: z.string() }),
    },
    /**
     * The transcript of the subagent a Task/Agent tool call started (null when it hasn't written one yet). `agentId`
     * names the subagent itself instead: a workflow's agents have no tool call of their own.
     */
    'transcript.subagent': {
      params: z.object({ sessionId: SessionId, toolUseId: z.string().min(1).max(200), agentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).optional() }),
      result: z.object({ agentId: z.string().nullable(), agentType: z.string().nullable(), messages: z.array(TranscriptMessage) }),
    },
    /**
     * The tokens each subagent of a session used, from their own transcripts (the session's transcript doesn't have
     * them), counted the way the Usage view counts them. For the tokens of the turn that started each one.
     */
    /**
     * A session's workflow runs as Claude Code left them on disk, oldest first: for a session Seshboard doesn't run
     * (started in a terminal), whose runs aren't in `SessionHostInfo.workflows`. A run's `taskId` is its run id here.
     */
    'transcript.workflows': {
      params: z.object({ sessionId: SessionId }),
      result: z.object({ runs: z.array(WorkflowRun) }),
    },
    'transcript.agentUsage': {
      params: z.object({ sessionId: SessionId }),
      result: z.object({ agents: z.array(AgentUsage) }),
    },
    /**
     * Checks why a session's conversation shows the way it does: its transcript files in every
     * profile's folder, what is in them, and what Claude Code's reader returns (or the error it throws).
     */
    'transcript.diagnose': {
      params: z.object({ sessionId: SessionId }),
      result: TranscriptDiagnosis,
    },
    /**
     * Which broadcast events this connection wants (main's notifier needs a few): the others are not sent to it. A
     * connection that never says gets them all. `computers.event:<name>` takes only that event of another computer's.
     * Per-connection events (`transcript.updated`, a watched `session.stream`) are not affected.
     */
    'events.only': { params: z.object({ names: z.array(z.string().max(100)).max(200) }), result: z.object({}) },
    /**
     * Sends `session.stream` for the session (what Claude is writing now) until `stream.unwatch`: only views that show a
     * session's streaming text get it. It starts with a `clear`, then the block so far when a reply is under way.
     */
    'stream.watch': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    'stream.unwatch': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /** Subscribes this window to `transcript.updated` for one session until unwatched or disconnected. */
    'transcript.watch': {
      params: z.object({ sessionId: SessionId }),
      result: z.object({}),
    },
    'transcript.unwatch': {
      params: z.object({ sessionId: SessionId }),
      result: z.object({}),
    },

    // --- Sessions run by this app ----------------------------------------------------------
    /** Running sessions and their open permission requests (for a window that just connected). */
    'hosts.list': {
      params: z.object({}),
      result: z.object({ hosts: z.array(SessionHostInfo), permissions: z.array(PermissionRequest) }),
    },
    /** Starts a new Claude Code session and sends the first message. */
    'session.create': {
      params: z.object({
        cwd: AbsolutePath,
        sharedTabDraft: z.string().uuid().optional(),
        prompt: Prompt,
        attachments: z.array(ImageAttachment).max(20).default([]),
        model: z.string().max(200).nullable().default(null),
        permissionMode: PermissionMode.default('default'),
        effort: Effort.nullable().default(null),
        /** Run the first message in fast mode too. It lasts as long as this run, like `session.setFastMode`; another provider ignores it. */
        fastMode: z.boolean().optional(),
        worktree: WorktreeRequest.nullable().default(null),
        /** The Claude profile to run with; null uses the project's, else the default. */
        profileId: ProfileId.nullable().default(null),
        /** Check out this branch in `cwd` first (not with a worktree). Fails when git refuses, e.g. over uncommitted changes. */
        checkoutBranch: z.string().min(1).max(250).nullable().default(null),
        /**
         * Check out this pull request in `cwd` first (`gh pr checkout`; not with a worktree or a branch). DIRTY when the
         * folder has changes ("3 changed files. Commit or stash them first."), GH_FAILED with gh's reason.
         */
        checkoutPullRequest: z.object({ number: z.number().int().positive(), repo: GithubOrigin.shape.repo }).optional(),
        /**
         * The issue or pull request New session was filled in from, kept with the session (`github.origin`). In a
         * session from a fork's pull request Seshboard can't push to (`readOnly`), push and Create pull request are off.
         */
        github: GithubOrigin.optional(),
        /**
         * Start it as the project's orchestrator (docs/orchestrator.md): it gets the tools that start and track other
         * sessions, and the sessions it starts show under it.
         */
        orchestrator: z.boolean().optional(),
        /**
         * The session it goes under in the sidebar (Start session from a selection in that session's conversation).
         * Left out when that session no longer exists.
         */
        parentSessionId: SessionId.optional(),
        /**
         * The session this one replaces: it ended before it wrote a transcript, and its message is sent again. It gets the
         * worktree that one left, or one with another name when that one is in use.
         */
        restartOf: SessionId.optional(),
      }),
      result: z.object({ sessionId: z.string() }),
    },
    /** What Auto picked for a session, also when it isn't running (null: Auto didn't pick its model). */
    'session.autoPick': { params: z.object({ sessionId: SessionId }), result: z.object({ autoPick: AutoPick.nullable() }) },
    /**
     * Sends a message, resuming the session first when it isn't running in this app.
     * Fails with SESSION_BUSY_ELSEWHERE when another Claude Code process has it open, unless `fork` is set.
     */
    'session.send': {
      params: z.object({
        sessionId: SessionId,
        text: Prompt,
        attachments: z.array(ImageAttachment).max(20).default([]),
        fork: z.boolean().default(false),
        /**
         * While Claude is working: `queue` holds the message until the turn ends (it shows in the queue meanwhile),
         * `steer` hands it to Claude now so it reads it at its next step, `now` stops the turn and runs it at once.
         * Nothing differs while Claude is idle.
         */
        mode: SendMode.default('queue'),
      }),
      result: z.object({
        sessionId: z.string(),
        /** The message's uuid in the transcript, or the queue entry's id when `queued`. */
        messageUuid: z.string(),
        /** Held in the queue instead of sent. */
        queued: z.boolean().default(false),
      }),
    },
    /** Takes a message out of a session's queue; the result is what it held, to put back in the message box. */
    'session.queue.remove': {
      params: z.object({ sessionId: SessionId, id: z.string() }),
      result: z.object({ message: z.object({ text: z.string(), attachments: z.array(ImageAttachment) }).nullable() }),
    },
    /** Moves a queued message to another place in the queue (0 is next). */
    'session.queue.move': { params: z.object({ sessionId: SessionId, id: z.string(), toIndex: z.number().int().min(0) }), result: z.object({}) },
    /** Sends one queued message now, stopping Claude's turn; the rest keep waiting. */
    'session.queue.sendNow': { params: z.object({ sessionId: SessionId, id: z.string() }), result: z.object({}) },
    /** After a stopped or failed turn: sends the next queued message and lets the queue move on by itself again. */
    'session.queue.resume': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /** The browser tabs you pinned, a session's or the Browser view's (`owner: 'browser'`), to restore at start. */
    'browser.pinned.list': { params: z.object({}), result: z.object({ tabs: z.array(PinnedBrowserTab) }) },
    /** Pins a tab, or updates one already pinned (its address and title as you browse, its place). */
    'browser.pinned.save': { params: z.object({ tab: PinnedBrowserTab.omit({ pinnedAt: true }) }), result: z.object({}) },
    'browser.pinned.remove': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({}) },
    /** An owner's pinned tabs in this order. */
    'browser.pinned.reorder': { params: z.object({ owner: z.string().min(1).max(200), ids: z.array(z.string().min(1).max(100)).max(500) }), result: z.object({}) },
    /** Your browser favourites, in order. */
    'browser.favorites.list': { params: z.object({}), result: z.object({ favorites: z.array(BrowserFavorite) }) },
    /** Adds a favourite, or updates one (its title, icon, place). */
    'browser.favorites.save': { params: z.object({ favorite: BrowserFavorite.omit({ createdAt: true }) }), result: z.object({}) },
    'browser.favorites.remove': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({}) },
    /** A page opened in the browser (`counted`), or its title as it changes (not counted again), for the history. */
    'browser.history.visit': {
      params: z.object({
        url: z.string().min(1).max(8000),
        title: z.string().max(500),
        counted: z.boolean(),
        profileId: z.string().max(100).nullable().optional(),
        /** The tab that opened it, for the History view's visits; without one only the suggestions keep it. */
        tabId: z.string().min(1).max(100).optional(),
        /** The session whose browser it is; null for the Browser view. */
        sessionId: z.string().max(200).nullable().optional(),
        /** That session's folder. */
        project: z.string().max(4096).nullable().optional(),
        /** The session's agent opened it (the `browser` tools' open). */
        byAgent: z.boolean().optional(),
      }),
      result: z.object({}),
    },
    /** The site's icon, for the History view: kept once per site. */
    'browser.history.icon': { params: z.object({ url: z.string().min(1).max(8000), favicon: z.string().max(65_536).regex(/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i) }), result: z.object({}) },
    /** The History view's visits, newest first: those whose title or address holds `query`, of one session when given. */
    'browser.history.list': {
      params: z.object({ query: z.string().max(500).optional(), sessionId: z.string().max(200).optional(), limit: z.number().int().min(1).max(2000) }),
      result: z.object({ visits: z.array(BrowserVisit) }),
    },
    /** Removes one visit from the history. */
    'browser.history.remove': { params: z.object({ id: z.number().int() }), result: z.object({}) },
    /**
     * Clears the visits in [from, to) (a day), of one session when given; with neither, all history, the address bar's
     * suggestions with it.
     */
    'browser.history.clear': {
      params: z.object({ from: z.number().int().optional(), to: z.number().int().optional(), sessionId: z.string().max(200).optional() }),
      result: z.object({ removed: z.number().int() }),
    },
    /** The pages in the history whose address or title holds `query`, most opened and most recent first. */
    'browser.history.search': { params: z.object({ query: z.string().max(500), limit: z.number().int().min(1).max(100), profileId: z.string().max(100).nullable().optional() }), result: z.object({ entries: z.array(BrowserHistoryEntry) }) },

    /** Your browser bookmarks, in order: every project's and the ones for everywhere. */
    'browser.bookmarks.list': { params: z.object({}), result: z.object({ bookmarks: z.array(BrowserBookmark) }) },
    /** Adds a bookmark, or updates one (its name, folder, project, icon, place). */
    'browser.bookmarks.save': { params: z.object({ bookmark: BrowserBookmark.omit({ createdAt: true }) }), result: z.object({}) },
    'browser.bookmarks.remove': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({}) },
    /** Your browser profiles (not the built-in Default one), in order; `browser.profiles.changed` follows each change. */
    'browser.profiles.list': { params: z.object({}), result: z.object({ profiles: z.array(BrowserProfile) }) },
    /** A new browser profile, last in the list. Fails when another profile would answer to the same name there. */
    'browser.profiles.create': {
      params: z.object({ name: z.string().min(1).max(60), color: ProfileColor, projectRoot: z.string().max(4096).nullable() }),
      result: z.object({ profile: BrowserProfile }),
    },
    /** Renames a browser profile, or gives it another colour or place. */
    'browser.profiles.update': {
      params: z.object({ id: z.string().uuid(), name: z.string().min(1).max(60).optional(), color: ProfileColor.optional(), projectRoot: z.string().max(4096).nullable().optional() }),
      result: z.object({}),
    },
    /**
     * Removes a browser profile, its pinned tabs and its history. Main clears its pages' data first (`window.seshboard`);
     * the empty partition folder stays on disk.
     */
    'browser.profiles.delete': { params: z.object({ id: z.string().uuid() }), result: z.object({}) },
    /** Reset's part in the engine: forgets the profile's history (`id` null: the Default profile's). Main clears the rest. */
    'browser.profiles.reset': { params: z.object({ id: z.string().uuid().nullable(), history: z.boolean() }), result: z.object({}) },
    /** Every session's Up next as it is kept (also sessions that aren't running); `upNext.changed` follows each change. */
    'upNext.list': { params: z.object({}), result: z.object({ queues: z.array(z.object({ sessionId: z.string(), queue: z.array(QueuedMessage) })) }) },
    /** Claude's answers to messages you sent while it worked (Answer while working), oldest first; `midTurnReplies.changed` follows each change. */
    'session.midTurnReplies': { params: z.object({ sessionId: SessionId }), result: z.object({ replies: z.array(MidTurnReply) }) },
    /**
     * Asks about the session (Ask about this session, or `/btw`): Claude answers from the session's conversation and
     * the project, with read-only tools (read files, search, git status, diff, log and show), and nothing is added to
     * the conversation. It runs beside a turn in progress, never in Up next. Without `threadId` it starts a new
     * thread; with one, the thread's earlier questions and answers go along. The answer comes through `session.ask`
     * events with the returned ids.
     */
    'session.ask': {
      params: z.object({
        sessionId: SessionId,
        threadId: z.string().max(100).optional(),
        question: z.string().trim().min(1).max(MAX_SIDE_QUESTION_LENGTH),
        /** A failed question in the thread that this asks again: it goes, and this one takes its place at the end. */
        replaces: z.string().max(100).optional(),
      }),
      result: z.object({ threadId: z.string(), id: z.string(), at: z.number() }),
    },
    /** The threads kept for a session, newest first. */
    'session.askThreads': { params: z.object({ sessionId: SessionId }), result: AskThreadList },
    /** Stops Claude's turn. Its background tasks keep running unless `stopTasks` (Stop and archive, Run again) ends them too; Stop all in the tasks list is `session.stopTask` for each. */
    'session.interrupt': { params: z.object({ sessionId: SessionId, stopTasks: z.boolean().optional() }), result: z.object({}) },
    /**
     * Sends the shell command or subagent Claude waits for to the background, as Ctrl+B does in the terminal: the turn
     * goes on and a notification comes when it ends. `backgrounded` is false when none of the calls Seshboard knew in the foreground was still there (it ended meanwhile). Throws when background tasks are turned off for the session.
     */
    'session.background': { params: z.object({ sessionId: SessionId }), result: z.object({ backgrounded: z.boolean() }) },
    /** Stops one of the session's background tasks (a shell command, subagent or workflow); Claude is told it was stopped. */
    'session.stopTask': { params: z.object({ sessionId: SessionId, taskId: z.string() }), result: z.object({}) },
    /**
     * Keep awake until done (#241): holds sleep off until the session is done, its background tasks included, then
     * turns itself off. Only for a session running here; the host's `keepAwake` reports it.
     */
    'session.keepAwake': { params: z.object({ sessionId: SessionId, on: z.boolean() }), result: z.object({}) },
    /**
     * The end of what a background command printed, from the output file Claude Code named in the transcript (the
     * engine reads only task output files). `missing`: no such file, yet or any more. `urls`: local addresses a dev
     * server printed, from the start of the file too, for the web preview.
     */
    'session.taskOutput': {
      params: z.object({ sessionId: SessionId, outputFile: AbsolutePath }),
      result: z.object({ text: z.string(), size: z.number(), truncated: z.boolean(), missing: z.boolean(), urls: z.array(z.string()) }),
    },
    /**
     * A new session with this one's conversation up to and including `messageUuid`. `editOf`: the prompt Edit and resend
     * is for (`messageUuid` is the message before it): a provider that forks only where a turn ends (Codex) forks just
     * before that prompt instead.
     */
    'session.forkAt': { params: z.object({ sessionId: SessionId, messageUuid: z.string(), editOf: z.string().optional() }), result: z.object({ sessionId: z.string() }) },
    /**
     * Restores the files Claude changed to how they were before one of your messages
     * (`dryRun` reports what would change). The conversation itself is untouched.
     */
    'session.rewind': {
      params: z.object({ sessionId: SessionId, messageUuid: z.string(), dryRun: z.boolean().default(false) }),
      result: RewindResult,
    },
    /** The model, effort and permission mode a session resumes with (the set calls only save them while it isn't running). */
    'session.savedSettings': {
      params: z.object({ sessionId: SessionId }),
      result: z.object({ model: z.string().nullable(), effort: Effort.nullable(), permissionMode: PermissionMode }),
    },
    'session.setPermissionMode': { params: z.object({ sessionId: SessionId, mode: PermissionMode }), result: z.object({}) },
    'session.setModel': { params: z.object({ sessionId: SessionId, model: z.string().max(200).nullable() }), result: z.object({}) },
    /** Changes how hard Claude thinks, for this session only (null: back to the default). */
    'session.setEffort': { params: z.object({ sessionId: SessionId, effort: Effort.nullable() }), result: z.object({}) },
    /** Turns fast mode on or off for this run of a session; it isn't saved, so every start is at standard speed. */
    'session.setFastMode': { params: z.object({ sessionId: SessionId, on: z.boolean() }), result: z.object({}) },
    /** What fills a running session's context window, by category. */
    'session.context': { params: z.object({ sessionId: SessionId }), result: ContextUsage },
    /** Stops the Claude Code process behind a session (the transcript stays; sending resumes it). */
    'session.close': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /**
     * Stops the process behind a session and starts it again on the same session, so it reads new settings, skills and
     * MCP servers (after a sync brought them). The conversation stays. Refused (SESSION_BUSY) during a turn.
     */
    'session.restart': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /**
     * After Claude Code failed to start: starts it again and sends the messages it never got (`SessionHostInfo.unsent`).
     * Fails with START_FAILED when it fails again before it starts.
     */
    'session.retry': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    'session.respond': { params: z.object({ requestId: z.string(), decision: PermissionDecision }), result: z.object({}) },
    /** Slash commands, skills and plugin commands available to a session (or folder, for a new one). */
    'session.commands': {
      params: z.object({ sessionId: SessionId.optional(), cwd: AbsolutePath.optional(), profileId: ProfileId.optional() }),
      result: z.object({ commands: z.array(SlashCommand) }),
    },
    /** MCP servers, agents, skills and commands, and plugins for a session (live when it runs here) or a folder. */
    'session.capabilities': {
      /** `refresh` skips the folder's cached answer; `reload` also has a running session read its plugins and MCP servers again. */
      params: z.object({ sessionId: SessionId.optional(), cwd: AbsolutePath, refresh: z.boolean().default(false), reload: z.boolean().default(false), profileId: ProfileId.optional() }),
      result: Capabilities,
    },
    /** What a session may reach without asking: folders, permission rules, web sites and its sandbox (the Access panel). */
    'session.access': { params: z.object({ sessionId: SessionId, cwd: AbsolutePath }), result: SessionAccess },
    /** Takes a site back from a session, or from its whole project: the browser tools ask again there. */
    'session.access.removeSite': { params: z.object({ sessionId: SessionId, site: AccessSite }), result: z.object({}) },
    /**
     * Adds a folder to a Claude Code session, as if it were its own, or to every session of its project. A running one
     * has it at once, and it stays when the session stops and starts again.
     */
    'session.access.addFolder': { params: z.object({ sessionId: SessionId, cwd: AbsolutePath, path: AbsolutePath, scope: z.enum(['session', 'project']) }), result: z.object({}) },
    /** Removes a folder added there (`AccessFolder.added`). One from a settings file or a card stays. */
    'session.access.removeFolder': { params: z.object({ sessionId: SessionId, cwd: AbsolutePath, path: AbsolutePath, scope: z.enum(['session', 'project']) }), result: z.object({}) },
    /**
     * Drops every cached list of skills and commands, so skills added or removed on disk show up.
     * Running sessions re-read their skill folders when they next list them; windows get `commands.changed`.
     */
    'skills.reload': { params: z.object({}), result: z.object({}) },
    /**
     * Has every session running here read its plugins and MCP servers again (as /reload-plugins does), so a server
     * added after it started is there for its next turn; a session in a turn reloads when the turn ends.
     * Also drops the cached lists, as `skills.reload` does.
     */
    'mcp.reload': { params: z.object({}), result: z.object({}) },
    /** Turns an MCP server on or off, or reconnects it, in a session running in this app. */
    'session.mcp': {
      params: z.object({ sessionId: SessionId, server: z.string().max(200), action: z.enum(['enable', 'disable', 'reconnect']) }),
      result: z.object({}),
    },
    /**
     * An MCP App's page (or another resource it asks for) from the session's MCP server, as `resources/read` gives it.
     * `callId`: the tool call it draws, so the server can scope it. Sessions of a provider with MCP Apps (Codex).
     */
    'mcpApp.resource': {
      params: z.object({ sessionId: SessionId, server: z.string().max(200), uri: z.string().max(4096), callId: z.string().max(200).nullable() }),
      result: z.object({ contents: z.array(z.json()) }),
    },
    /**
     * A tool an MCP App calls on its own server (`tools/call`), in a session running here. Only tools the server lets
     * apps call. A tool that isn't read-only fails with `NEEDS_CONFIRMATION` until `confirmed`: the app asks you first.
     */
    'mcpApp.callTool': {
      params: z.object({ sessionId: SessionId, server: z.string().max(200), tool: z.string().max(200), arguments: z.json(), confirmed: z.boolean().default(false) }),
      result: z.json(),
    },
    /** Starts a Claude Code process for a folder ahead of time so the first message answers faster. */
    'session.prewarm': {
      // The effort the new session will start with: Claude Code reads it only at startup.
      params: z.object({ cwd: AbsolutePath, profileId: ProfileId.nullable().default(null), effort: Effort.nullable().default(null) }),
      result: z.object({}),
    },
    /**
     * Fetches the remote branch a new worktree from `baseRef` starts from (`origin/dev`), while the prompt is written, so
     * Start finds it fresh and doesn't wait on the network. Does nothing when that start fetches nothing.
     */
    'worktree.prefetch': {
      params: z.object({ cwd: AbsolutePath, baseRef: WorktreeRequest.shape.baseRef }),
      result: z.object({}),
    },
    'models.list': { params: z.object({}), result: z.object({ models: z.array(ModelOption) }) },
    /**
     * Plan usage (5-hour and weekly limits) from Claude Code's /usage report, or for a Codex profile its rate limits in
     * the same meters (`session`, `weekly_all`, a model's `weekly_scoped`). Cached for a minute; `refresh` fetches now.
     * `usage` is null without a plan (signed out, an API key) or before the first fetch. A Copilot profile is refused
     * (`NOT_CLAUDE_PROFILE`): its premium requests are `providers.quota`.
     */
    'usage.get': {
      /** The profile whose plan to report (default: the default profile). */
      params: z.object({
        refresh: z.boolean().default(false),
        profileId: ProfileId.optional(),
        /** Without `refresh`: how old cached numbers may be before this fetches again (default a minute). The window coming back into focus passes two minutes. */
        maxAgeMs: z.number().int().positive().optional(),
        /** The Usage view is open on the profile: Vibe's plan is read then (else its last read answers, with its age in `fetchedAt`). */
        open: z.boolean().optional(),
      }),
      result: z.object({ usage: UsageSnapshot.nullable(), error: z.string().nullable() }),
    },
    /**
     * Where a profile's tokens went in a period, from its transcripts (read in the background; `scan` is set while the
     * first read runs). `groupBy` picks the rows; `model` narrows everything to one model (the model panel). Local
     * days follow `timeZone` (IANA). Profiles that share a config folder report the same numbers.
     */
    'usage.breakdown': {
      params: z.object({
        profileId: ProfileId.optional(),
        period: UsagePeriod,
        groupBy: UsageGroup.default('session'),
        model: z.string().max(200).nullable().default(null),
        timeZone: z.string().max(100).default('UTC'),
      }),
      result: UsageBreakdown,
    },
    /**
     * The estimated API cost of each running plan window (the 5-hour one and the weekly ones), from the profile's
     * transcripts on this computer. A window without a reset time ahead has none.
     */
    'usage.cost': {
      params: z.object({ profileId: ProfileId.optional() }),
      result: z.object({ windows: z.array(WindowCost) }),
    },
    /**
     * The estimated API cost of one session since it started, in US dollars: its transcript and the helper calls made
     * for it. `cost` is null before any of its tokens were read; `partial` when a model without a known price was left out.
     */
    'usage.sessionCost': {
      params: z.object({ sessionId: SessionId, profileId: ProfileId.optional() }),
      result: z.object({ cost: z.object({ usd: z.number(), partial: z.boolean() }).nullable() }),
    },
    /** A profile's plan % over the period, per window, as recorded from /usage results and rate-limit updates. */
    'usage.history': {
      params: z.object({ profileId: ProfileId.optional(), period: UsagePeriod, timeZone: z.string().max(100).default('UTC') }),
      result: PlanHistory,
    },

    /** Profiles at a plan usage limit, the sessions armed to resume when it resets, and those that gave up; `limits.changed` follows each change. */
    'limits.state': { params: z.object({}), result: LimitsState },
    /** Resume now: sends a short message to a session a usage limit stopped, and lets its queue move on once a turn gets through. */
    'limits.resume': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /** Resume when it resets: arms (or disarms) a session to continue by itself shortly after its profile's limit resets. */
    'limits.arm': { params: z.object({ sessionId: SessionId, armed: z.boolean() }), result: z.object({}) },
    /** Profiles whose login stopped working (signed out, expired), and the sessions it stopped; `signIn.changed` follows each change. */
    'signIn.state': { params: z.object({}), result: SignInState },
    /**
     * Sign in: runs `claude auth login` with the session's profile in a terminal tab of the session. When it succeeds, the
     * sessions the login stopped start again and continue where they left off.
     */
    'signIn.start': { params: z.object({ sessionId: SessionId }), result: TerminalInfo },
    /** Signed in some other way: the sessions the profile's login stopped start again and continue where they left off. */
    'signIn.continue': { params: z.object({ sessionId: SessionId }), result: z.object({}) },

    // --- Folders, files and editors -----------------------------------------------------------
    /**
     * The folder quick questions run in (created when missing): `path` in Seshboard's home folder, where a session
     * started with it as its folder gets a folder of its own (`<day>-<slug>`), and `legacy`, the one folder questions
     * shared before, whose sessions stay there. Neither is a project: `projects.list` leaves them out, and adding,
     * renaming or setting defaults for either is refused (INVALID). Their sessions' `projectRoot` is `path`.
     */
    'questions.folder': { params: z.object({}), result: z.object({ path: AbsolutePath, legacy: AbsolutePath }) },
    /**
     * The "This looks like a project" hint of a question with a folder of its own: null for any other session, one
     * moved already, or one whose hint was turned off. `looksLikeProject` follows what is in the folder now;
     * `suggested` is where Move offers to put it (`~/Developer/<slug>`).
     */
    'questions.hint': {
      params: z.object({ sessionId: SessionId }),
      result: z.object({ folder: AbsolutePath, name: z.string(), suggested: AbsolutePath, looksLikeProject: z.boolean() }).nullable(),
    },
    /** "Don't ask for this question": its hint stays off. */
    'questions.dismissHint': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /**
     * Moves a question's own folder to `to` (which must not exist yet; its parent is made), adds it as a project, runs
     * `git init` there when `gitInit`, and moves the session along (its process starts again there, as `switch_folder`
     * does). Refused while its turn runs (SESSION_BUSY), for a session without a folder of its own (NOT_FOUND), and for a
     * place that is taken or inside the questions folders (INVALID).
     */
    'questions.move': {
      params: z.object({ sessionId: SessionId, to: AbsolutePath, gitInit: z.boolean().default(false) }),
      result: z.object({ path: AbsolutePath, gitInit: z.enum(['done', 'failed', 'skipped']) }),
    },
    /** Whether `path` is a folder (`exists` is false for a file, with `isFile` set) and the git checkout it is in. */
    'projects.inspect': { params: z.object({ path: AbsolutePath }), result: ProjectInspection },
    /**
     * The folders in `path` (absolute, `~` or `~/…`) whose name starts with `prefix`, ignoring case: folders only,
     * sorted by name, at most 50, hidden ones only for a prefix that starts with a dot. `here` is `path` itself, null
     * when it is not a folder. Unreadable folders are left out; nothing here is an error. For typing a path in New session.
     */
    'fs.folders': {
      params: z.object({ path: z.string().min(1).max(1024), prefix: z.string().max(255).default('') }),
      result: z.object({ here: FolderEntry.nullable(), folders: z.array(FolderEntry) }),
    },
    /** Fuzzy file search for @-mentions (git-tracked and untracked-but-not-ignored files). */
    'files.search': {
      params: z.object({ cwd: AbsolutePath, query: z.string().max(500), limit: z.number().int().min(1).max(200).default(50) }),
      result: z.object({ files: z.array(z.string()) }),
    },
    /**
     * Which paths mentioned in a conversation exist, as absolute paths (null where none does): absolute,
     * `~/…`, or relative to `cwd`. Used to turn file names in Claude's replies into links. `near`: where the session worked,
     * for a relative path that isn't in `cwd` (a file of another repository). `sessionId`: look where its subagents worked too.
     */
    'files.resolve': {
      params: z.object({
        cwd: AbsolutePath.nullable(),
        paths: z.array(z.string().min(1).max(1024)).max(100),
        // Plain strings: they come from commands, so one in another platform's form is skipped instead of failing the call.
        near: z.object({ files: z.array(z.string().min(1).max(1024)).max(MAX_NEAR_FILES), folders: z.array(z.string().min(1).max(1024)).max(MAX_NEAR_FOLDERS) }).optional(),
        sessionId: SessionId.optional(),
      }),
      result: z.object({ paths: z.array(z.string().nullable()) }),
    },
    /**
     * Reads a Markdown, HTML or code file (see `previewKind`), or any other text file (`kind: 'text'`, a file with no
     * NUL byte in its first 8 KB), to show it. `content` is null when the file is over `MAX_PREVIEW_BYTES` (`size` still
     * says how big it is). HTML comes with a Content-Security-Policy meta added and its local images inlined as data
     * URIs, unless `raw` (the text as it is on disk, to edit it). `modified` is the mtime in ms. NOT_FOUND when it is
     * missing; UNSUPPORTED for a folder or a binary file.
     */
    'files.read': {
      params: z.object({ path: AbsolutePath, raw: z.boolean().optional() }),
      result: z.object({ kind: z.enum(['markdown', 'html', 'code', 'text']), size: z.number(), content: z.string().nullable(), modified: z.number() }),
    },
    /**
     * Saves text the user edited in the Files panel over a file that is already there, inside a folder Seshboard knows
     * (a session's folder or a project's root; its real path, so a link can't lead out). CONFLICT when the file's mtime
     * is not `expectedModified` (what `files.read` returned) any more. Keeps the file's line endings, byte order mark and
     * permissions, and writes a temporary file renamed over it. Never offered to a paired phone.
     */
    'files.write': {
      params: z.object({ path: AbsolutePath, content: z.string(), expectedModified: z.number() }),
      result: z.object({ modified: z.number(), size: z.number() }),
    },
    /**
     * Every file of a folder Seshboard knows (a session's folder or a project's root), relative to `cwd` with `/`,
     * sorted: git's tracked and untracked-but-not-ignored files, or a walk outside git. At most 50,000 (`truncated`).
     * NOT_FOUND for a folder Seshboard doesn't know.
     */
    'files.list': {
      params: z.object({ cwd: AbsolutePath }),
      result: z.object({ files: z.array(z.string()), truncated: z.boolean() }),
    },
    /**
     * The same folder for the Files panel with Show ignored files on: `files` as `files.list` gives them (outside git
     * with the dotfiles too), the files git ignores, and the folders left `closed`, which nothing has looked into:
     * ignored ones, heavy ones (`node_modules`), and the home folder's guarded ones. `files.folder` reads those.
     * Never offered to a paired phone or computer, and never part of what an agent gets.
     */
    'files.tree': { params: z.object({ cwd: AbsolutePath }), result: FilesTree },
    /**
     * One level of a folder of the project, for one `files.tree` left closed. `path` is relative to `cwd`, with `/`. At
     * most 5,000 entries (`truncated`). NOT_FOUND outside `cwd`, in `.git`, or when it is no folder.
     */
    'files.folder': { params: z.object({ cwd: AbsolutePath, path: z.string().min(1).max(4096) }), result: FilesFolder },
    /**
     * Searches inside the files of a folder Seshboard knows: `git grep` in a git checkout (respecting .gitignore,
     * skipping binary files), a scan of the folder's files elsewhere. `include` and `exclude` are comma-separated globs.
     * A new search with the same `searchId` cancels the one before (that one fails with CANCELLED). After 10 seconds
     * it returns what it found, `truncated`. `column` is 1-based in the line; `text` is the line cut to 400 characters
     * around the match, starting at `textStart`. INVALID_QUERY for a regular expression that doesn't compile.
     */
    'files.grep': {
      params: z.object({
        cwd: AbsolutePath,
        query: z.string().max(1000),
        regex: z.boolean().default(false),
        caseSensitive: z.boolean().default(false),
        wholeWord: z.boolean().default(false),
        include: z.string().max(2000).default(''),
        exclude: z.string().max(2000).default(''),
        limit: z.number().int().min(1).max(10_000).default(2000),
        searchId: z.string().max(100).optional(),
      }),
      result: z.object({
        matches: z.array(z.object({ path: z.string(), line: z.number(), column: z.number(), length: z.number(), text: z.string(), textStart: z.number() })),
        files: z.number(),
        truncated: z.boolean(),
      }),
    },
    /**
     * Reads an image a previewed file shows, as base64 (the shape of `transcript.image`). Only png, jpeg, gif, webp and
     * svg, checked by their first bytes rather than the extension, up to `MAX_PREVIEW_IMAGE_BYTES`. NOT_FOUND when it is
     * missing; UNSUPPORTED for a folder or something that isn't one of those images; TOO_LARGE over the limit.
     */
    'files.image': {
      params: z.object({ path: AbsolutePath }),
      result: z.object({ mediaType: z.string(), data: z.string() }),
    },
    'editors.list': { params: z.object({}), result: z.object({ editors: z.array(EditorInfo), defaultId: z.string().nullable() }) },
    /** The file icon themes installed in VS Code and the editors built on it (Insiders, Cursor, Windsurf, VSCodium). */
    'fileIcons.themes': { params: z.object({}), result: z.object({ themes: z.array(FileIconThemeInfo) }) },
    /** A file icon theme's associations, to pick each file's icon; null when it is no longer installed or can't be read. */
    'fileIcons.theme': { params: z.object({ id: z.string().min(1).max(500) }), result: z.object({ theme: FileIconTheme.nullable() }) },
    /** Icons of a theme as data URLs (SVG or PNG), by id; null for one it doesn't have or that can't be read. */
    'fileIcons.icons': {
      params: z.object({ id: z.string().min(1).max(500), icons: z.array(z.string().max(300)).max(500) }),
      result: z.object({ icons: z.record(z.string(), z.string().nullable()) }),
    },
    /**
     * Opens a folder or file (optionally at a line) in an editor; `editorId` defaults to the user's default. Picking an
     * editor makes it the default, unless `keepDefault` (an app pinned to the rail).
     */
    'editors.open': {
      params: z.object({ path: AbsolutePath, line: z.number().int().positive().optional(), editorId: z.string().optional(), keepDefault: z.boolean().optional() }),
      result: z.object({}),
    },
    'editors.setDefault': { params: z.object({ editorId: z.string() }), result: z.object({}) },

    // --- Project actions -----------------------------------------------------------------------
    /** Merged actions for a project: yours for it, then shared (.seshboard.json), then global. */
    'actions.list': {
      params: z.object({ projectRoot: AbsolutePath }),
      result: z.object({ actions: z.array(ListedAction), sharedFile: z.string().nullable(), errors: z.array(z.string()) }),
    },
    /**
     * Saves one of your actions; `projectRoot: null` makes it global. `shared` saves it in the project's
     * .seshboard.json instead, for everyone on the project (and approves its command for you). `previousId` renames.
     */
    'actions.save': {
      params: z.object({ projectRoot: AbsolutePath.nullable(), action: ProjectAction, previousId: z.string().optional(), shared: z.boolean().optional() }),
      result: z.object({}),
    },
    /**
     * The order of the project's actions (above the message box, in menus and the editor), yours, across your own,
     * shared and global ones. Actions it leaves out follow in their usual order.
     */
    'actions.reorder': {
      params: z.object({ projectRoot: AbsolutePath, ids: z.array(z.string().max(64)).max(500) }),
      result: z.object({}),
    },
    /** Deletes one of your actions, or with `shared` takes it out of the project's .seshboard.json. */
    'actions.delete': { params: z.object({ projectRoot: AbsolutePath.nullable(), id: z.string(), shared: z.boolean().optional() }), result: z.object({}) },
    /**
     * Approves a shared action's exact command, kind and Run in new worktrees (a change to any needs approval again), or
     * an imported action of yours, as `seen` in the dialog: CHANGED when it is no longer that (its file changed meanwhile).
     */
    'actions.trust': {
      params: z.object({ projectRoot: AbsolutePath, id: z.string(), seen: z.object({ type: z.enum(['shell', 'prompt']), command: z.string(), runOnWorktreeCreate: z.boolean() }) }),
      result: z.object({}),
    },
    /** Starter actions for a project (package.json scripts, git, gh). */
    'actions.suggest': { params: z.object({ projectRoot: AbsolutePath }), result: z.object({ suggestions: z.array(ActionSuggestion) }) },
    /** Runs an action for a session: shell actions open a terminal tab, prompt actions message the session. */
    'actions.run': {
      params: z.object({ sessionId: SessionId, projectRoot: AbsolutePath, cwd: AbsolutePath, id: z.string() }),
      result: ActionRunResult,
    },

    // --- Canvases (docs/canvases.md) -------------------------------------------------------------
    // `cwd`: the session's folder, or the project picked on the activity bar's canvas view; null for no project.
    /** The canvases a session in `cwd` can open (`.seshboard/canvases` in its checkout), with what each is doing. Nothing is run. */
    'canvases.list': { params: z.object({ cwd: AbsolutePath }), result: z.object({ folder: z.string().nullable(), canvases: z.array(CanvasListed) }) },
    /** You said yes to running this canvas, as `hash` showed it: CHANGED when its file is no longer that. */
    'canvases.trust': { params: z.object({ cwd: AbsolutePath.nullable(), id: CanvasId, hash: z.string().max(128) }), result: z.object({}) },
    /** Starts the canvas if it isn't running and returns its page. UNTRUSTED before you trusted it. */
    'canvases.open': { params: z.object({ cwd: AbsolutePath.nullable(), id: CanvasId }), result: z.object({ url: z.string(), title: z.string().nullable() }) },
    /** Stops the canvas's process; opening it again starts it fresh. `hold`: you stopped it, so no panel starts it again by itself. */
    'canvases.stop': { params: z.object({ cwd: AbsolutePath.nullable(), id: CanvasId, hold: z.boolean().optional() }), result: z.object({}) },
    /** This window has the canvas open in a session's panel (or no longer): a canvas no window has open stops after a while. */
    'canvases.view': { params: z.object({ cwd: AbsolutePath.nullable(), id: CanvasId, viewing: z.boolean() }), result: z.object({}) },
    /** This window shows the canvas in this session's panel, in this look: the canvas hears it (`host.context()`). */
    'canvases.shown': { params: z.object({ cwd: AbsolutePath.nullable(), id: CanvasId, sessionId: SessionId.nullable(), title: z.string().max(300), theme: z.enum(['light', 'dark']) }), result: z.object({}) },
    /** Your canvases (the ones that are off too), for Settings › Canvases and the activity bar. `create` makes the folder first. */
    'canvases.mine': { params: z.object({ create: z.boolean().optional() }), result: z.object({ folder: z.string().nullable(), canvases: z.array(MyCanvas) }) },
    /** Saves one of your canvases' settings.json (Settings › Canvases): its projects, what its sessions start with, its own settings. */
    'canvases.saveSettings': { params: z.object({ id: CanvasId, settings: CanvasSettings }), result: z.object({}) },
    /** A project's own canvases on disk (`.seshboard/canvases` in its root), the ones it turned off too, for its settings. */
    /** One canvas as it is for `cwd` (a session's folder, a project picked on the activity bar, or null): NOT_FOUND when it is not there, off, or not for that project. */
    'canvases.get': { params: z.object({ cwd: AbsolutePath.nullable(), id: CanvasId }), result: CanvasListed },
    'canvases.ofProject': { params: z.object({ root: AbsolutePath }), result: z.object({ canvases: z.array(z.object({ id: z.string(), name: z.string() })) }) },
    /** Copies a project's canvas into your canvases folder (Copy to my canvases); the copy's id. It asks for trust before it runs. */
    'canvases.copyToMine': { params: z.object({ cwd: AbsolutePath, id: CanvasId }), result: z.object({ id: z.string() }) },
    /** What is wrong with a folder for your canvases, or null when it is fine (Settings › Canvases › Change). */
    'canvases.checkFolder': { params: z.object({ folder: z.string().max(1024) }), result: z.object({ problem: z.string().nullable() }) },
    /** The end of the canvas's log: what it wrote (stdout, stderr, `host.log`) and what Seshboard did with it. */
    'canvases.log': { params: z.object({ cwd: AbsolutePath.nullable(), id: CanvasId }), result: z.object({ lines: z.array(CanvasLogLine) }) },
    /**
     * You press Show or Undo on a canvas change in a conversation (`canvasChange.ts`): runs that action of that canvas
     * through the same checks as the agent's `canvas_action` there. `project` is the one the agent's call named, if any.
     */
    'canvases.action': { params: z.object({ sessionId: SessionId, canvas: CanvasId, project: z.string().max(1024).nullable(), action: z.string().min(1).max(64), input: z.unknown() }), result: z.object({ text: z.string() }) },
    /** A session's panel shows one of your canvases on another project (its picker), or on the session's own (null). */
    'canvases.useProject': { params: z.object({ sessionId: SessionId, id: CanvasId, project: AbsolutePath.nullable() }), result: z.object({}) },
    /** Your answer to a canvas's `host.startSessions` (`canvases.startAsk`): start them, or not. The first answer counts. */
    'canvases.startAnswer': { params: z.object({ askId: z.string().max(100), allow: z.boolean() }), result: z.object({}) },
    /** Your answer to a canvas's `host.send` (`canvases.sendAsk`). The first answer counts. */
    'canvases.sendAnswer': { params: z.object({ askId: z.string().max(100), answer: CanvasSendChoice }), result: z.object({}) },
    /** Whom a canvas may message, for its settings. */
    'canvases.sending': { params: z.object({ cwd: AbsolutePath.nullable(), id: CanvasId }), result: CanvasSending },
    /** The companions of a project's canvas, picked in its settings (null: the ones that work in its project). Kept on this computer. */
    'canvases.setCompanions': { params: z.object({ cwd: AbsolutePath, id: CanvasId, companions: z.array(z.string().max(200)).max(50).nullable() }), result: z.object({}) },
    /** Takes an Always allow back: the next message asks again. */
    'canvases.forgetAllow': { params: z.object({ cwd: AbsolutePath.nullable(), id: CanvasId, kind: z.enum(['companion', 'session']), targetId: z.string().max(200) }), result: z.object({}) },

    // --- Saved prompts ---------------------------------------------------------------------------
    /**
     * Your prompts for every project, plus the project's own (just for you, and shared in its .seshboard.json)
     * when `root` is given, most recently used first. `errors` says what in the shared file couldn't be read.
     */
    'savedPrompts.list': {
      params: z.object({ root: AbsolutePath.optional() }),
      result: z.object({ prompts: z.array(SavedPrompt), errors: z.array(z.string()) }),
    },
    /** Creates a prompt (without an `id`) or updates one in its place. Shared ones are written to the project's file. */
    'savedPrompts.save': { params: z.object({ prompt: SavedPromptInput }), result: z.object({ prompt: SavedPrompt }) },
    'savedPrompts.delete': { params: z.object({ id: SavedPromptId, scope: PromptScope }), result: z.object({}) },
    /**
     * Moves a prompt to another place (global, just for you, shared; in another project too) in one step: it is
     * written there first, then taken out of where it was, so a failure loses nothing. WRITE_FAILED says why.
     */
    'savedPrompts.move': { params: z.object({ id: SavedPromptId, from: PromptScope, to: PromptScope }), result: z.object({ prompt: SavedPrompt }) },
    /** A prompt was sent: counts it, for ordering. Shared prompts' counts stay in the database. */
    'savedPrompts.used': { params: z.object({ id: SavedPromptId, scope: PromptScope }), result: z.object({}) },
    // --- Personas (#560) ---------------------------------------------------------------------------------
    /** The built-in personas and yours, for the gallery. */
    'personas.list': { params: z.object({}), result: z.object({ personas: z.array(PersonaSchema) }) },
    /**
     * Creates a persona of yours (without an `id`) or updates one. A built-in is never changed: a copy has it as
     * `basedOn`, and `relink` moves the companions linked to that built-in to the copy.
     */
    'personas.save': { params: z.object({ persona: PersonaDraftSchema, relink: z.boolean().default(false) }), result: z.object({ persona: PersonaSchema }) },
    /** Deletes one of yours. A companion linked to it goes back to its own text, or keeps this persona's as its own. */
    'personas.delete': { params: z.object({ id: PersonaIdSchema }), result: z.object({}) },
    // --- GitHub issues and pull requests (through gh, read-only) --------------------------------------
    /** Whether the `#` list works in a project: `no-gh`, `not-signed-in`, `not-github` or `ok`. Checked once a minute. */
    'github.status': {
      params: z.object({ root: AbsolutePath }),
      result: z.object({ available: z.boolean(), reason: z.enum(['ok', 'no-gh', 'not-signed-in', 'not-github']), repo: z.string().nullable() }),
    },
    /**
     * Open issues and pull requests of the project's repository, at most 10 of each, for the `#` list and saved prompts'
     * blanks (cached per project and query for a minute; `refresh` asks gh again). An empty query lists the most
     * recently updated; a number or `#123` puts that item first, open or closed; a pasted link finds that item, in any
     * repository. Never fails: without gh, a sign-in or a GitHub remote the lists are empty with a `reason`, and a
     * rate limit or a network error keeps the last lists (`stale`).
     */
    'github.search': {
      params: z.object({ root: AbsolutePath, query: z.string().max(500).default(''), refresh: z.boolean().default(false) }),
      result: GithubSearchResult,
    },
    /** An issue with its text, from a link, `#123` or `123` (cached for a minute). Null with a reason when it can't be read. */
    'github.issue': {
      params: z.object({ root: AbsolutePath, ref: z.string().trim().min(1).max(500) }),
      result: z.object({ issue: GithubIssueDetail.nullable(), reason: GithubReason, message: z.string().nullable() }),
    },
    /** A pull request with its text, branches, whether you can push to it and its unresolved review comments. */
    /** The issue or pull request a session was started from (New session from it); null for any other session. */
    'github.origin': { params: z.object({ sessionId: SessionId }), result: z.object({ origin: GithubOrigin.nullable() }) },
    'github.pr': {
      params: z.object({ root: AbsolutePath, ref: z.string().trim().min(1).max(500) }),
      result: z.object({ pr: GithubPrDetail.nullable(), reason: GithubReason, message: z.string().nullable() }),
    },

    /**
     * Full-text search over your prompts and Claude's replies in every session, best matches first.
     * `indexing` reports background progress while transcripts are still being indexed.
     */
    'search.query': {
      // `switchboard` searches only the sessions started or continued in Seshboard, as the sidebar lists them.
      // Memories (`memories`) match their name, description and text; `memoryTypes` and `memoryScope` (a project root,
      // `personal` or `all`) narrow them, and `only` leaves out conversations or memory.
      params: z.object({
        query: z.string().max(MAX_SEARCH_QUERY_LENGTH),
        limit: z.number().int().min(1).max(500).default(200),
        scope: z.enum(['switchboard', 'all']).default('all'),
        only: z.enum(['all', 'conversations', 'memory']).default('all'),
        memoryTypes: z.array(z.string().max(40)).max(10).default([]),
        memoryScope: z.string().max(4096).default('all'),
      }),
      result: z.object({ hits: z.array(SearchHit), memories: z.array(MemoryHit), indexing: z.object({ indexed: z.number(), total: z.number() }) }),
    },
    /**
     * What to look at in a project's memory and the personal folder (`root` null: personal only): stale references,
     * duplicates, MEMORY.md against its folder, an index past what loads, old memories. Read-only; cached until files change.
     */
    'memory.health': { params: z.object({ root: AbsolutePath.nullable() }), result: z.object({ findings: z.array(HealthFinding) }) },
    /** What Fix index would change in a MEMORY.md: only lines for missing files out, lines for unlisted memories in. */
    'memory.fixIndexPreview': { params: z.object({ root: AbsolutePath.nullable(), indexPath: AbsolutePath }), result: z.object({ diff: z.string() }) },
    'memory.fixIndex': { params: z.object({ root: AbsolutePath.nullable(), indexPath: AbsolutePath }), result: z.object({}) },
    /** What in a text looks like a token, key or password (the same check as sharing and importing). Nothing is kept. */
    'memory.checkSecrets': { params: z.object({ text: z.string().max(500_000) }), result: z.object({ found: z.array(z.string()) }) },
    /** The memories a session wrote (their `metadata.originSessionId`), newest first. */
    'memory.bySession': { params: z.object({ sessionId: SessionId }), result: z.object({ memories: z.array(MemoryHit) }) },

    // --- Git -----------------------------------------------------------------------------------
    /**
     * What changed in the checkout a session works in (see ChangesBase), from a look at most a second old; `fresh`
     * looks again (after an action that changed it). Watching windows get the result as `git.changed` too.
     */
    'git.changes': { params: z.object({ cwd: AbsolutePath, base: ChangesBase, fresh: z.boolean().optional() }), result: GitChanges },
    /** Sends `git.changed` for the checkout with every new result (the first one too) until `git.unwatch`. */
    'git.watch': { params: z.object({ cwd: AbsolutePath, base: ChangesBase }), result: z.object({}) },
    'git.unwatch': { params: z.object({ cwd: AbsolutePath, base: ChangesBase }), result: z.object({}) },
    'git.diff': {
      params: z.object({ cwd: AbsolutePath, base: ChangesBase, path: z.string().max(4096) }),
      result: z.object({ diff: z.string(), truncated: z.boolean() }),
    },
    /**
     * An image file's two sides in a diff, for the mode the list was made in: `before` from git, `after` from the
     * working tree, each null when the file isn't there (see DiffImage). Up to `MAX_PREVIEW_IMAGE_BYTES` a side.
     */
    'git.diffImages': {
      params: z.object({ cwd: AbsolutePath, base: ChangesBase, path: z.string().max(4096) }),
      result: z.object({ before: DiffImage.nullable(), after: DiffImage.nullable() }),
    },
    /**
     * Local branches of the repository at `cwd`, and the one checked out (null when detached or not a repo).
     * `checkedOutElsewhere`: the branches checked out in another worktree, which git won't switch to here.
     */
    'git.branches': {
      params: z.object({ cwd: AbsolutePath }),
      result: z.object({
        current: z.string().nullable(),
        branches: z.array(z.string()),
        checkedOutElsewhere: z.array(z.string()).optional(),
        /** Remote branches (`origin/dev`), most recent first: a new worktree can start from one. */
        remoteBranches: z.array(z.string()).optional(),
      }),
    },
    /**
     * Checks out a branch in the checkout at `cwd` with `git switch` (one only a remote has, as a new local
     * branch that tracks it, from `origin` when more remotes have it): uncommitted changes that
     * don't conflict come along, and git refuses (GIT_FAILED) when they do. Nothing is stashed or
     * discarded. Refused (SESSION_BUSY) while Claude is working in a session in this checkout.
     */
    'git.switch': { params: z.object({ cwd: AbsolutePath, branch: z.string().min(1).max(250) }), result: z.object({ current: z.string().nullable() }) },
    /** The checkout's page on github.com (at the branch when it is pushed); null when no remote is on GitHub. */
    'git.github': { params: z.object({ cwd: AbsolutePath }), result: z.object({ repo: z.string(), url: z.string() }).nullable() },
    /** The pages of the checkout's repository on the web, from its remotes and what git knows here (no network). Null when no remote says one. */
    'git.pages': { params: z.object({ cwd: AbsolutePath }), result: RepoPages.nullable() },
    'git.stage': { params: z.object({ cwd: AbsolutePath, paths: z.array(z.string().max(4096)).max(5000), staged: z.boolean() }), result: z.object({}) },
    /** Puts files back to HEAD. New files go to the Trash. */
    'git.revert': { params: z.object({ cwd: AbsolutePath, paths: z.array(z.string().max(4096)).min(1).max(5000) }), result: z.object({}) },

    /**
     * Fetches, pulls or pushes the branch checked out at `cwd`, in a terminal tab of the session so you can see the
     * result. A branch without an upstream is pushed with `-u`. Pull is refused (SESSION_BUSY) while Claude is working
     * in this checkout. Pull requests go through `git.prCreate`. With `seen`, CHANGED when that isn't the checkout any more.
     */
    'git.sync': { params: z.object({ sessionId: SessionId, cwd: AbsolutePath, action: GitSyncAction, seen: SeenCheckout.optional() }), result: z.object({ terminalId: z.string() }) },
    /**
     * Fetches, or pulls the upstream into the branch checked out at `cwd`, without a session or terminal
     * (New session), and returns where the checkout stands afterwards. The pull only fast-forwards
     * (DIVERGED otherwise) and is refused (SESSION_BUSY) while Claude is working in this checkout.
     */
    'git.update': { params: z.object({ cwd: AbsolutePath, action: z.enum(['fetch', 'pull']) }), result: WorktreeStatus },
    /**
     * Commits with your message, in a terminal tab of the session so hooks and their output stay
     * visible. Commits what is staged; with nothing staged, every change (new files too) is staged
     * first. Refused (SESSION_BUSY) while Claude is working in this checkout, and NOTHING_TO_COMMIT on a clean one.
     * With `staged` true it never stages anything. `seen` as for `git.sync`.
     */
    'git.commit': { params: z.object({ sessionId: SessionId, cwd: AbsolutePath, message: z.string().trim().min(1).max(20_000), staged: z.boolean().optional(), seen: SeenCheckout.optional() }), result: z.object({ terminalId: z.string() }) },
    /**
     * A commit message for what `git.commit` would commit now, written by Haiku on the session's profile from the
     * change alone (files, stat and a capped patch, plus recent subjects for the style), never the conversation, so it
     * costs a few thousand tokens however long the session is. Nothing is staged. NOTHING_TO_COMMIT on a clean
     * checkout, NO_MESSAGE when Haiku didn't answer in time.
     */
    'git.commitMessage': { params: z.object({ sessionId: SessionId, cwd: AbsolutePath }), result: z.object({ message: z.string() }) },
    /**
     * What the Create pull request dialog starts with for the branch checked out at `cwd`: its commits and diff against
     * `base` (else the project's base, `projectBase`, else the remote's default branch), the remote's branches, the
     * repository's templates, a pull request it may have already, and whether gh is there and signed in.
     * NOT_A_REPO outside git; DETACHED, NO_REMOTE or WRONG_BRANCH when no pull request can come from here.
     */
    'git.prDraft': {
      params: z.object({ cwd: AbsolutePath, base: z.string().min(1).max(250).optional(), projectBase: z.string().min(1).max(250).nullable().default(null) }),
      result: PrDraft,
    },
    /**
     * Pushes the branch checked out at `cwd` without a terminal (`-u` to the push remote the first time; nothing can ask
     * for a password), then creates the pull request with `gh pr create`, the description on its stdin. With `web` it
     * opens nothing itself: it ends with GitHub's compare page, for when gh isn't there. Returns once it has started;
     * progress, the pull request or why it stopped arrive through `git.pr` with `jobId`. BUSY while one runs here.
     */
    'git.prCreate': {
      params: z.object({
        jobId: z.string().min(1).max(100),
        cwd: AbsolutePath,
        seen: SeenCheckout.optional(),
        title: z.string().trim().min(1).max(1_000),
        // Longer than GitHub takes, so the engine can say BODY_TOO_LONG rather than INVALID_PARAMS.
        body: z.string().max(2_000_000),
        base: z.string().min(1).max(250),
        draft: z.boolean().default(false),
        web: z.boolean().default(false),
      }),
      result: z.object({}),
    },
    /** The newest pull request of the branch checked out at `cwd`, from gh (cached for a few minutes; `fresh` asks again). Null without one, or without gh. */
    'git.prFor': { params: z.object({ cwd: AbsolutePath, fresh: z.boolean().default(false) }), result: z.object({ pr: WorktreePullRequest.nullable() }) },
    /** Marks a draft pull request ready for review (`gh pr ready`). GH_FAILED with gh's message. */
    'git.prReady': { params: z.object({ cwd: AbsolutePath, number: z.number().int().positive() }), result: z.object({}) },
    /**
     * The checks of the open pull request of the branch checked out at `cwd` (`gh pr checks`), null without one. A read
     * from the last 20 seconds is reused unless `fresh`; `afterPush` keeps asking for a while when there are none yet
     * (GitHub takes a moment to start them). While some run, the engine reads them again by itself (every 30 seconds,
     * every 5 minutes while no window has focus) and sends each read through `git.checks`; `sessionId` is the session
     * told through `git.checksFinished` when they finish.
     */
    'git.prChecks': {
      params: z.object({ cwd: AbsolutePath, sessionId: SessionId.optional(), fresh: z.boolean().default(false), afterPush: z.boolean().default(false) }),
      result: z.object({ checks: PrChecks.nullable() }),
    },
    /**
     * The end of each failed check's log (`gh run view <run> --job <job> --log-failed`): its last 150 lines, without
     * colours and timestamps, all of them together within what a message can hold.
     */
    'git.prCheckLogs': {
      params: z.object({ cwd: AbsolutePath, checks: z.array(z.object({ name: z.string().max(500), workflow: z.string().max(500), link: z.string().max(2_000) })).min(1).max(50) }),
      result: z.object({ logs: z.array(CheckLog) }),
    },

    /** Whether the account gh is signed in with has starred Seshboard (the sidebar's Star on GitHub button). */
    'github.starStatus': { params: z.object({}), result: z.object({ status: GithubStarStatus }) },
    /** Stars Seshboard for the account gh is signed in with. GH_MISSING, GH_AUTH or GH_FAILED when it can't. */
    'github.star': { params: z.object({}), result: z.object({}) },

    /** Where a session's checkout stands: ahead/behind its base and its upstream, uncommitted, pushed. */
    'worktree.status': { params: z.object({ cwd: AbsolutePath }), result: WorktreeStatus },
    /**
     * Finishes a worktree. `merge` merges its branch into the main checkout (which must be on the
     * base branch and clean), in a terminal tab. Pull requests go through `git.prCreate`.
     * `remove` stops the session here and removes the worktree (refused with uncommitted changes).
     */
    'worktree.finish': {
      params: z.object({ sessionId: SessionId, cwd: AbsolutePath, action: z.enum(['merge', 'remove']), deleteBranch: z.boolean().default(false) }),
      result: z.object({ terminalId: z.string().nullable() }),
    },

    // --- Worktree overview (a project's worktrees and their clean-up) ------------------------------
    /**
     * Every worktree of the repository at `root` (`git worktree list`), main checkout first, with what it takes to decide
     * whether it can go. `fetch` runs `git fetch` first so "merged" and "pushed" are current; pull requests come from `gh`
     * (cached for a few minutes; `fetch` asks again). NOT_A_REPO outside git.
     *
     * It answers fast however many worktrees there are: the slow facts (changes, ahead and behind, merged, unpushed, the
     * pull request) are read in the background, a second and a half's wait at most. Entries still waiting say `factsPending` and
     * hold placeholders (and the list says `pullRequestsPending` while `gh` hasn't answered); `worktrees.facts` and
     * `worktrees.pullRequests` bring the rest as they finish, and the `fetch` runs before the facts are read. With `facts: false` nothing is read in the background: for a caller that only
     * needs the names and branches (every entry is pending).
     */
    'worktrees.list': { params: z.object({ root: AbsolutePath, fetch: z.boolean().default(false), facts: z.boolean().default(true) }), result: WorktreeList },
    /**
     * Sizes on disk measured so far (cached), right away. Missing ones, and with `refresh` all of them, are measured in
     * the background and arrive through `worktrees.sizes`.
     */
    'worktrees.size': { params: z.object({ paths: z.array(AbsolutePath).max(500), refresh: z.boolean().default(false) }), result: z.object({ sizes: z.array(WorktreeSize) }) },
    /**
     * Removes worktrees of the repository at `root`, one after the other, each with `git worktree remove` (never a plain
     * delete) or, when its folder is gone, `git worktree prune`. Refuses (per item) the main checkout, a locked worktree,
     * uncommitted changes and a session working there or open in another Claude Code process; a session idle in
     * Seshboard is stopped first. Optionally deletes the branch, after saving a recovery ref.
     */
    'worktrees.remove': { params: z.object({ root: AbsolutePath, items: z.array(WorktreeRemoveItem).min(1).max(200) }), result: z.object({ results: z.array(WorktreeRemoveResult) }) },
    /** Unlocks a locked worktree of the repository at `root` (`git worktree unlock`), so it can be removed. */
    'worktrees.unlock': { params: z.object({ root: AbsolutePath, path: AbsolutePath }), result: z.object({}) },
    /**
     * Pushes the branch checked out in a worktree, without a session or terminal (the overview has none): `git push`, or
     * `git push -u <remote> <branch>` the first time. Nothing can ask for a password, so a remote that wants one fails.
     */
    'worktrees.push': { params: z.object({ path: AbsolutePath }), result: z.object({}) },
    /** Ignored files in a worktree that removing it would delete, leaving out dependencies and build output (node_modules, dist, …). */
    'worktrees.ignoredFiles': { params: z.object({ path: AbsolutePath }), result: z.object({ files: z.array(z.string()), total: z.number() }) },

    /**
     * A session whose worktree was removed: how it can be made again (from its branch, or from the recovery ref a clean-up
     * saved), and where the session goes on until then. Null when its folder is there or isn't a removed worktree; `again`
     * is null when nothing has its commits any more.
     */
    'worktrees.gone': {
      params: z.object({ sessionId: SessionId }),
      result: z.object({
        gone: z.object({ path: z.string(), name: z.string(), root: z.string(), again: z.object({ branch: z.string(), from: z.enum(['branch', 'recoveryRef']) }).nullable() }).nullable(),
      }),
    },
    /**
     * Makes a session's removed worktree again, at the same folder and on the same branch, moves the session back into it
     * and runs the project's "new worktree" actions there. NOT_FOUND when it can't be made again.
     */
    'worktrees.makeAgain': { params: z.object({ sessionId: SessionId }), result: z.object({ path: z.string(), branch: z.string() }) },

    // --- Clean up worktrees on a schedule (#545) ---------------------------------------------------
    /** The settings (off until you turn it on), the next run and whether one runs now. */
    'worktreeCleanup.get': { params: z.object({}), result: WorktreeCleanupState },
    /** Changes the settings; what is left out stays. Turned on or at another time, its runs count from now. */
    'worktreeCleanup.save': { params: WorktreeCleanupChange, result: WorktreeCleanupState },
    /** What would go now and what would stay, in every project, after a fetch. Changes nothing; takes as long as the fetches do. Sizes come through `worktrees.size`. */
    'worktreeCleanup.preview': { params: z.object({}), result: WorktreeCleanupPreview },
    /** Runs now, whether it is on or off, and answers when it is done. While one runs, its answer is this one's too. */
    'worktreeCleanup.runNow': { params: z.object({}), result: z.object({ run: WorktreeCleanupRun }) },
    /** Skip this run (`at`, the next run's time), or take it back. INVALID when that isn't the next run. */
    'worktreeCleanup.skipNext': { params: z.object({ at: z.number(), skip: z.boolean() }), result: WorktreeCleanupState },
    /** The last runs, newest first: what went, how much space that freed, and what stayed with why. */
    'worktreeCleanup.history': { params: z.object({}), result: z.object({ runs: z.array(WorktreeCleanupRun) }) },

    // --- Branch overview (a project's branches, here and on its remotes) ---------------------------
    /**
     * Every local branch of the repository at `root`, each with its copy on a remote, and the remote branches that have
     * no local copy, with what it takes to decide whether they can go. `fetch` runs `git fetch --prune` first, so
     * branches deleted on the remote show as gone. Pull requests come from `gh` (shared with `worktrees.list`). NOT_A_REPO outside git.
     */
    'branches.list': { params: z.object({ root: AbsolutePath, fetch: z.boolean().default(false) }), result: BranchList },
    /**
     * Deletes branches of the repository at `root`, one after the other: the local branch with `git branch -D` (after an
     * optional recovery ref), the remote one with `git push <remote> --delete`. Refuses (per item) the base branch, the
     * remote's default branch, a branch checked out in a worktree, and a remote branch with an open pull request.
     */
    'branches.delete': { params: z.object({ root: AbsolutePath, items: z.array(BranchDeleteItem).min(1).max(500) }), result: z.object({ results: z.array(BranchDeleteResult) }) },

    // --- Terminals ---------------------------------------------------------------------------
    /**
     * Starts a terminal. `claude` runs `claude --resume <session>` (or `--fork-session` with `fork`);
     * it refuses with SESSION_RUNNING_HERE / SESSION_BUSY_ELSEWHERE when the session is open in a process already.
     * Without a session it is the window's own terminal (outside session views); without `cwd` it starts in the home folder.
     * It gets the Claude profile of its session, or of its folder's project; `profileId` picks one instead (Settings › Claude
     * profiles opens `claude` with a new profile's folder to sign in), and is refused with NOT_FOUND when that profile is gone.
     *
     * A session on another computer (`remote:<computer>:<session>`) gets a `shell` there, in the folder that computer
     * picks. Every request below takes that terminal's id (`computers.terminals`) as one of here. Needs Full access there (#551).
     */
    'terminal.open': {
      params: z.object({
        sessionId: SessionId.nullable(),
        cwd: AbsolutePath.optional(),
        kind: TerminalKind,
        ...TERMINAL_SIZE,
        fork: z.boolean().default(false),
        profileId: ProfileId.optional(),
      }),
      result: TerminalInfo,
    },
    /**
     * Runs a command (from a code block in the conversation) in a terminal tab of its own, which ends with it. With
     * `sendOutput`, its exit code and the end of its output then go to the session as a message, queued while Claude works.
     */
    'terminal.run': {
      params: z.object({ sessionId: SessionId, cwd: AbsolutePath, command: z.string().trim().min(1).max(10_000), sendOutput: z.boolean().default(false) }),
      result: TerminalInfo,
    },
    'terminal.list': { params: z.object({}), result: z.object({ terminals: z.array(TerminalInfo) }) },
    /** The font the user's own terminal uses (Ghostty, VS Code), so prompts with Nerd Font glyphs render. */
    'terminal.font': { params: z.object({}), result: z.object({ fontFamily: z.string().nullable(), fontFamilies: z.array(z.string()), source: z.string().nullable() }) },
    /** Streams this terminal's output to the caller; returns recent output to replay first. */
    'terminal.attach': { params: z.object({ id: z.string() }), result: z.object({ info: TerminalInfo, replay: z.string() }) },
    'terminal.detach': { params: z.object({ id: z.string() }), result: z.object({}) },
    /**
     * Types into a terminal. `whenReady` is for a shell that was just opened: it waits until the shell has started (its
     * startup output has gone quiet, a few seconds at most), since a shell config that is still loading can drop typed input.
     */
    'terminal.write': { params: z.object({ id: z.string(), data: z.string().max(1_000_000), whenReady: z.boolean().optional() }), result: z.object({}) },
    'terminal.resize': {
      params: z.object({ id: z.string(), ...TERMINAL_SIZE }),
      result: z.object({}),
    },
    /** Kills the process (if still running) and forgets the terminal. */
    'terminal.close': { params: z.object({ id: z.string() }), result: z.object({}) },
    /** Stops the running process like Ctrl+C (then terminates, then kills it); the tab stays open with the exit code. */
    'terminal.stop': { params: z.object({ id: z.string() }), result: z.object({}) },
    /**
     * Runs an exited terminal's process again in the same tab. A project action is looked up again,
     * so an edited command is used and one that is no longer approved is refused with UNTRUSTED.
     */
    'terminal.restart': { params: z.object({ id: z.string() }), result: TerminalInfo },

    // --- Queue (the Later list, as it was first called) -------------------------------------------
    /**
     * The queue in order, first to start first; only one folder's with `cwd`. `started` maps queued items that
     * were started to their sessions, for the items still waiting on them; `auto` is what the engine knows about
     * items that start by themselves.
     */
    'later.list': { params: z.object({ cwd: AbsolutePath.optional() }), result: z.object({ items: z.array(LaterItem), started: z.array(QueueStarted), auto: QueueAuto }) },
    /**
     * Queues a prompt, at the end unless `index` says where. `id`, `createdAt`, `index` and `waitFor` put a removed
     * item back as it was (Undo).
     */
    'later.add': {
      params: z.object({
        draft: LaterDraft,
        id: z.string().min(1).max(100).optional(),
        createdAt: z.number().optional(),
        index: z.number().int().min(0).optional(),
        waitFor: QueueWaitFor.optional(),
      }),
      result: z.object({ item: LaterItem }),
    },
    /**
     * Takes an item off the queue. `startedAs`: it was started another way (edited in New session first), as this
     * session; items waiting on it follow that session.
     */
    'later.remove': { params: z.object({ id: z.string().min(1).max(100), startedAs: z.string().min(1).max(100).optional() }), result: z.object({}) },
    /** Moves an item to `toIndex` in the queue (clamped to its length). */
    'later.reorder': { params: z.object({ id: z.string().min(1).max(100), toIndex: z.number().int().min(0) }), result: z.object({}) },
    /**
     * Changes what an item waits for, whether it starts by itself, or its prompt and choices (edited in New session,
     * kept as you type). It keeps its place. Waiting for nothing turns `autoStart` off. NOT_FOUND when it is gone.
     */
    'later.update': {
      params: z.object({ id: z.string().min(1).max(100), waitFor: QueueWaitFor.optional(), autoStart: z.boolean().optional(), draft: LaterDraft.optional() }),
      result: z.object({ item: LaterItem }),
    },
    /**
     * Starts a queued item: the session is created from its draft exactly as New session creates one, then the
     * item leaves the queue. The focus limit's gate is the caller's (the UI asks before calling this).
     */
    'later.start': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ sessionId: z.string() }) },

    // --- Scheduled sessions (#173) -----------------------------------------------------------------
    /**
     * Every schedule, oldest first, with the sessions they started (for the repeat icon on their rows). The engine runs
     * them; the windows only show them.
     */
    'schedules.list': { params: z.object({}), result: z.object({ schedules: z.array(Schedule), sessions: z.array(ScheduleSession), switch: AutomationSwitch, computers: ScheduleComputersSchema }) },
    /**
     * Turns all schedules on or off (each schedule's own pause stays). Off: no schedule starts. `offUntil` turns it on
     * by itself then. Turned on, `run` lists the schedules that run once now for what came due meanwhile (the dialog's
     * ticks); left out (nobody answered), each follows its own Missed setting, as after Seshboard was closed. Kept on
     * this computer, never synced.
     */
    'schedules.setSwitch': {
      params: z.object({ on: z.boolean(), offUntil: OffUntil, run: z.array(z.string().min(1).max(100)).max(500).optional() }),
      result: z.object({ switch: AutomationSwitch }),
    },
    /** What came due while schedules were off, for the dialog: each schedule once, with how often it was due. */
    'schedules.dueWhileOff': {
      params: z.object({}),
      result: z.object({
        offSince: z.number().nullable(),
        due: z.array(z.object({ scheduleId: z.string(), name: z.string(), cwd: z.string(), firstDueAt: z.number(), count: z.number().int().min(1), runByDefault: z.boolean() })),
      }),
    },
    /**
     * Creates a schedule (no `id`) or changes one: its name, draft, rule, missed rule and paused. It keeps its last run.
     * Saving starts counting its runs from now, so a time already past today doesn't run at once.
     */
    'schedules.save': { params: z.object({ schedule: ScheduleSave }), result: z.object({ schedule: Schedule }) },
    /**
     * Moves schedules to a computer, or to every one (Runs on). `moving`: the move isn't in the sync yet, and until it is
     * they run where they did. Also the answer to "Where should they run?", for all of them at once.
     */
    'schedules.setRunsOn': { params: z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(500), runsOn: ScheduleRunsOnSchema }), result: z.object({ moving: z.boolean() }) },
    'schedules.delete': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({}) },
    /** Puts a deleted schedule back as it was (Undo). */
    'schedules.restore': { params: z.object({ schedule: Schedule }), result: z.object({ schedule: Schedule }) },
    /** Pauses or resumes. A resumed schedule counts its runs from now: what was due while it was paused doesn't run. */
    'schedules.setPaused': { params: z.object({ id: z.string().min(1).max(100), paused: z.boolean() }), result: z.object({ schedule: Schedule }) },
    /**
     * Runs it now, with the same rules as a run at its time (skipped while the last run is busy, queued at a limit). It
     * doesn't move the next run. The result is the run's.
     */
    /**
     * Skip this run: the run at `at` (an ISO time one of its runs falls on) doesn't start. Its time passes as a
     * skipped run, "Skipped by you". `unskipRun` takes it back.
     */
    'schedules.skipRun': { params: z.object({ id: z.string().min(1).max(100), at: z.iso.datetime() }), result: z.object({ schedule: Schedule }) },
    'schedules.unskipRun': { params: z.object({ id: z.string().min(1).max(100), at: z.iso.datetime() }), result: z.object({ schedule: Schedule }) },
    'schedules.runNow': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ run: ScheduleRunEvent }) },

    // --- Event triggers (#180) -------------------------------------------------------------------
    /** Every trigger, oldest first, with its events and the sessions triggers started (the bolt on their rows). */
    'triggers.list': { params: z.object({}), result: TriggersState },
    /**
     * Creates a trigger (no `id`) or changes one. Never with bypass permissions. A new one, or one whose source changed,
     * looks at once and marks what is there as seen; only what comes after starts a session.
     */
    'triggers.save': {
      params: z.object({
        trigger: TriggerSave,
        /** Who saves, for the trigger's history: an agent's tools pass `agent`; left out, you. */
        by: z.enum(['you', 'agent']).optional(),
        /**
         * The `updatedAt` the saver last saw (Undo): when the stored trigger's differs, the save is refused with CONFLICT
         * and nothing changes, so a save the engine handled in between isn't overwritten. Left out, no check.
         */
        expectedUpdatedAt: z.number().int().nonnegative().optional(),
      }),
      result: z.object({ trigger: Trigger }),
    },
    /** What a trigger's sessions and runs of the last `days` cost and what came of them (merged, Done, open, failed). */
    'triggers.outcome': {
      params: z.object({ id: z.string().min(1).max(100), days: z.number().int().min(1).max(365).default(TRIGGER_OUTCOME_DAYS) }),
      result: z.object({ outcome: TriggerOutcome }),
    },
    /** A trigger's earlier versions, newest first (the last `TRIGGER_VERSIONS_KEPT`). */
    'triggers.history': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ versions: z.array(TriggerVersion) }) },
    /**
     * Removes every earlier version of a trigger; the trigger itself stays as it is. Backups made before keep theirs.
     * The windows hear `triggers.changed`. No agent tool calls it.
     */
    'triggers.clearHistory': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({}) },
    /**
     * Puts an earlier version back: saves its fields as a new version (`restore`), so it can be undone the same way.
     * The trigger's own switch (`paused`) and its copy link stay as they are now; a restore never resumes a trigger.
     */
    'triggers.restoreVersion': { params: z.object({ id: z.string().min(1).max(100), versionId: z.string().min(1).max(100) }), result: z.object({ trigger: Trigger }) },
    /**
     * Deletes a trigger and its events; what it was is returned for Undo. The sessions it started keep their bolt.
     * `queuedPrompts`: the prompt each of its queued events went on the queue with, by event id, for `triggers.restore`.
     */
    'triggers.delete': {
      params: z.object({ id: z.string().min(1).max(100) }),
      result: z.object({ trigger: Trigger.nullable(), events: z.array(TriggerEvent), queuedPrompts: z.record(z.string(), z.string()).optional() }),
    },
    /**
     * Puts a deleted trigger back (Undo), with its events. It looks again before it starts anything. `queuedPrompts`, as
     * `triggers.delete` gave them, keep a queued event's prompt as it was queued, so an edit of its item stays yours.
     */
    'triggers.restore': {
      params: z.object({ trigger: Trigger, events: z.array(TriggerEvent).max(1000), queuedPrompts: z.record(z.string(), z.string().max(200_000)).optional() }),
      result: z.object({ trigger: Trigger }),
    },
    /**
     * Changes only a trigger's priority (High, Normal, Low): no check, and nothing else about it is reset, unlike a
     * save. The windows hear `triggers.changed`.
     */
    'triggers.setPriority': { params: z.object({ id: z.string().min(1).max(100), priority: Trigger.shape.priority.unwrap() }), result: z.object({ trigger: Trigger }) },
    /**
     * Pauses or resumes. Resumed, it looks again first. What came in while it was paused: `start` keeps its seen
     * list, so the next check finds it (oldest first); `skip` marks it as seen. A trigger whose `afterPause` is `start`
     * or `skip` follows that, whatever `onResume` says. On `default` it follows `onResume`; left out, Triggers settings'
     * `whenOnAgain`, where `ask` starts (an agent, the phone or the tray can't answer a dialog, and nothing is skipped
     * unless someone asked). Resuming one that isn't paused changes nothing. `undo`: an Undo of the pause, meant as if
     * it was never paused: `onResume` then holds whatever the trigger's `afterPause` says.
     */
    'triggers.setPaused': { params: z.object({ id: z.string().min(1).max(100), paused: z.boolean(), onResume: z.enum(['start', 'skip']).optional(), undo: z.boolean().optional() }), result: z.object({ trigger: Trigger }) },
    /**
     * Turns all triggers, or one project's, on or off. Off: no checks and no starts; what runs keeps going, waiting
     * events stay. `offUntil` turns it on by itself then (null or left out: until you turn it on). Turned on,
     * `onResume` says what happens with what came in meanwhile, as for `triggers.setPaused`: for the triggers on
     * `afterPause: 'default'`; the others follow their own. Left out (and when a time off ends by itself), Triggers
     * settings' `whenOnAgain`, where `ask` starts. `undo`: an Undo of the off, meant as if it never went off:
     * `onResume` then holds for every trigger, whatever its `afterPause`. A trigger that another switch held off too
     * goes on with the last of them, and a Skip covers the time of both. Each trigger's own `paused` is never changed.
     * Kept on this computer, never synced.
     */
    'triggers.setSwitch': {
      params: z.object({ scope: TriggerSwitchScope, on: z.boolean(), offUntil: OffUntil, onResume: z.enum(['start', 'skip']).optional(), undo: z.boolean().optional() }),
      result: z.object({ switch: AutomationSwitch }),
    },
    /**
     * Looks without starting, for the turn-on dialog: what the triggers behind a switch (or one paused trigger) would
     * find now. One check per trigger through gh; nothing is recorded or marked as seen. Only triggers on
     * `afterPause: 'default'` are counted, since the dialog decides only for them; `ownChoice` says how many follow
     * their own.
     */
    'triggers.look': {
      params: z.object({ scope: z.union([TriggerSwitchScope, z.object({ kind: z.literal('trigger'), id: z.string().min(1).max(100) })]) }),
      result: TriggerLookResult,
    },
    /** Changes Triggers settings; the switch has its own call. */
    'triggers.saveSettings': { params: z.object({ settings: TriggerSettingsChange }), result: z.object({ settings: TriggerSettings }) },
    /** Checks a trigger now, whether due or not: the trigger after it, and how many new events the check found. */
    'triggers.checkNow': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ trigger: Trigger, found: z.number().int().min(0) }) },
    /** Start now (a waiting event) or Start anyway (a skipped one), past `maxAtOnce`; the focus and usage limits still hold it. */
    'triggers.startEvent': { params: z.object({ eventId: z.string().min(1).max(100) }), result: z.object({ event: TriggerEvent.nullable() }) },
    /** The editor's facts about a project's repository: gh's account, the default branch, the workflows, the collaborators. */
    'triggers.repoInfo': { params: z.object({ root: AbsolutePath }), result: TriggerRepoInfo },
    /**
     * Whether gh is signed in (and as whom) and what is left of its rate limit, for the Triggers view's health line.
     * The engine keeps an answer for a few minutes; `fresh` asks again, but never more than once every 15 seconds.
     */
    'triggers.ghHealth': { params: z.object({ fresh: z.boolean().optional() }), result: TriggerGhHealth },
    /** The profiles Fit with AI can run on (a provider that answers one question without a session), for its picker. */
    'triggers.fitProfiles': { params: z.object({}), result: z.object({ profiles: z.array(TriggerFitProfile) }) },
    /**
     * Fit with AI: a short helper (no session, nothing kept, tokens recorded) rewrites a trigger for another project:
     * its prompt, branch, workflows, labels and pipeline. It reads the target's README, AGENTS.md or CLAUDE.md,
     * workflows, labels and pipelines. Profile and model left out: Triggers settings' `fitWithAi`. Nothing is saved;
     * `notes` says what it couldn't fit ("no workflow called CI").
     */
    'triggers.fit': {
      params: z.object({ trigger: TriggerSave, targetRoot: AbsolutePath, profileId: z.string().min(1).max(100).nullable().optional(), model: z.string().max(200).nullable().optional() }),
      result: z.object({ proposal: TriggerFitProposal, notes: z.array(z.string().max(300)).max(20), inputTokens: z.number().int().min(0), outputTokens: z.number().int().min(0) }),
    },

    // --- Pipelines (#179) ------------------------------------------------------------------------
    /** The built-ins, then your pipelines; with `root`, only the ones that project can run. */
    'pipelines.list': { params: z.object({ root: AbsolutePath.nullable().default(null) }), result: z.object({ pipelines: z.array(Pipeline) }) },
    /** Shows or hides the built-in pipelines in every list. Hidden ones still resolve by id for runs that use them. */
    'pipelines.showBuiltIns': { params: z.object({ show: z.boolean() }), result: z.object({ show: z.boolean() }) },
    /** Creates a pipeline (no `id`) or changes one of yours. Refused while `pipelineIssues` finds anything, or for a built-in. */
    'pipelines.save': { params: z.object({ pipeline: PipelineSave }), result: z.object({ pipeline: Pipeline }) },
    /** Deletes one of your pipelines; what it was is returned for Undo. Runs that started from it go on. */
    'pipelines.delete': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ pipeline: Pipeline.nullable() }) },
    /** Puts a deleted pipeline back (Undo). */
    'pipelines.restore': { params: z.object({ pipeline: Pipeline }), result: z.object({ pipeline: Pipeline }) },
    /**
     * Runs a pipeline: from a session (it becomes the parent), or from New session with a task and a project (a run
     * row is the parent). The run's folder is made first; the first step starts, or waits for a slot or for you.
     */
    'pipelines.run': {
      params: z.object({
        pipelineId: z.string().min(1).max(100),
        parentSessionId: z.string().min(1).max(200).nullable().default(null),
        task: z.string().max(MAX_PROMPT_LENGTH).nullable().default(null),
        /** The images pasted with the task: every step that starts a session gets them. */
        attachments: z.array(ImageAttachment).max(20).default([]),
        project: AbsolutePath.nullable().default(null),
        profileId: z.string().min(1).max(100).nullable().default(null),
        /**
         * The provider the user put the run on (New session on a Copilot profile, Run pipeline in a Copilot session): the
         * steps that name no tool of their own run there. Null: they stay as the pipeline has them (Claude Code), whatever
         * the parent session or profile is.
         */
        runOn: OptionalProviderSchema.nullable().default(null),
        /** New session's model, effort and mode: the steps that don't set their own take them. Null: none. */
        choices: z.object({ model: z.string().max(200).nullable(), effort: Effort.nullable(), permissionMode: PermissionMode.nullable() }).nullable().default(null),
      }),
      result: z.object({ state: PipelineRunState }),
    },
    /** Every run with its steps, oldest first. */
    'runs.list': { params: z.object({}), result: z.object({ runs: z.array(PipelineRunState) }) },
    'runs.get': { params: z.object({ runId: z.string().min(1).max(100) }), result: z.object({ state: PipelineRunState.nullable() }) },
    /**
     * Continue: starts the step that waits for you (Wait for me, or Push, with an edited commit message), goes on to the
     * next step after a stop, or goes on with a paused run.
     */
    'runs.continue': { params: z.object({ runId: z.string().min(1).max(100), message: z.string().max(5_000).nullable().default(null) }), result: z.object({ state: PipelineRunState }) },
    /** Run this step again: a new round of the current step, in a new sub-session. */
    'runs.retryStep': { params: z.object({ runId: z.string().min(1).max(100) }), result: z.object({ state: PipelineRunState }) },
    /** Another round: a verdict still asking for changes after its rounds sends them back once more, then checks again. */
    'runs.anotherRound': { params: z.object({ runId: z.string().min(1).max(100) }), result: z.object({ state: PipelineRunState }) },
    /** Skip this step: the next one starts, or waits. */
    'runs.skipStep': { params: z.object({ runId: z.string().min(1).max(100) }), result: z.object({ state: PipelineRunState }) },
    /** Stop the run: the step that works stops, and nothing starts after it. */
    'runs.stop': { params: z.object({ runId: z.string().min(1).max(100) }), result: z.object({ state: PipelineRunState }) },
    /**
     * Archives or unarchives a run's tree in one go: the parent session (or the run row) and every sub-session under
     * it. Refuses while a run in it goes on (stop it first). The runs of the tree, after.
     */
    'runs.archive': { params: z.object({ runId: z.string().min(1).max(100), archived: z.boolean() }), result: z.object({ runs: z.array(PipelineRunState) }) },
    /**
     * Deletes a run's tree from Seshboard: its runs (stopped first), the parent session, and the sub-sessions unless
     * `keepSubSessions` (they then show on their own). Transcripts stay on disk.
     */
    'runs.delete': { params: z.object({ runId: z.string().min(1).max(100), keepSubSessions: z.boolean().default(false) }), result: z.object({}) },
    /** Push's card: the commit message Haiku writes from the diff (once per run, unless `fresh`), the files and the branches. */
    'runs.pushPreview': { params: z.object({ runId: z.string().min(1).max(100), fresh: z.boolean().default(false) }), result: z.object({ preview: PushPreview }) },
    /**
     * You wrote in a run row (a run started from New session): it gets a session of its own in the run's folder, with a
     * brief of the run before your text, and its sub-sessions go under that session.
     */
    /** The orchestrators (docs/orchestrator.md) and the sessions each started. */
    'orchestrator.list': { params: z.object({}), result: z.object({ orchestrators: z.array(OrchestratorInfoSchema), started: z.array(StartedChildSchema).optional(), links: z.array(AgentLinkSchema).optional() }) },
    /**
     * The sessions Link with a session… offers on the connected computers that take links: this project's there, newest
     * first, keyed `remote:<computer>:<id>`. This computer's own the window has already.
     */
    'agentLinks.candidates': { params: z.object({ sessionId: z.string().min(1) }), result: z.object({ sessions: z.array(z.object({ id: z.string(), title: z.string(), updatedAt: z.number(), computer: z.string() })) }) },
    /**
     * Links two sessions of a project so their agents may message each other (Link with a session…, #419), here or with
     * one on a paired computer (`remote:<computer>:<id>`). No card: you asked.
     */
    'agentLinks.create': { params: z.object({ sessionId: z.string().min(1), peerSessionId: z.string().min(1) }), result: z.object({ link: AgentLinkSchema }) },
    /** Pauses or resumes an agent link: while paused, neither side may message the other. */
    'agentLinks.update': { params: z.object({ id: z.number().int(), paused: z.boolean() }), result: z.object({}) },
    'agentLinks.remove': { params: z.object({ id: z.number().int() }), result: z.object({}) },
    /** Companions (#424): agents you name, with one long-lived session each, that work across your projects. */
    'companions.list': { params: z.object({}), result: z.object({ companions: z.array(NamedCompanionSchema) }) },
    /** New companion: stored, then its session starts with a hello (null when it could not start; Start tries again). */
    'companions.create': { params: z.object({ draft: CompanionDraftSchema }), result: z.object({ id: z.string(), sessionId: z.string().nullable() }) },
    'companions.update': { params: z.object({ id: z.string().min(1).max(100), draft: CompanionDraftSchema }), result: z.object({}) },
    /**
     * You address a companion (`@Nova …` in a session's message box): your words go to its session, with that session
     * linked (`fromSessionId`). Its session's id (one starts when it has none).
     */
    'companions.message': { params: z.object({ id: z.string().min(1).max(100), text: Prompt, fromSessionId: SessionId.nullable(), attachments: z.array(ImageAttachment).max(20).default([]) }), result: z.object({ sessionId: z.string(), askId: z.string().nullable() }) },
    /**
     * You address a companion on another paired computer (`@Innie@involv-elio …` in a session's box): your words go to its
     * chat there, with the session's brief, through the agents' channel (#419), and its reply comes back as the ask's
     * answer. Refused with the setting to turn on, on which computer, when either computer's settings don't allow it.
     */
    'companions.messageThere': { params: z.object({ computerId: z.string().min(1).max(200), companionId: z.string().min(1).max(100), name: z.string().min(1).max(100), text: Prompt, fromSessionId: SessionId }), result: z.object({ askId: z.string() }) },
    /** The questions you sent companions from a session (`@Nova …`) and their answers, oldest first. */
    'companions.asks': { params: z.object({ sessionId: SessionId }), result: z.object({ asks: z.array(CompanionAskSchema) }) },
    /**
     * To the session (#424 board 10): a reply from a companion's chat goes straight to one of the sessions it started, as
     * your prompt there (queued while it works), and the chat keeps a row of it. The companion gets no prompt.
     */
    // `quote`: the session update it replies to; none from a job's thread (board 16).
    // `attachments`: pictures that go with your words to the session (a job's thread, board 16).
    'companions.relay': { params: z.object({ id: z.string().min(1).max(100), sessionId: SessionId, text: Prompt, mode: SendMode.default('queue'), quote: z.object({ key: z.string().min(1).max(200), excerpt: z.string().max(2000) }).optional(), attachments: z.array(ImageAttachment).max(20).default([]) }), result: z.object({ relay: CompanionRelaySchema }) },
    /** The replies sent from a companion's chat straight to its sessions, oldest first. */
    'companions.relays': { params: z.object({ sessionId: SessionId }), result: z.object({ relays: z.array(CompanionRelaySchema) }) },
    /** What you have seen of a companion's jobs (#424, board 14): by job, the time of the newest item you saw in it. */
    'companions.seen': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ seen: CompanionSeenSchema }) },
    /** Marks jobs seen up to a time each (never back in time); every window and phone hears `companions.seen`. */
    'companions.markSeen': { params: z.object({ id: z.string().min(1).max(100), seen: CompanionSeenSchema }), result: z.object({}) },
    /** Pauses or resumes a companion: paused, it starts no sessions. */
    /** The companions pinned to the nav rail, in order (at most `RAIL_PIN_LIMIT`); the others are unpinned. */
    'companions.setRailPins': { params: z.object({ ids: z.array(z.string().min(1).max(100)).max(RAIL_PIN_LIMIT) }), result: z.object({}) },
    'companions.setPaused': { params: z.object({ id: z.string().min(1).max(100), paused: z.boolean() }), result: z.object({}) },
    /** Sets one of a companion's rules; `choice` null removes it (Ask, as without a rule). */
    'companions.setRule': { params: z.object({ id: z.string().min(1).max(100), projectRoot: AbsolutePath.nullable(), tool: z.enum(RULE_TOOLS), choice: z.enum(['ask', 'allow', 'block']).nullable() }), result: z.object({}) },
    /** Its Activity's numbers: the tokens of its own sessions and of those it started, today and over the last 7 days. */
    'companions.activity': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ own: z.object({ today: z.number(), week: z.number() }), started: z.object({ today: z.number(), week: z.number() }) }) },
    /**
     * Sets its reach and its folders at once (Settings › Companions › Reach), leaving the rest as it is. Folders are
     * normalised; a disk's root or the home folder is refused.
     */
    'companions.setReach': { params: z.object({ id: z.string().min(1).max(100), reach: z.enum(COMPANION_REACHES), folders: z.array(AbsolutePath).max(MAX_COMPANION_FOLDERS) }), result: z.object({}) },
    /** Sets how it works for you: On demand, Check in or Proactive, its brief, the events it wakes on and its limits. */
    'companions.setWork': { params: z.object({ id: z.string().min(1).max(100), work: CompanionWorkSchema }), result: z.object({}) },
    /** What can become its sources: installed skills, MCP servers and connectors (`refresh` asks Claude Code again), built-ins. */
    'companions.sourceOptions': { params: z.object({ id: z.string().min(1).max(100), refresh: z.boolean().default(false) }), result: z.object({ options: z.array(SourceOptionSchema) }) },
    /** Adds a source (a skill brings what it builds on), tested right away. */
    'companions.addSource': { params: z.object({ id: z.string().min(1).max(100), kind: z.enum(SOURCE_KINDS), ref: z.string().min(1).max(300), level: z.enum(SOURCE_LEVELS), notes: z.string().max(MAX_SOURCE_NOTES).default(''), tools: z.record(z.string().max(200), z.boolean()).optional(), repos: SourceReposSchema.optional(), anyway: z.boolean().optional() }), result: z.object({ sourceId: z.string() }) },
    /** Turns a source on or off, or changes its level, notes or tool overrides. */
    'companions.updateSource': { params: z.object({ id: z.string().min(1).max(100), sourceId: z.string().min(1).max(100), on: z.boolean().optional(), level: z.enum(SOURCE_LEVELS).optional(), notes: z.string().max(MAX_SOURCE_NOTES).optional(), tools: z.record(z.string().max(200), z.boolean()).optional(), repos: SourceReposSchema.optional() }), result: z.object({}) },
    'companions.removeSource': { params: z.object({ id: z.string().min(1).max(100), sourceId: z.string().min(1).max(100) }), result: z.object({}) },
    /** Tests a source again (Test again). */
    'companions.testSource': { params: z.object({ id: z.string().min(1).max(100), sourceId: z.string().min(1).max(100) }), result: z.object({ status: SourceStatusSchema }) },
    /** Set up: writes a skill's key where it expects it, then tests it. The key is never kept in Seshboard. */
    'companions.setSourceKey': { params: z.object({ id: z.string().min(1).max(100), sourceId: z.string().min(1).max(100), key: z.string().min(1).max(4000) }), result: z.object({ status: SourceStatusSchema }) },
    /** Save: makes a duty live (a new one with `tries` from before Save, or the changes to one). Only this does. */
    'companions.saveDuty': { params: z.object({ id: z.string().min(1).max(100), duty: DutyInputSchema, tries: z.array(DutyRunSchema).max(20).default([]) }), result: z.object({ dutyId: z.string() }) },
    'companions.setDutyOn': { params: z.object({ id: z.string().min(1).max(100), dutyId: z.string().min(1).max(100), on: z.boolean() }), result: z.object({}) },
    'companions.deleteDuty': { params: z.object({ id: z.string().min(1).max(100), dutyId: z.string().min(1).max(100) }), result: z.object({}) },
    /** Runs a duty once now: `try` a draft (or a saved one) and see what you'd get; `run` a saved one for real. */
    'companions.runDuty': { params: z.object({ id: z.string().min(1).max(100), duty: DutyInputSchema, kind: z.enum(['run', 'try']) }), result: z.object({ run: DutyRunSchema }) },
    /** One sentence, the rest proposed (name, when, sources, outcome, with why): a short turn of the companion's. Saves nothing. */
    'companions.proposeDuty': { params: z.object({ id: z.string().min(1).max(100), sentence: z.string().min(1).max(MAX_DUTY_SENTENCE) }), result: z.object({ proposal: DutyProposalSchema, duplicate: z.object({ id: z.string(), name: z.string() }).nullable() }) },
    /** A button on one of its cards (Later, Just this once, Change it, Undo, Stop doing this, Discard…). `label`: its words, to tell two that send a message apart. */
    'companions.cardAction': { params: z.object({ id: z.string().min(1).max(100), cardId: z.string().min(1).max(100), action: z.enum(CARD_ACTIONS), item: z.number().int().min(0).max(50).optional(), label: z.string().max(80).optional() }), result: z.object({}) },
    /** Its cards in its chat (the brief, events, what it did on its own, drafts, notices), newest first. */
    'companions.cards': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ cards: z.array(CompanionCardSchema) }) },
    /** What one of its cards shows under its line: a session's answer or a visual it drew, in order; empty for none. */
    'companions.cardParts': { params: z.object({ id: z.string().min(1).max(100), cardId: z.string().min(1).max(100) }), result: z.object({ parts: z.array(z.union([z.object({ kind: z.literal('text'), text: z.string() }), z.object({ kind: z.literal('visual'), code: z.string(), title: z.string() })])) }) },
    /** Runs its brief now (Run it now): null when it ran, else why it couldn't (paused, Do not disturb, a usage limit). */
    'companions.lookNow': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ held: z.string().nullable() }) },
    /** Answers a suggestion: Start sends it to the companion, Not now and Never put it away. */
    /**
     * Answers one of its questions (ask_user): a choice, or `text` in your own words, sends it the answer and the card goes (a choice with `text`: your note on it).
     * Not now moves it under Later, Later until a time (`until`), and Open takes it back from there. Dismiss settles it
     * without an answer, and Edit changes the answer you gave: the companion hears of both.
     */
    'companions.question': { params: z.object({ id: z.string().min(1).max(100), questionId: z.string().min(1).max(100), action: z.enum(QUESTION_ACTIONS), choice: z.string().max(MAX_CHOICE).optional(), text: z.string().trim().min(1).max(MAX_OWN_ANSWER).optional(), until: z.number().nullable().optional() }), result: z.object({}) },
    /** Puts another item of Waiting on you off (`laterKey`): until a time, or until you open it (null). Left out, it waits again. */
    'companions.later': { params: z.object({ id: z.string().min(1).max(100), item: z.string().min(1).max(600), until: z.number().nullable().optional() }), result: z.object({}) },
    /** Follows a thread of its chat, or stops following it: only a followed one's replies are new and notify you. */
    'companions.follow': { params: z.object({ id: z.string().min(1).max(100), root: z.string().min(1).max(200), follow: z.boolean() }), result: z.object({}) },
    /** Whether a companion's last turn is news: false when it went to a thread of its chat you don't follow. True for any other session. */
    'companions.turnFollowed': { params: z.object({ sessionId: z.string().min(1).max(200) }), result: z.object({ followed: z.boolean() }) },
    'companions.suggestion': { params: z.object({ id: z.string().min(1).max(100), suggestionId: z.string().min(1).max(100), action: z.enum(['start', 'not-now', 'never']) }), result: z.object({}) },
    /** Deletes a companion. Its folder, notes and the sessions it started stay. */
    'companions.remove': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({}) },
    /** Its session, started again when it has none (deleted): its id. */
    'companions.start': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ sessionId: z.string() }) },
    'runs.write': { params: z.object({ runId: z.string().min(1).max(100), text: z.string().min(1).max(MAX_PROMPT_LENGTH) }), result: z.object({ sessionId: z.string() }) },

    // --- Device sync (docs/device-sync.md) ------------------------------------------------------------------------
    /** Where sync stands on this device: on or off, the location, the last sync, what needs the person. */
    'sync.status': { params: z.object({}), result: SyncStatus },
    /** Checks a Git repository with this device's own Git sign-in: reachable, empty or holding a sync, public or private. */
    'sync.checkGit': { params: z.object({ url: z.string().trim().min(1).max(2048) }), result: SyncGitCheck },
    /** The first sync on this device, before it is set up: what is different, new, only here and the same. */
    'sync.preview': { params: z.object({ backend: SyncBackendInput, unlock: SyncUnlock.nullable().default(null), /** Matches picked in the dialog and not saved yet (`sync.setWhat` saves them). */ profiles: z.record(z.string(), z.string().max(100).nullable()).optional(), /** Seshboard's lines picked there: one that isn't Shared has no part in the first sync. */ modes: z.record(z.string().max(100), SyncLineMode).optional() }), result: SyncPreview },
    /** The profiles of every device and what they stand for; with a `backend`, of a sync this device is about to join. */
    'sync.profiles': { params: z.object({ join: z.object({ backend: SyncBackendInput, unlock: SyncUnlock.nullable().default(null) }).optional() }), result: SyncProfilesInfo },
    /** What matching a profile to another shared profile does here, item by item. Nothing is changed. */
    'sync.previewMatch': { params: z.object({ profileId: z.string().min(1).max(100), to: SyncMatchTarget }), result: SyncMatchPreview },
    /**
     * Matches a profile here to another shared profile (or none). The folder's files are backed up first; `mode` settles
     * what both sides have. The shared profile it leaves keeps everything in the sync.
     */
    'sync.setMatch': { params: z.object({ profileId: z.string().min(1).max(100), to: SyncMatchTarget, mode: z.enum(['merge', 'replace']).default('merge') }), result: SyncProfilesInfo },
    /** Keep it on the warning that two devices are signed in to different accounts. */
    'sync.keepAccounts': { params: z.object({ key: z.string().min(1).max(300) }), result: SyncProfilesInfo },
    /**
     * Turns sync on: a new sync in an empty repository (`encryption` sets a passphrase), or joining one
     * another device made (`unlock` opens an encrypted one). `mode` settles what both sides have. A public repository
     * is refused unless the sync is encrypted. `recoveryKey` is set once, for a new encrypted sync: show it then.
     */
    'sync.setUp': {
      params: z.object({
        backend: SyncBackendInput,
        deviceName: z.string().trim().max(60).optional(),
        mode: z.enum(['merge', 'replace']).default('merge'),
        encryption: z.object({ passphrase: z.string().min(SYNC_PASSPHRASE_MIN).max(1024) }).nullable().default(null),
        unlock: SyncUnlock.nullable().default(null),
      }),
      result: z.object({ status: SyncStatus, recoveryKey: z.string().nullable() }),
    },
    /** Syncs now (Sync now, and before a session starts); answers when it is done. */
    'sync.now': { params: z.object({}), result: z.object({}) },
    /** Syncs an item held back for what looks like a secret, as it is now. A later change to it holds it back again. */
    'sync.includeHeld': { params: z.object({ itemId: z.string().min(1).max(2000) }), result: SyncStatus },
    /** Turns sync off on this device; the sync location and the other devices stay as they are. */
    'sync.turnOff': { params: z.object({}), result: SyncStatus },
    /** Opens an encrypted sync this device has no key for any more (after a keychain reset). */
    'sync.unlock': { params: z.object({ unlock: SyncUnlock }), result: SyncStatus },
    /** Setup's Protect step: the keys for this passphrase, made before Start syncing writes them, so the recovery key shows first. */
    'sync.prepareEncryption': { params: z.object({ passphrase: z.string().min(SYNC_PASSPHRASE_MIN).max(1024) }), result: z.object({ recoveryKey: z.string() }) },
    /** A new recovery key (the old one stops working), opened with the passphrase or the old key. Shown once. */
    'sync.newRecoveryKey': { params: z.object({ current: SyncUnlock }), result: z.object({ recoveryKey: z.string() }) },
    /** A new passphrase: the same data key wrapped again; the recovery key stays the same. */
    'sync.changePassphrase': { params: z.object({ current: SyncUnlock, next: z.string().min(SYNC_PASSPHRASE_MIN).max(1024) }), result: z.object({}) },
    /** The devices in the sync, from the device registry: name, OS, Seshboard version, last sync. */
    'sync.devices': { params: z.object({}), result: z.object({ devices: z.array(SyncDevice) }) },
    'sync.renameDevice': { params: z.object({ name: z.string().trim().min(1).max(60) }), result: z.object({}) },
    /** Takes a device that is gone out of the device list (its record; its items stay). A device that syncs again comes back. */
    'sync.removeDevice': { params: z.object({ deviceId: z.string().min(1).max(100) }), result: z.object({}) },
    /** Synced projects and how each stands here (linked, two clones, not here, moved, kept here, no remote). */
    /** With `scan`, git is asked about the folders this device knows first (setup's Projects step). */
    'sync.projects': { params: z.object({ scan: z.boolean().default(false) }), result: z.object({ projects: z.array(SyncProject) }) },
    /**
     * Links a project id to a folder here (pick one of two clones, a moved folder, a repository without a remote).
     * Refused (PROJECT_MISMATCH) for a folder whose remote is another repository's, with why.
     */
    'sync.linkProject': { params: z.object({ projectId: z.string().min(1).max(1000), path: AbsolutePath }), result: z.object({}) },
    /** A synced project that isn't to be on this device: its items stay in the sync, untouched here. */
    'sync.unlinkProject': { params: z.object({ projectId: z.string().min(1).max(1000) }), result: z.object({}) },
    /** A project kept on this device only: nothing of it is synced. */
    'sync.keepProjectHere': { params: z.object({ projectId: z.string().min(1).max(1000), path: AbsolutePath.nullable().default(null) }), result: z.object({}) },
    /** Syncs a repository without a remote under a made-up id, which other devices link by hand. */
    'sync.syncWithoutRemote': { params: z.object({ path: AbsolutePath }), result: z.object({ projectId: z.string() }) },
    /** What sync did, newest first. */
    'sync.activity': { params: z.object({ limit: z.number().int().min(1).max(500).default(100) }), result: z.object({ entries: z.array(SyncActivityEntry) }) },
    /** An item's versions, newest first: the current one and its history. */
    'sync.history': { params: z.object({ itemId: z.string().min(1).max(2000) }), result: z.object({ versions: z.array(SyncHistoryEntry) }) },
    /** Brings back this device's own last version of an item another device's newer change replaced (Restore mine). */
    'sync.restoreMine': { params: z.object({ itemId: z.string().min(1).max(2000) }), result: z.object({}) },
    /** Makes an older version the current one again, on every device. */
    'sync.restore': { params: z.object({ itemId: z.string().min(1).max(2000), version: z.string().min(1).max(100) }), result: z.object({}) },
    /**
     * Settles one of your canvases that changed here and on another device: `mine` keeps this one, `theirs` takes the
     * other, `both` keeps the other as a canvas of its own (`id`), `aside` writes the other to a folder (`folder`) for
     * the agent to merge from and leaves the clash until you choose.
     */
    'sync.resolveCanvas': { params: z.object({ itemId: z.string().min(1).max(200), choice: z.enum(['mine', 'theirs', 'both', 'aside']) }), result: z.object({ id: z.string().optional(), folder: z.string().optional() }) },
    /** What to sync: each group with its items, size and held items here, and each profile's "Sync as" name. */
    'sync.what': { params: z.object({}), result: SyncWhatInfo },
    /** Seshboard's lines and how each device syncs them; of the sync about to be joined with `join`. */
    'sync.lines': { params: z.object({ join: z.object({ backend: SyncBackendInput, unlock: SyncUnlock.nullable().default(null) }).optional() }), result: SyncLinesInfo },
    /** What these lines would change here as Shared again, to show before `sync.setWhat`. Looks at the sync first. */
    'sync.linesShared': { params: z.object({ lines: z.array(z.string().max(100)).min(1).max(50) }), result: SyncLinesShared },
    /**
     * Copies lines of a device's own version here, after a backup; they are Own here from then on. What is only here
     * stays. `waiting`: what couldn't come, as its project isn't on this device.
     */
    'sync.copyOwn': { params: z.object({ deviceId: z.string().min(1).max(100), lines: z.array(z.string().max(100)).min(1).max(50) }), result: z.object({ copied: z.number().int(), waiting: z.array(z.string()) }) },
    /** Don't ask again whether lines that are off go on as this device's own. */
    'sync.declineOwn': { params: z.object({}), result: z.object({}) },
    /** Turns groups on or off, and sets profiles' "Sync as" names (null leaves a profile out). */
    'sync.setWhat': {
      params: z.object({
        groups: z.partialRecord(SyncGroupSchema, z.boolean()).default({}),
        profiles: z.record(z.string(), z.string().trim().min(1).max(60).nullable()).default({}),
        /** What to sync's single lines, by part key (`seshboard:trigger`): false turns one off. */
        parts: z.record(z.string().max(100), z.boolean()).default({}),
        /** Seshboard's lines, by part key: Shared, Own or Off. */
        modes: z.record(z.string().max(100), SyncLineMode).default({}),
        /** For the lines that go Shared: which version wins. */
        back: SyncLineBack.default('merge'),
      }),
      result: SyncWhatInfo,
    },
    /** Seshboard's preferences and imported themes, which main keeps: the renderer reports them so they sync. */
    'sync.setAppSettings': { params: z.object({ preferences: PreferencesRecord, themes: ThemeFiles }), result: z.object({}) },

    // --- Settings backup -----------------------------------------------------------------------
    /** Writes the chosen kinds of user choices (never the cache) to a settings file. */
    'settings.export': {
      params: z.object({
        path: SettingsFilePath,
        sections: z.array(BackupSectionSchema).min(1),
        preferences: PreferencesRecord,
        /** Main keeps imported themes; the renderer passes their files in. */
        themes: ThemeFiles,
        appVersion: z.string().max(100),
      }),
      result: z.object({ path: z.string() }),
    },
    /**
     * Reads a settings file and reports what importing it would change. With `apply`, first backs up the
     * current settings (`backupPath`), then imports; `preferences` is what the renderer should apply.
     * Imported shell actions need approval again before they run.
     */
    'settings.import': {
      params: z.object({
        path: SettingsFilePath,
        sections: z.array(BackupSectionSchema),
        mode: ImportMode.default('merge'),
        relocate: z.array(FolderMapping).max(5000).default([]),
        /** The current preferences, to compare with and to back up. */
        preferences: PreferencesRecord,
        /** The imported themes there are now (their files), to compare with and to back up. */
        themes: ThemeFiles,
        appVersion: z.string().max(100),
        apply: z.boolean().default(false),
      }),
      result: z.object({
        preview: ImportPreview,
        backupPath: z.string().nullable(),
        preferences: PreferencesRecord.nullable(),
        /** Themes for the renderer to hand to main: added, or replacing the one with the same name. */
        themes: z.array(z.object({ raw: z.unknown(), how: z.enum(['add', 'replace']) })),
      }),
    },

    // --- VS Code companion ---------------------------------------------------------------------
    /**
     * The session in this window's active pane (null on Home, New session or Settings): where the companion sends
     * context first. `scope` is the sidebar's (`sessionScope`): the companion lists the sessions it lists.
     */
    'companion.focus': { params: z.object({ sessionId: SessionId.nullable(), scope: z.enum(['switchboard', 'all']).default('switchboard') }), result: z.object({}) },
    /** This window added the context of a `companion.context` event (or couldn't, and says why). */
    'companion.received': {
      params: z.object({ deliveryId: z.string().min(1).max(100), error: z.string().max(500).nullable().default(null) }),
      result: z.object({}),
    },
    /** Whether the companion socket is listening, and how many editors are connected to it. */
    /** The companion socket: whether it listens, and how many editor windows (`clients`) and browsers are connected. */
    'companion.status': { params: z.object({}), result: z.object({ listening: z.boolean(), clients: z.number(), browsers: z.number().default(0), error: z.string().nullable() }) },
    'companion.sharedTabs': { params: z.object({ sessionId: SessionId }), result: SharedBrowserTabs },
    'companion.stopSharing': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    'companion.cancelTabDraft': { params: z.object({ id: z.string().uuid() }), result: z.object({}) },

    // --- Remote: follow and steer sessions from a phone (docs/remote-access.md) --------------------------------
    'remote.status': { params: z.object({}), result: RemoteStatus },
    /** Changes Settings › Remote; the server starts, restarts or stops to match. */
    'remote.configure': { params: RemoteSettings.partial(), result: RemoteStatus },
    /** Pair a device: the link for the QR code (good for one use and two minutes). */
    'remote.pair.start': { params: z.object({}), result: z.object({ url: z.string(), expiresAt: z.number() }) },
    /** Use as an app on your phone: the link that lets one device in as this companion's app (good for one use and ten minutes). `remote.pair.cancel` and `remote.pair.decide` go for it too. */
    'remote.app.start': { params: z.object({ companionId: z.string().min(1).max(100), name: z.string().trim().min(1).max(REMOTE_APP_NAME_MAX) }), result: z.object({ url: z.string(), expiresAt: z.number() }) },
    /** A link for phones already paired, with the engine's current address (a tunnel that got a new one). */
    'remote.connectLink': { params: z.object({}), result: z.object({ url: z.string() }) },
    /** The pairing dialog was closed: the QR code stops working, and a phone waiting for Allow is denied. */
    'remote.pair.cancel': { params: z.object({}), result: z.object({}) },
    /** Allow or Deny for the phone waiting with this request's code. */
    'remote.pair.decide': { params: z.object({ requestId: z.string().min(1).max(100), allow: z.boolean() }), result: z.object({}) },
    /** Revoke: the device can't connect any more, and its open connections close at once. */
    'remote.revoke': { params: z.object({ deviceId: z.string().min(1).max(100) }), result: z.object({}) },
    /** Lets addresses that wait after refused handshakes try again now (Settings › Remote, Unblock). */
    'remote.unblock': { params: z.object({}), result: z.object({}) },
    /** Renames a paired device (Settings › Remote, Rename); `remote.changed` follows with the new name. */
    'remote.rename': { params: z.object({ deviceId: z.string().min(1).max(100), name: DeviceName }), result: z.object({}) },
    /** The theme the app shows now, resolved, for paired phones that look like this computer (`theme.get` there). */
    'remote.setTheme': { params: RemoteTheme, result: z.object({}) },
    /** What a paired computer may do here (#551, `COMPUTER_ACCESS`); refused for a phone or a browser. That computer hears of it at once. */
    'remote.setAccess': { params: z.object({ deviceId: z.string().min(1).max(100), access: z.enum(COMPUTER_ACCESS) }), result: z.object({}) },
    /** Whether a paired computer with Full access may see the pages agents open here, and take them over (#551); refused for any other device. Going back to Sessions turns it off. */
    'remote.setBrowser': { params: z.object({ deviceId: z.string().min(1).max(100), on: z.boolean() }), result: z.object({}) },
    /** Ends another computer's take over of the page a session's agent has open here: the agent goes on. */
    'remote.takeBackPage': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /** What agents on a paired computer may do here (#419): its level, projects and highest mode. */
    'remote.setAgents': { params: z.object({ deviceId: z.string().min(1).max(100), policy: AgentPolicySchema }), result: z.object({}) },

    // --- Other computers: this app paired with Remote on another computer (docs/remote-access.md) -------------------
    'computers.status': { params: z.object({}), result: ComputersStatus },
    /** The icons of the projects on every paired computer, as they last sent them (also while they are away). */
    'computers.icons': { params: z.object({}), result: z.object({ icons: z.array(z.object({ computerId: z.string(), projectId: z.string(), icon: ProjectIcon })) }) },
    /**
     * A link copied from another computer's Pair a device: pairs with it (the progress and the code to compare come
     * with `computers.changed`). A link from Reconnect a paired device tells a paired computer's new address.
     */
    /** `pairBack`: once paired, ask that computer to pair with this one too (#419 phase 4), which waits for Allow here. */
    'computers.add': { params: z.object({ link: z.string().trim().min(1).max(2_000), pairBack: z.boolean().optional() }), result: z.object({}) },
    /** Stops pairing (the other computer's question goes away with the connection). */
    'computers.cancelPairing': { params: z.object({}), result: z.object({}) },
    /** Forgets a paired computer here (that computer still lists this one until you revoke it there). */
    'computers.forget': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({}) },
    /** Takes back Always allow for agents' starts in a project (its folder here) on a paired computer: the next one asks again. */
    'computers.askStartsAgain': { params: z.object({ id: z.string().min(1).max(100), root: z.string().min(1).max(4096) }), result: z.object({}) },
    /** The same for Always allow on a card that passes on your approval (message_session with `on_behalf_of_user`). */
    'computers.askRelaysAgain': { params: z.object({ id: z.string().min(1).max(100), root: z.string().min(1).max(4096) }), result: z.object({}) },
    /** Asks each connected computer again what it allows agents here and its own agents (Settings › Remote opened, #419). */
    'computers.refreshPeers': { params: z.object({}), result: z.object({}) },
    /** Asks a paired computer to pair with this one too, so its agents can reach this one (#419); Allow is clicked here. */
    'computers.pairBack': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({}) },
    /**
     * Names or colours a paired computer here, or picks which of its notifications show, only for this app (the other
     * computer keeps its own name). An empty `name` goes back to what it calls itself; a field left out stays.
     */
    'computers.update': {
      params: z.object({ id: z.string().min(1).max(100), name: ComputerNameSchema.optional(), color: ComputerColorSchema.optional(), notify: ComputerNotifySchema.optional(), agents: z.enum(AGENT_LEVELS).optional(), opensServers: z.boolean().optional() }),
      result: z.object({}),
    },
    /**
     * Adds a session (or a run row's run) on a paired computer to mine here (`Computer.mineHere`, `isMine`), or takes it
     * out again: someone else started it there, but it works on your task. That computer names this one on it, when connected.
     */
    'computers.setMine': {
      params: z.object({ id: z.string().min(1).max(100), sessionId: z.string().min(1).max(200), mine: z.boolean() }),
      result: z.object({}),
    },
    /** Try again now to reach a computer that is offline. */
    'computers.retry':{ params: z.object({ id: z.string().min(1).max(100) }), result: z.object({}) },
    /**
     * A request to another computer, in its remote contract (`COMPUTER_METHODS`). That computer checks the params;
     * the result is its, unchecked here: show it as text, as the remote app does. UNAVAILABLE while not connected.
     */
    'computers.call': {
      params: z.object({ computerId: z.string().min(1).max(100), method: ComputerMethodSchema, params: z.json() }),
      result: z.json(),
    },
    /** The dev servers a session on another computer runs (#551). Needs Full access there. */
    'computers.servers': { params: z.object({ computerId: z.string().min(1).max(100), sessionId: SessionId }), result: z.object({ servers: z.array(ForwardedServer) }) },
    /** The same, and opens each of them on this computer's `localhost`, also the ones it starts later, until the session ends. */
    'computers.forward': { params: z.object({ computerId: z.string().min(1).max(100), sessionId: SessionId }), result: z.object({ servers: z.array(ForwardedServer) }) },
    /** The terminals of the sessions on another computer (#551), with ids the `terminal.*` requests take (`remote:<computer>:<terminal>`). Needs Full access there. */
    'computers.terminals': { params: z.object({ computerId: z.string().min(1).max(100) }), result: z.object({ terminals: z.array(TerminalInfo) }) },
    /** Closes those ports again, for a server of this computer's own. A link to one of them opens them again. */
    'computers.unforward': { params: z.object({ computerId: z.string().min(1).max(100), sessionId: SessionId }), result: z.object({}) },
    /**
     * Watches the page the agent of a session on another computer has open there: `computers.page` brings each picture
     * to this window, until `computers.unwatchPage` or the window closes. A stream that is cut off starts again by itself.
     */
    'computers.watchPage': { params: z.object({ computerId: z.string().min(1).max(100), sessionId: SessionId }), result: z.object({}) },
    /**
     * Takes that page over, gives it back, or clicks and types in it, for the window that watches it. `computers.page` says
     * when it is taken over. It ends with the watching, and when the connection drops. What is typed is never logged.
     */
    'computers.pageInput': { params: z.object({ computerId: z.string().min(1).max(100), sessionId: SessionId, input: AgentPageInput }), result: z.object({}) },
    /**
     * Opens a canvas of a session on another computer (`canvases.list` there): it runs there, and its page comes through
     * a port here, open until `computers.closeCanvas` or until the window goes. `canvas` is what it is now.
     */
    'computers.openCanvas': {
      params: z.object({ computerId: z.string().min(1).max(100), sessionId: SessionId, canvas: z.string().min(1).max(100) }),
      result: z.object({ id: z.string(), url: z.string(), title: z.string().nullable(), partition: z.string(), canvas: RemoteCanvas }),
    },
    'computers.closeCanvas': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({}) },
    'computers.unwatchPage': { params: z.object({ computerId: z.string().min(1).max(100), sessionId: SessionId }), result: z.object({}) },
    /**
     * Continues a session in an editor's Claude Code extension: stops it here and waits for its process to exit,
     * opens its folder in the editor, then the session in the extension (it only resumes sessions of the folder
     * that's open). Refused (SESSION_BUSY_ELSEWHERE) when another Claude Code process has it open.
     */
    'session.continueInEditor': {
      params: z.object({ sessionId: SessionId, editorId: z.enum(CONTINUE_EDITORS).default('vscode') }),
      result: z.object({}),
    },

    // --- Memory and project instructions ------------------------------------------------------
    /**
     * A project's auto memory (the `*.md` files in its memory folder, for every Claude profile, `MEMORY.md` left out)
     * and its instruction files (CLAUDE.md, .claude/CLAUDE.md, CLAUDE.local.md, .claude/rules/). Read-only.
     */
    'memory.list': { params: z.object({ root: AbsolutePath }), result: MemoryList },
    /**
     * One memory or instruction file, with when it last changed. Only inside the project's memory folders, the project
     * itself or the personal memory folder (`root` null: only that), FORBIDDEN otherwise.
     */
    'memory.read': { params: z.object({ root: AbsolutePath.nullable(), path: AbsolutePath }), result: z.object({ content: z.string(), modified: z.number() }) },
    /**
     * A new memory in Claude Code's format, with its MEMORY.md line in the style of the others: in the project's folder
     * of a profile (its own by default) or, with `root` null, the personal folder. NAME_TAKEN when the name is.
     */
    'memory.create': {
      params: z.object({
        root: AbsolutePath.nullable(),
        profileId: ProfileId.nullable().default(null),
        name: MemoryName,
        type: MemoryTypeName,
        description: z.string().max(300),
        body: MemoryBody,
        /** Extra `metadata:` fields, such as `originSessionId` and `source`. */
        metadata: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/), z.string().max(500)).optional(),
      }),
      result: z.object({ path: z.string() }),
    },
    /**
     * Saves a memory's description, type and body; every other frontmatter field stays. CHANGED when the file changed on
     * disk after `expectedModified` (unless `force`). A new description becomes its MEMORY.md line's hook.
     */
    'memory.write': {
      params: z.object({
        root: AbsolutePath.nullable(),
        path: AbsolutePath,
        description: z.string().max(300),
        type: MemoryTypeName,
        body: MemoryBody,
        expectedModified: z.number().nullable(),
        force: z.boolean().default(false),
      }),
      result: z.object({ modified: z.number() }),
    },
    /** Renames a memory: the file, its `name:` and its MEMORY.md line. NAME_TAKEN when the new name is. */
    /** With `updateLinks`, the `[[old]]` links to it in other memories follow (`updatedLinks`: the files changed). */
    'memory.rename': {
      params: z.object({ root: AbsolutePath.nullable(), path: AbsolutePath, name: MemoryName, updateLinks: z.boolean().default(false) }),
      result: z.object({ path: z.string(), updatedLinks: z.array(z.string()) }),
    },
    /**
     * Every memory's `[[name]]` links in the project's folders and the personal one (`root` null: personal only), each
     * resolved in its own folder first, then the personal folder (`target` null: not written yet), and what links to it.
     */
    'memory.links': {
      params: z.object({ root: AbsolutePath.nullable() }),
      result: z.object({ links: z.record(z.string(), z.object({ links: z.array(z.object({ name: z.string(), target: z.string().nullable() })), backlinks: z.array(z.string()) })) }),
    },
    /** Moves a memory to the Trash and takes out its MEMORY.md line; `memory.restore` with the token puts both back. */
    'memory.remove': { params: z.object({ root: AbsolutePath.nullable(), path: AbsolutePath }), result: z.object({ undoToken: z.string() }) },
    'memory.restore': { params: z.object({ undoToken: z.string().min(1).max(100) }), result: z.object({ path: z.string() }) },
    /**
     * What Claude Code loads at the start of a session in this project with a profile (the project's own by default), in
     * order, with sizes; MEMORY.md says how much of it loads. Rules limited to `paths:` come last, as on demand.
     */
    /** The personal memory folder (loaded in every project), its memories and whether each profile's CLAUDE.md loads it. */
    'memory.personal': { params: z.object({}), result: PersonalMemory },
    /** Chooses the personal folder (an iCloud, Dropbox or git folder syncs it). A block already in CLAUDE.md follows it. */
    'memory.setPersonalDir': { params: z.object({ path: AbsolutePath }), result: PersonalMemory },
    /** What adding the marked block would change in each profile's CLAUDE.md, before anything is written. */
    'memory.blockPreview': {
      params: z.object({}),
      result: z.object({ line: z.string(), profiles: z.array(z.object({ profileId: z.string(), path: z.string(), exists: z.boolean(), diff: z.string() })) }),
    },
    /** Adds (or updates) the marked block that loads the personal folder in every profile's CLAUDE.md. */
    'memory.installBlock': { params: z.object({}), result: PersonalMemory },
    /** Each tool's use of the personal memory, and the smallest limit on its index (Settings › Memory). */
    'memory.shared': { params: z.object({}), result: SharedMemoryStatus },
    /** What turning a tool's use of the personal memory on would change in each of its profiles' files, before anything is written. */
    'memory.sharedPreview': {
      params: z.object({ tool: z.enum(['codex', 'copilot', 'antigravity', 'vibe']) }),
      result: z.object({ files: z.array(z.object({ profileId: z.string(), path: z.string(), exists: z.boolean(), diff: z.string() })) }),
    },
    /** Not now on Settings › Memory's one-time card ("Use your personal memory in Codex too"): it isn't offered again here. */
    'memory.dismissSharedOffer': { params: z.object({ tool: z.enum(['codex', 'copilot', 'antigravity', 'vibe']) }), result: SharedMemoryStatus },
    /** Codex, Copilot or Antigravity uses the personal memory, or stops: its files written, or taken out again (Copilot's file to the Trash). */
    'memory.setShared': { params: z.object({ tool: z.enum(['codex', 'copilot', 'antigravity', 'vibe']), enabled: z.boolean() }), result: SharedMemoryStatus },
    /** Remove from Claude Code: takes only the marked block out of every profile's CLAUDE.md; the memory files stay. */
    'memory.removeBlock': { params: z.object({}), result: PersonalMemory },
    /** Moves a memory between the project's folder and the personal one, with both MEMORY.md lines. NAME_TAKEN when the name is. */
    'memory.move': {
      params: z.object({ root: AbsolutePath, path: AbsolutePath, to: z.enum(['personal', 'project']), profileId: ProfileId.nullable().default(null) }),
      result: z.object({ path: z.string() }),
    },
    /** A sync conflict copy: keep it (it replaces the memory it stands for) or the other; the one that goes moves to the Trash. */
    'memory.resolveConflict': { params: z.object({ root: AbsolutePath.nullable(), path: AbsolutePath, keep: z.enum(['this', 'other']) }), result: z.object({ path: z.string() }) },
    /** Copies a project memory to the same project's folder of another Claude profile (a taken name gets `-2`). */
    'memory.copyToProfile': { params: z.object({ root: AbsolutePath, path: AbsolutePath, profileId: ProfileId }), result: z.object({ path: z.string() }) },
    /**
     * Saves one of the project's instruction files. CHANGED when it changed on disk after `expectedModified` (unless
     * `force`). `changedInGit`: it is committed with the project and now has changes to look at in Changes.
     */
    'memory.writeInstruction': {
      params: z.object({ root: AbsolutePath, path: AbsolutePath, content: MemoryBody, expectedModified: z.number().nullable(), force: z.boolean().default(false) }),
      result: z.object({ modified: z.number(), changedInGit: z.boolean() }),
    },
    /** For each of your projects: how many memories it has and how many lines its MEMORY.md has. */
    'memory.overview': { params: z.object({}), result: z.object({ projects: z.array(z.object({ root: z.string(), memories: z.number(), indexLines: z.number() })) }) },
    /**
     * Reads a Claude data export (the memories and projects zips, an unzipped folder, `memories/<uuid>.json` or the
     * manifest) and says what importing it would write, where, and what to look at. Only `memories` and `projects` are
     * read, never `conversations`. Nothing is written.
     */
    'memory.importExportPreview': { params: z.object({ paths: z.array(AbsolutePath).min(1).max(10) }), result: MemoryImportPreview },
    /** The same preview for text pasted from the Claude app, split into one memory per heading or bullet. It is data, never a prompt. */
    'memory.importPastePreview': { params: z.object({ text: z.string().min(1).max(500_000) }), result: MemoryImportPreview },
    /** Writes the entries picked from the last preview (each with where it goes and its type), with their MEMORY.md lines. */
    'memory.import': {
      params: z.object({
        token: z.string().min(1).max(100),
        picks: z.array(z.object({ id: z.string(), target: z.string().min(1), type: MemoryTypeName })).max(2000),
      }),
      result: z.object({ created: z.number(), updated: z.number() }),
    },
    /** Memories Copy for Claude app can pick from: the personal folder's and every project's. */
    'memory.exportCandidates': { params: z.object({}), result: z.object({ memories: z.array(ExportCandidate) }) },
    /** One plain-text block of the memories picked, for the Claude app's memory import. */
    'memory.exportText': { params: z.object({ paths: z.array(AbsolutePath).min(1).max(500) }), result: z.object({ text: z.string() }) },
    'memory.loadOrder': { params: z.object({ root: AbsolutePath, profileId: ProfileId.nullable().default(null) }), result: z.object({ profileId: z.string(), entries: z.array(LoadEntry) }) },
    /**
     * What sharing a memory with the team would change: the target file before and after, a unified diff and warnings.
     * `placement` matters only when the target has a section with the same heading (`sameHeading`).
     */
    'memory.sharePreview': {
      params: z.object({ root: AbsolutePath, memoryPath: AbsolutePath, target: ShareTarget, heading: SectionHeading, placement: SharePlacement }),
      result: SharePreview,
    },
    /**
     * Writes the memory into the target (never stages or commits), and with `removeMemory` moves the memory file to the
     * Trash and takes its line out of MEMORY.md. Refused when the text is already there (ALREADY_THERE), and when it looks
     * like a secret until `secretsChecked` (SECRETS). `undoToken` works with `memory.undoShare` until the next share.
     */
    'memory.share': {
      params: z.object({
        root: AbsolutePath,
        memoryPath: AbsolutePath,
        target: ShareTarget,
        heading: SectionHeading,
        placement: SharePlacement,
        removeMemory: z.boolean(),
        secretsChecked: z.boolean().default(false),
      }),
      result: z.object({ targetPath: z.string(), removed: z.boolean(), undoToken: z.string() }),
    },
    /** Puts the last share back: the target as it was (deleted when the share made it), the memory file and its MEMORY.md line. */
    'memory.undoShare': { params: z.object({ undoToken: z.string().min(1).max(100) }), result: z.object({}) },
    /** Adds CLAUDE.local.md to the project's .gitignore (created when missing). Nothing is staged. */
    'memory.ignoreLocal': { params: z.object({ root: AbsolutePath }), result: z.object({ path: z.string() }) },
    /**
     * Copies a section (`## ` or `### ` heading) of an instruction file into a new memory of the project's profile, and adds
     * its MEMORY.md line. The instruction file is never changed. `dryRun` returns what it would write.
     */
    'memory.createFromSection': {
      params: z.object({
        root: AbsolutePath,
        file: AbsolutePath,
        heading: SectionHeading,
        name: z.string().trim().min(1).max(80),
        type: z.string().trim().min(1).max(40),
        description: z.string().trim().max(300),
        dryRun: z.boolean().default(false),
      }),
      result: SectionCopy,
    },

    // --- Activity ------------------------------------------------------------------------------
    /**
     * What every session did per day from `from` through `to` (at most `ACTIVITY_MAX_DAYS`), in local days of `timeZone`.
     * Reads what is new in the transcripts in the background; `usage.tokens` says when there is more. `git: false` leaves
     * out the commits, for what only needs the days and their sessions.
     */
    'activity.range': {
      params: z.object({ from: ActivityDay, to: ActivityDay, timeZone: z.string().max(100).default('UTC'), git: z.boolean().default(true) }),
      result: z.object({ entries: z.array(ActivityEntry) }),
    },
    /**
     * The day in short. A past day's is written once, after the day is over, and kept; today's again when its sessions
     * changed. `fresh` (Regenerate) always writes it again. `others`: sessions on other computers to count too.
     */
    // --- Attention (Settings › Attention, Activity › Waiting) ---------------------------------------------
    /** The waits (each session's time in an attention state) that overlap `from`–`to`, and your check-ins in it. */
    'attention.waits': {
      params: z.object({ from: z.number(), to: z.number() }),
      result: z.object({ waits: z.array(AttentionWaitSchema), checkIns: z.array(z.number()) }),
    },
    /** When you last checked in: answered a question or an OK, or opened a waiting session. Null before the first. */
    'attention.lastCheckIn': { params: z.object({}), result: z.object({ at: z.number().nullable() }) },
    'activity.summary': {
      params: z.object({ day: ActivityDay, timeZone: z.string().max(100).default('UTC'), fresh: z.boolean().default(false), others: z.array(ActivitySummaryExtra).max(200).default([]) }),
      result: z.object({ summary: ActivitySummary.nullable(), state: ActivitySummaryState }),
    },

    // --- Catch-up ------------------------------------------------------------------------------
    /** A session's catch-up: the briefing on its last turn (null when it has none, or a new turn started since). */
    'catchup.get': { params: z.object({ sessionId: SessionId }), result: z.object({ catchUp: CatchUp.nullable() }) },
    /** Every session's catch-up, for the sidebar's review times (a window that just connected); `catchup.changed` follows each change. */
    'catchup.list': { params: z.object({}), result: z.object({ catchUps: z.array(CatchUp) }) },
    /**
     * Makes the catch-up for a session's last finished turn now, from its transcript (also for a session that ran in a
     * terminal), and sends it with `catchup.changed`. NOT_FOUND without a finished turn; SESSION_BUSY while Claude works.
     */
    'catchup.build': { params: z.object({ sessionId: SessionId }), result: z.object({ catchUp: CatchUp }) },
    /**
     * Why the session asks for an open permission or question: the turn so far and, with summaries on, Haiku's plain
     * explanation (6 seconds at most). The same request answers from memory the second time. NOT_FOUND once it is answered.
     */
    'catchup.why': { params: z.object({ sessionId: SessionId, requestId: z.string() }), result: z.object({ why: RequestWhy }) },

    // --- Claude Code updates -----------------------------------------------------------------
    'claudeUpdate.get': { params: z.object({}), result: ClaudeUpdateState },
    /** Compares the installed Claude Code with the newest on its channel now. The result arrives through `claudeUpdate.changed`. */
    'claudeUpdate.check': { params: z.object({}), result: z.object({}) },
    /**
     * Runs the update command for the install method, streaming its output through `claudeUpdate.changed`, then finds
     * `claude` again so new sessions use the new version. Refused (UNSUPPORTED) when Seshboard can't run it, BUSY while running.
     */
    'claudeUpdate.update': { params: z.object({}), result: z.object({}) },
    /** Hides the notice until a newer version than the one on offer, and clears "Updated to". */
    'claudeUpdate.dismiss': { params: z.object({}), result: z.object({}) },
    /** Turns automatic checks on or off (remembered). */
    'claudeUpdate.setEnabled': { params: z.object({ enabled: z.boolean() }), result: z.object({}) },

    // --- Other providers' CLI updates (GitHub Copilot CLI): as Claude Code's, one per provider with a profile ---------
    'providerUpdate.list': { params: z.object({}), result: z.object({ updates: z.array(ProviderUpdateState) }) },
    /** Asks the provider's CLI whether a newer version is out. The result arrives through `providerUpdate.changed`. */
    'providerUpdate.check': { params: z.object({ provider: OptionalProviderSchema }), result: z.object({}) },
    /** Runs its update command (NOT_FOUND without a profile of it; UNSUPPORTED and BUSY as for Claude Code). */
    'providerUpdate.update': { params: z.object({ provider: OptionalProviderSchema }), result: z.object({}) },
    'providerUpdate.dismiss': { params: z.object({ provider: OptionalProviderSchema }), result: z.object({}) },
    'providerUpdate.setEnabled': { params: z.object({ provider: OptionalProviderSchema, enabled: z.boolean() }), result: z.object({}) },
    /** What the mods of every running session show now (`mods.*` events follow). */
    'mods.snapshot': { params: z.object({}), result: z.object({ sessions: z.array(ModsSnapshot) }) },
    /**
     * Has a mod draw a component instance. Fails with MOD_TIMEOUT when Claude Code doesn't answer in 30 s, and with
     * MODS_OFF when the session isn't attached (Show mods is off, or its Claude Code has no mods).
     */
    'mods.render': { params: ModRenderParams, result: ModRenderResult },
    'mods.press': { params: ModPressParams, result: z.object({ handled: z.boolean() }) },
    'mods.input': { params: ModInputParams, result: z.object({ handled: z.boolean() }) },
    'mods.select': { params: ModSelectParams, result: z.object({ handled: z.boolean() }) },
    'mods.scroll': { params: ModScrollParams, result: ModScrollResult },
    'mods.focus': { params: ModFocusParams, result: ModFocusResult },
    /** The pane roster as Claude Code holds it. */
    'mods.panes': { params: z.object({ sessionId: SessionId }), result: ModPaneRoster },
    /** You picked a pane's tab (`show`), it took the keyboard (`focus`, null when it let go) or you closed it (`close`). */
    'mods.pane': {
      params: z.object({ sessionId: SessionId, action: z.enum(['show', 'focus', 'close']), id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).nullable() }),
      result: z.object({}),
    },
    /** The window's answer to a `mods.promptAsk` (the message box read, filled or given a suggestion). */
    'mods.promptAnswer': { params: ModPromptAnswer, result: z.object({}) },
    /**
     * What mods replaced last time in this profile's sessions, while the plugins and managed settings are the same, so
     * the conversation knows before Claude Code is ready (and the built-in view doesn't flash first). Empty otherwise.
     */
    'mods.hooked': { params: z.object({ profileId: ProfileId }), result: z.object({ hooked: z.array(HookableComponentSchema) }) },
    /** A session's mod log lines (`ui_log`), oldest first. */
    'mods.logs': { params: z.object({ sessionId: SessionId.optional() }), result: z.object({ logs: z.array(ModLog) }) },
    /** Plugins with a mod module, per Claude profile, from their enabled plugins, plugin folders and managed settings (Settings › Mods). */
    'mods.list': { params: z.object({}), result: z.object({ mods: z.array(ModInfo) }) },
  },
  events: {
    'engine.log': LogEntry,
    /** The cache turned out damaged while Seshboard runs: the notice (`CacheReset`) asks for a restart. */
    'cache.damaged': z.object({}),
    /** You checked in (Settings › Attention): the title bar's chip says when you last looked. */
    'attention.checkedIn': z.object({ at: z.number() }),
    'sessions.changed': SessionsChanged,
    /** Full replacement of the live-session list whenever the registry changes. */
    'sessions.live': z.object({ live: z.array(LiveSession) }),
    /**
     * Sessions moved to Done because their pull request merged, sent once a window has focus (the toast with Undo). A
     * batch of them in one event.
     */
    'sessions.mergedDone': z.object({ sessions: z.array(z.object({ id: z.string(), title: z.string(), pr: z.number() })) }),
    /**
     * Reminders that came due, for the notification and the phone. `missed`: it was due while Seshboard was closed (or
     * the computer slept), so it says when it was for.
     */
    'sessions.remindersDue': z.object({ reminders: z.array(z.object({ id: z.string(), title: z.string(), note: z.string().nullable(), remindAt: z.number(), missed: z.boolean() })) }),
    /** Every session's loose ends, whenever one changes (sessions without any left out). */
    'sessions.looseEnds': z.object({ looseEnds: LooseEndsMap }),
    'transcript.updated': TranscriptUpdate,
    /** A watched checkout's changes (`git.watch`), for the cwd and base it was watched with; null and `error` outside git. */
    'git.changed': z.object({ cwd: z.string(), base: ChangesBase, changes: GitChanges.nullable(), error: z.string().nullable() }),
    'session.host': SessionHostInfo,
    /**
     * A running session went on under another id: /clear (and leaving plan mode with a clean context) starts a new
     * transcript. Its windows follow it from `from` to `to`; `from` stays listed as a session of its own.
     */
    'session.idChanged': z.object({ from: SessionId, to: SessionId }),
    /** Claude Code reported a new model list (replaces the one from `models.list`). */
    'models.changed': z.object({ models: z.array(ModelOption) }),
    'session.stream': StreamDelta,
    /** A running tool's live output, to the views that watch the session's stream (`stream.watch`), at most a few times a second. */
    'session.toolOutput': ToolOutput,
    /** An answer coming in (`session.ask`), and its end. */
    'session.ask': AskEvent,
    'session.permission': PermissionRequest,
    'session.permissionResolved': z.object({ requestId: z.string(), sessionId: z.string() }),
    /**
     * Output for an attached terminal (batched). `replay`: recent output that replaces everything shown so far (one on
     * another computer, after a gap). `ended`: one on another computer sends nothing more to this window and takes no keys.
     */
    'terminal.data': z.object({ id: z.string(), data: z.string(), replay: z.literal(true).optional(), ended: z.literal(true).optional() }),
    /** The connection to an attached terminal on another computer dropped after something was typed that it never answered: it may not have got it. */
    'terminal.notSent': z.object({ id: z.string() }),
    'usage.changed': z.object({ profileId: z.string(), usage: UsageSnapshot.nullable() }),
    /**
     * New token numbers were read from transcripts for the profiles in `profileIds` (all that share the config folder
     * that was read): ask for the breakdown again. `scan` is the first read's progress, null once it is done.
     */
    'usage.tokens': z.object({ profileIds: z.array(z.string()), scan: UsageScan.nullable() }),
    /** Full list whenever profiles are added, changed or removed, or the default changes. */
    'profiles.changed': ProfilesSnapshot,
    /** Full list whenever terminals start, exit or close. */
    'terminals.changed': z.object({ terminals: z.array(TerminalInfo) }),
    /** The same for a computer with Full access given to this one: every terminal of its sessions, as in `computers.terminals`. */
    'computers.terminalsChanged': z.object({ computerId: z.string(), terminals: z.array(TerminalInfo) }),
    /** For the window that watches it (`computers.watchPage`): the page as it is now, or why there is no new picture (null: the connection dropped, it is tried again). */
    'computers.page': z.object({ computerId: z.string(), sessionId: z.string(), line: z.union([AgentPageLine, z.object({ stopped: z.null() })]) }),
    'claudeUpdate.changed': ClaudeUpdateState,
    /** Every provider check, whenever one changes or a provider's first profile is added or its last removed. */
    'providerUpdate.changed': z.object({ updates: z.array(ProviderUpdateState) }),
    /** Worktree sizes measured in the background (`worktrees.size`), as they finish. */
    'worktrees.sizes': z.object({ sizes: z.array(WorktreeSize) }),
    /** Facts of a project's worktrees read in the background after `worktrees.list`, as they finish. */
    'worktrees.facts': z.object({ root: z.string(), facts: z.array(WorktreeFacts) }),
    /** The pull requests of a project's branches, by branch, once `gh` answered after `worktrees.list` (null: it can't, so none are known). */
    'worktrees.pullRequests': z.object({ root: z.string(), pullRequests: z.record(z.string(), WorktreePullRequest).nullable() }),
    /** Clean up worktrees: its settings, its next run, or whether one runs now changed. */
    'worktreeCleanup.changed': WorktreeCleanupState,
    /** A clean-up is done (also one that removed nothing): main's notifier says what went. */
    'worktreeCleanup.finished': z.object({ run: WorktreeCleanupRun }),
    /** A `git.prCreate` moved on: pushing, creating, done or failed. */
    'git.pr': PrProgress,
    /** A pull request's checks were read (`git.prChecks`, or the engine reading running ones again). */
    'git.checks': PrChecks,
    /** A session's pull request's checks all finished after some were running: main's notifier says so. */
    'git.checksFinished': ChecksFinished,
    /** The whole queue, in order, whenever an item is added, moved, changed, started or removed. */
    'later.changed': z.object({ items: z.array(LaterItem), started: z.array(QueueStarted), auto: QueueAuto }),
    /** A queued item started by itself (main's notifier says so; a click opens the session). */
    'later.autoStarted': z.object({ itemId: z.string(), sessionId: z.string(), prompt: z.string(), cwd: z.string(), projectName: z.string() }),
    /**
     * A queued item that starts by itself didn't, because the session it waited for ended with an error or was
     * stopped. It stays in the queue, ready.
     */
    'later.autoSkipped': z.object({ itemId: z.string(), prompt: z.string(), sessionId: z.string(), title: z.string(), outcome: z.enum(['error', 'stopped']) }),
    /** Every schedule, after any change and after each run. */
    'schedules.changed': z.object({ schedules: z.array(Schedule), sessions: z.array(ScheduleSession), switch: AutomationSwitch, computers: ScheduleComputersSchema }),
    /**
     * Schedules ran (at their time, as missed runs at a start or a wake, or Run now): main's notifier says so, one
     * notification for several missed runs.
     */
    'schedules.ran': z.object({ runs: z.array(ScheduleRunEvent) }),
    /** Every trigger with its events, after any change and after a check that found something. */
    'triggers.changed': TriggersState,
    /** A triggered session started, an issue was picked up, or a trigger paused: main's notifier says so. */
    'triggers.notice': z.object({ notices: z.array(TriggerNotice) }),
    /** Pipelines were saved, deleted or imported: the built-ins and yours. */
    /** An orchestrator was started, or one started, queued or lost a session. */
    'orchestrator.changed': z.object({ orchestrators: z.array(OrchestratorInfoSchema), started: z.array(StartedChildSchema).optional(), links: z.array(AgentLinkSchema).optional() }),
    'companions.changed': z.object({ companions: z.array(NamedCompanionSchema) }),
    /** A session's asks of companions changed (one was sent, picked up, answered, failed or stopped): all of them. */
    'companions.asks': z.object({ sessionId: z.string(), asks: z.array(CompanionAskSchema) }),
    'companions.relays': z.object({ sessionId: z.string(), relays: z.array(CompanionRelaySchema) }),
    'companions.seen': z.object({ id: z.string(), seen: CompanionSeenSchema }),
    /** A companion's cards changed: all of them again, newest first. */
    'companions.cards': z.object({ id: z.string(), cards: z.array(CompanionCardSchema) }),
    'pipelines.changed': z.object({ pipelines: z.array(Pipeline) }),
    /** A run changed: a step started or ended, it waits for you, or it ended. */
    'runs.changed': z.object({ state: PipelineRunState }),
    /** A run was deleted (`runs.delete`). */
    'runs.removed': z.object({ runId: z.string() }),
    /** A step needs you, a run stopped, or one is done: main's notifier says so. */
    'runs.notice': z.object({ notice: PipelineNotice }),
    /** A session's Up next changed; an empty `queue` means nothing is waiting. */
    'upNext.changed': z.object({ sessionId: z.string(), queue: z.array(QueuedMessage) }),
    /** A session's answers while working changed: all of them again. */
    'midTurnReplies.changed': z.object({ sessionId: z.string(), replies: z.array(MidTurnReply) }),
    /** The browser profiles changed (in any window): the whole list. */
    'browser.profiles.changed': z.object({ profiles: z.array(BrowserProfile) }),
    /** A profile hit or left a usage limit, or a resume was armed, fired or gave up. */
    'limits.changed': LimitsState,
    /** A session armed with Resume when it resets was sent its message after the reset (for the notification). */
    'limits.resumed': z.object({ sessionId: z.string() }),
    /** A profile's login stopped working, or works again, or Sign in started or ended. */
    'signIn.changed': SignInState,
    /** The login shell answered late, so `providers.detect` can find other CLIs now: a window that asked asks again. */
    'providers.changed': z.object({}),
    /** Skills were reloaded: ask for slash command lists again. */
    'commands.changed': z.object({}),
    /** What a session may reach changed (`session.access`); null: any session's may have. */
    'session.accessChanged': z.object({ sessionId: SessionId.nullable() }),
    /** Actions changed (saved, deleted, or the shared file changed, as after a pull): `root` null for global ones. */
    'actions.changed': z.object({ root: z.string().nullable() }),
    /** Saved prompts changed (saved, moved, deleted, or the shared file changed, as after a pull): `root` null for global ones. */
    'savedPrompts.changed': z.object({ root: z.string().nullable() }),
    /** The personas changed (here, in another window, or by the sync). */
    'personas.changed': z.object({ personas: z.array(PersonaSchema) }),
    /** A canvas of this folder started, stopped, failed or was trusted. */
    'canvases.changed': z.object({ folder: z.string() }),
    /** The agent opened a canvas (`open_canvas`): the session's panel shows it. */
    'canvases.show': z.object({ sessionId: z.string(), id: z.string(), cwd: z.string(), /** The project it shows, when not the session's own. */ project: z.string().nullable().default(null) }),
    /** A canvas's log has new lines. */
    'canvases.logged': z.object({ folder: z.string(), id: z.string() }),
    /** A canvas asked for text and chips in the message box of the session that shows it (`host.compose`). Nothing is sent. */
    'canvases.compose': z.object({
      folder: z.string(),
      id: z.string(),
      text: z.string(),
      items: z.array(ContextItem).max(MAX_CONTEXT_ITEMS),
      /** For a new session in another project (its folder), or a repository none of your projects is (`repo`, to clone). */
      /** Or to one of your companions' chats (`companion`). */
      target: z.object({ folder: z.string().nullable(), repo: z.string().nullable(), companion: z.object({ id: z.string(), name: z.string() }).nullable().default(null) }).nullable().default(null),
    }),
    /** A canvas asked to open a web page in Seshboard's browser (`host.openUrl`), beside the session that shows it. */
    'canvases.openUrl': z.object({ folder: z.string(), id: z.string(), url: z.string().max(4096) }),
    /** A canvas asked to bring a session to the front (`host.showSession`): the window that shows the canvas does. */
    'canvases.showSession': z.object({ folder: z.string(), id: z.string(), sessionId: z.string() }),
    /**
     * A canvas asks to start sessions (`host.startSessions`): the window that shows it asks you, and answers with
     * `canvases.startAnswer`. Nothing starts without it.
     */
    'canvases.startAsk': z.object({
      askId: z.string(),
      folder: z.string(),
      id: z.string(),
      name: z.string(),
      starts: z.array(z.object({ cwd: z.string(), projectName: z.string(), text: z.string(), title: z.string().nullable(), pullRequest: z.object({ repo: z.string(), number: z.number(), title: z.string().nullable() }).nullable() })),
    }),
    /** A `canvases.startAsk` was answered (or timed out): every window closes its dialog. */
    'canvases.startDone': z.object({ askId: z.string() }),
    /** A canvas you just used wants to send a message (`host.send`): the window that shows it asks you, and answers with `canvases.sendAnswer`. */
    'canvases.sendAsk': CanvasSendQuestion.extend({ askId: z.string(), folder: z.string() }),
    /** A `canvases.sendAsk` was answered (or timed out): every window closes its dialog. */
    'canvases.sendDone': z.object({ askId: z.string() }),
    /** A block with Notifies me ended a turn (Highlights in replies), for main to show with Seshboard's notification settings. */
    'highlights.notice': z.object({ sessionId: z.string(), title: z.string(), body: z.string() }),
    /** The collected list changed. */
    'highlights.collected': z.object({}),
    /** A canvas's notification (`host.notify`), for main to show with Seshboard's notification settings. */
    'canvases.notice': z.object({ folder: z.string(), id: z.string(), name: z.string(), title: z.string(), body: z.string() }),
    /** Settings were imported: reload projects and actions. */
    'settings.imported': z.object({}),
    /** Sync's state on this device changed (a sync ran, it went offline, it needs the person). */
    'sync.changed': SyncStatus,
    /** A sync brought in other devices' changes: for the restart banner of the sessions they touch. */
    'sync.applied': SyncApplied,
    /** Synced Seshboard preferences or themes, for the renderer to hand to main (null: not changed). */
    'sync.appSettings': z.object({ preferences: PreferencesRecord.nullable(), themes: z.array(z.unknown()).nullable() }),
    /** A clone (`projects.clone`) moved on: its progress, then done, failed or cancelled. */
    'projects.cloneProgress': CloneProgress,
    /** Settings › Projects and sessions › Clone from GitHub changed (in any window). */
    'projects.cloneSettings': CloneSettings,
    /**
     * Context from the VS Code companion, for this window to add as chips (to a session's message box, or New session
     * on a folder) and confirm with `companion.received`. Sent to the window that reported focus last.
     */
    'companion.context': z.object({ deliveryId: z.string(), target: CompanionTarget, items: z.array(ContextItem).max(MAX_CONTEXT_ITEMS), images: z.array(ImageAttachment).optional(), reveal: z.boolean() }),
    'companion.sharedTabsChanged': z.object({ sessionId: SessionId, tabs: SharedBrowserTabs }),
    'companion.tabDraft': z.object({ id: z.string().uuid(), cwd: AbsolutePath, origin: z.string(), mode: TabMode }).nullable(),
    /** The companion asked to show a session (its status bar item): select it and bring the window forward. */
    'companion.reveal': z.object({ sessionId: z.string() }),
    /** A session's catch-up was made, refreshed or cleared (null: a new message or turn started). */
    'catchup.changed': z.object({ sessionId: z.string(), catchUp: CatchUp.nullable() }),
    /** Settings › Remote changed: listening, devices, connections, pairing. */
    'remote.changed': RemoteStatus,
    /**
     * A prompt or an answer to a permission prompt came from a paired device, for its label in the conversation and
     * the sidebar's last action. `device` is its name (kept for older callers), `deviceId` the device itself; `answer`
     * is set for an answer (`requestId` set): the tool it was about and whether it was allowed.
     */
    'remote.fromDevice': z.object({
      sessionId: z.string(),
      messageUuid: z.string().nullable(),
      requestId: z.string().nullable(),
      device: z.string(),
      deviceId: z.string(),
      answer: z.object({ toolName: z.string(), allowed: z.boolean() }).nullable().default(null),
    }),
    /** Paired computers: their connections and pairing. */
    'computers.changed': ComputersStatus,
    /** A paired computer sent other project icons: read `computers.icons` again. */
    'computers.iconsChanged': z.object({}),
    /** An event from a connected computer (`sessions.changed`, `transcript.updated`, `session.stream`, …). */
    'computers.event': ComputerEvent,
    /** A project's memory or instruction files changed (`root` null: the personal folder): list them again. */
    'memory.changed': z.object({ root: z.string().nullable() }),
    /** A session's mods surface changed: supported, attached, what mods replace, prompt screening. */
    'mods.state': ModsSurfaceState,
    /** A mod's toast (the last 20 per session are kept). */
    'mods.toast': ModToast,
    /** A session's statuses, one per mod, whenever one changes. */
    'mods.statuses': z.object({ sessionId: z.string(), statuses: z.array(ModStatus) }),
    'mods.log': ModLog,
    /** Draw these instances again (all of them when `instances` is null). */
    'mods.invalidate': z.object({ sessionId: z.string(), instances: z.array(ModInstance).nullable() }),
    'mods.panes': z.object({ sessionId: z.string(), roster: ModPaneRoster }),
    /** A mod scrolled a band or pane. */
    'mods.scroll': z.object({ sessionId: z.string(), component: ModSite, instanceId: z.string(), offset: z.number().int(), followEnd: z.boolean() }),
    /** A mod moved the focus ring to one of its elements. */
    'mods.focus': z.object({ sessionId: z.string(), component: ModSite, instanceId: z.string(), plugin: z.string(), key: z.string() }),
    /** Claude Code asks a session's message box (answer with `mods.promptAnswer`; the window showing the session answers). */
    'mods.promptAsk': ModPromptAsk,
  },
} as const satisfies ContractShape;

export type Contract = typeof contract;
