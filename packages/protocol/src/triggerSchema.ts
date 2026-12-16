import { z } from 'zod';
import { AbsolutePath } from './absolutePath.ts';
import { Effort, PermissionMode, WorktreeBaseSchema } from './host.ts';
import { MAX_PROMPT_LENGTH } from './promptConstants.ts';
import { DEFAULT_STATE_LABELS, TRIGGER_DEFAULTS, TRIGGER_EVENTS_KEPT, TRIGGER_LIMITS } from './triggers.ts';

// Event triggers (#180): what is stored and sent. The rules (which issues are new, what starts, the state labels) are
// in `triggers.ts`, without zod, for the UI.

const Name = z.string().trim().min(1).max(200);
const LabelName = z.string().trim().min(1).max(50);

/** A GitHub login, or `@me` for the account gh is signed in with. */
const Login = z.string().trim().min(1).max(100).regex(/^(@me|[A-Za-z0-9-]+(\[bot\])?)$/, 'Pick a GitHub login');

/**
 * Where a trigger looks for work. `ci`: failed workflow runs on a branch (null: the repository's default branch), of
 * some workflows (empty: all of them). `issues`: open issues with a label, assigned to someone (`@me`: the account gh
 * is signed in with), or both; at least one of the two is set. `reviews`: open pull requests that ask someone for a
 * review (`@me` by default), with a label, or both; a review request again after a review is a new event.
 */
export const TriggerSource = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('ci'),
      branch: z.string().trim().min(1).max(250).nullable().default(TRIGGER_DEFAULTS.source.branch),
      workflows: z.array(z.string().trim().min(1).max(200)).max(50).default([...TRIGGER_DEFAULTS.source.workflows]),
    }),
    z.object({
      kind: z.literal('issues'),
      label: LabelName.nullable().default(TRIGGER_DEFAULTS.source.label),
      assignee: Login.nullable().default(TRIGGER_DEFAULTS.source.assignee),
      /** Only issues opened by the repository's owners, members and collaborators. */
      collaboratorsOnly: z.boolean().default(TRIGGER_DEFAULTS.source.collaboratorsOnly),
    }),
    z.object({
      kind: z.literal('reviews'),
      label: LabelName.nullable().default(TRIGGER_DEFAULTS.source.label),
      /** Whose review the pull request asks for; a request to one of their teams counts too. */
      reviewer: Login.nullable().default(TRIGGER_DEFAULTS.source.reviewer),
      /** Only pull requests opened by the repository's owners, members and collaborators. */
      collaboratorsOnly: z.boolean().default(TRIGGER_DEFAULTS.source.collaboratorsOnly),
    }),
  ])
  .superRefine((source, ctx) => {
    if (source.kind === 'issues' && !source.label && !source.assignee) ctx.addIssue({ code: 'custom', message: 'Pick a label, an assignee, or both.' });
    if (source.kind === 'reviews' && !source.label && !source.reviewer) ctx.addIssue({ code: 'custom', message: 'Pick a reviewer, a label, or both.' });
  });
export type TriggerSource = z.infer<typeof TriggerSource>;

/**
 * What a triggered session starts with: New session's choices, like a queued item's. Never bypass permissions: a
 * trigger starts work from text other people wrote, while nobody watches.
 */
export const TriggerDraft = z.object({
  profileId: z.string().min(1).max(100).nullable().default(TRIGGER_DEFAULTS.draft.profileId),
  model: z.string().max(200).nullable().default(TRIGGER_DEFAULTS.draft.model),
  effort: Effort.nullable().default(TRIGGER_DEFAULTS.draft.effort),
  permissionMode: PermissionMode.exclude(['bypassPermissions']).default(TRIGGER_DEFAULTS.draft.permissionMode),
  workspace: z.enum(['current', 'worktree']).default(TRIGGER_DEFAULTS.draft.workspace),
  baseRef: WorktreeBaseSchema.default(TRIGGER_DEFAULTS.draft.baseRef),
});
export type TriggerDraft = z.infer<typeof TriggerDraft>;

/**
 * What a trigger starts for each event: a session with its draft, or a run of one of the project's pipelines with the
 * event as its task (#185). A trigger saved before pipelines could start reads as a session.
 */
export const TriggerStart = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session') }),
  z.object({
    kind: z.literal('pipeline'),
    pipelineId: z.string().min(1).max(100),
    /** Run without stopping for you: approve plans, start steps that wait for you, answer Claude's questions with "decide". */
    unattended: z.boolean().default(false),
    /** Push commits, pushes and opens the pull request without waiting for you. Merging stays with you. */
    autoPush: z.boolean().default(false),
  }),
]);
export type TriggerStart = z.infer<typeof TriggerStart>;

/** The second label a trigger keeps on an issue, saying where the work is. Off unless turned on. */
export const StateLabels = z.object({
  on: z.boolean().default(false),
  working: LabelName.default(DEFAULT_STATE_LABELS.working),
  needsInput: LabelName.default(DEFAULT_STATE_LABELS.needsInput),
  prOpen: LabelName.default(DEFAULT_STATE_LABELS.prOpen),
  /** A pull request's label once its review session is done (reviews triggers). */
  reviewed: LabelName.default(DEFAULT_STATE_LABELS.reviewed),
  failed: LabelName.default(DEFAULT_STATE_LABELS.failed),
});
export type StateLabels = z.infer<typeof StateLabels>;

/** A trigger's own choice for what came in while it was off (`Trigger.afterPause`). */
export const TriggerAfterPause = z.enum(['default', 'start', 'skip']);
export type TriggerAfterPause = z.infer<typeof TriggerAfterPause>;

/** A window of the week in which triggers check and start. Days: 0 Sunday to 6 Saturday; times `HH:MM`, local. */
export const ActiveHours = z.object({
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});
export type ActiveHours = z.infer<typeof ActiveHours>;

/** A trigger: starts a session in its project when its source has a new event. */
export const Trigger = z.object({
  id: z.string().min(1).max(100),
  /** The project it belongs to: its folder, where sessions start (or the worktrees they get). */
  projectRoot: AbsolutePath,
  name: Name,
  source: TriggerSource,
  /** The instruction (a pipeline's task); `{{event.title}}` and the other fields are filled in for each event. */
  prompt: z.string().trim().min(1).max(MAX_PROMPT_LENGTH),
  /** A session, or a pipeline run. */
  start: TriggerStart.default({ kind: 'session' }),
  /** What a session starts with. A pipeline's steps set their own; only the profile is used for a run. */
  draft: TriggerDraft.default(TriggerDraft.parse({})),
  /** How many of its sessions (or runs) may be busy at once. Always 1 for sessions in the project's folder (`effectiveMaxAtOnce`). */
  maxAtOnce: z.number().int().min(TRIGGER_LIMITS.atOnce.min).max(TRIGGER_LIMITS.atOnce.max).default(TRIGGER_DEFAULTS.maxAtOnce),
  /**
   * What happens to events that don't fit under `maxAtOnce`. `list`: they wait, up to `maxWaiting` (0: skipped and
   * marked as seen). `none`: they are not recorded, so the next check finds them again if they still match, oldest
   * first. Triggers saved before this read as `list`; a new trigger gets `TriggerSettings.newTriggers.waiting`.
   */
  waiting: z.enum(['list', 'none']).default(TRIGGER_DEFAULTS.waiting),
  /** How many events may wait for a slot (`waiting: 'list'`); beyond that they are skipped. */
  maxWaiting: z.number().int().min(TRIGGER_LIMITS.waiting.min).max(TRIGGER_LIMITS.waiting.max).default(TRIGGER_DEFAULTS.maxWaiting),
  /**
   * Which trigger goes first when something is short (the cap over all triggers, starts per day, the usage guard,
   * gh's rate limit, the order after turning on again): High, then Normal, then Low, then the project order in
   * Triggers settings, then oldest first. Travels with the trigger.
   */
  priority: z.enum(['high', 'normal', 'low']).default(TRIGGER_DEFAULTS.priority),
  /**
   * Its own window of the week: it checks and starts only inside it, and Triggers settings' active hours don't apply to
   * it. Null: Triggers settings' active hours, if any, else any time.
   */
  activeHours: ActiveHours.nullable().default(null),
  /** How often its source is checked, in minutes. Due on the clock: every 5 minutes is :00, :05, :10… */
  intervalMinutes: z.number().int().min(TRIGGER_LIMITS.interval.min).max(TRIGGER_LIMITS.interval.max).default(TRIGGER_DEFAULTS.intervalMinutes),
  stateLabels: StateLabels.default(StateLabels.parse({})),
  /** Assign the issue to you when its work is picked up; issues that already have an assignee are skipped. */
  assignOnPickUp: z.boolean().default(false),
  /**
   * Move what it started to Done once it finishes: a session whose turn ended without an error, or a pipeline run that
   * is done. It stays out of To review, and out of the focus limit's count. One stopped or failed stays for you.
   */
  doneWhenFinished: z.boolean().default(false),
  /**
   * The trigger this one was duplicated from, and when it was made or last synced from it (Duplicate to…, Sync
   * from…). A trigger with copies shows them. `fieldsHash` is `copiedFieldsHash` of the original's fields the copy was
   * made or synced from: a copy whose original's hash differs is behind. A copy without one (made before it was kept)
   * is behind when its original changed after `at`.
   */
  copiedFrom: z.object({ triggerId: z.string().min(1).max(100), at: z.number(), fieldsHash: z.string().max(100).optional() }).nullable().default(null),
  paused: z.boolean().default(false),
  /**
   * What happens with what came in while it was off (its own pause, its project's or all triggers' switch, a time off
   * ending by itself) when it runs again. `start`: it starts, oldest first; `skip`: it is marked as seen. Either is
   * followed whatever the turn-on asked. `default`: the turn-on's choice, else Triggers settings' `whenOnAgain`.
   */
  afterPause: TriggerAfterPause.default(TRIGGER_DEFAULTS.afterPause),
  /**
   * Watch only: a dry run. It checks and matches as usual, and records each match it would start as a `watched` event
   * (marked as seen), but starts, queues and labels nothing, and counts towards no limit. Turned off, what it already
   * recorded stays seen: only what comes in after starts. Not in a version, and not copied by Duplicate to… or Sync
   * from…, like the switch: a restore never turns a dry run into real starts.
   */
  watchOnly: z.boolean().default(false),
  /** Why Seshboard paused it ("gh is signed out"); null when you paused it, or it runs. */
  pausedReason: z.string().max(300).nullable().default(null),
  /** Checks that failed in a row; five pause it. */
  failures: z.number().int().min(0).default(0),
  /** What the last check that failed said, while it keeps failing. */
  lastError: z.string().max(300).nullable().default(null),
  /** A rate limit stops its checks until then. */
  blockedUntil: z.number().nullable().default(null),
  lastCheckedAt: z.number().nullable().default(null),
  /** When the first check marked what was there as seen; null until it has (a new or resumed trigger). */
  seededAt: z.number().nullable().default(null),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type Trigger = z.infer<typeof Trigger>;
export type TriggerInput = z.input<typeof Trigger>;

/** What `triggers.save` takes: a trigger without what Seshboard keeps about its checks. */
export const TriggerSave = Trigger.omit({
  createdAt: true,
  updatedAt: true,
  pausedReason: true,
  failures: true,
  lastError: true,
  blockedUntil: true,
  lastCheckedAt: true,
  seededAt: true,
}).extend({
  id: z.string().min(1).max(100).optional(),
  /** Left out: a new trigger gets the default from Triggers settings, a changed one keeps its own. */
  waiting: z.enum(['list', 'none']).optional(),
  /** Left out: a new trigger has none, a changed one keeps its own. */
  activeHours: ActiveHours.nullable()
    .optional()
    .describe(
      'Only check and start in this window of the week, local time: days 0 (Sunday) to 6 (Saturday), from and to as "HH:MM". A window that ends before it starts runs past midnight (22:00 to 06:00); 00:00 to 00:00 is the whole day (another from equal to to is refused). null: any time (or Triggers settings\' active hours). Leave out to keep what it has.',
    ),
  /** Left out: a new trigger is Normal, a changed one keeps its own. */
  priority: z
    .enum(['high', 'normal', 'low'])
    .optional()
    .describe('Which trigger goes first when slots or starts are short: "high", "normal" (a new trigger\'s) or "low". Leave out to keep what it has.'),
  /** Left out: a new trigger is no copy, a changed one keeps its own. */
  copiedFrom: z.object({ triggerId: z.string().min(1).max(100), at: z.number(), fieldsHash: z.string().max(100).optional() }).nullable().optional(),
  /** Left out: a new trigger gets `default`, a changed one keeps its own. */
  afterPause: TriggerAfterPause.optional().describe(
    'What happens with what came in while it was off (paused, or its switches off): "start" starts it, oldest first; "skip" marks it as seen; "default" (a new trigger\'s) does what the turn-on or Triggers settings say. Leave out to keep what it has.',
  ),
  /** Left out: a new trigger runs for real, a changed one keeps its own. */
  watchOnly: z
    .boolean()
    .optional()
    .describe('Watch only, a dry run: true checks and records each match it would start ("Would start") but starts nothing, writes nothing to GitHub and counts towards no limit. false runs it for real: what it already saw stays seen, only what comes in after starts. A new trigger runs for real. Leave out to keep what it has.'),
});
export type TriggerSave = z.input<typeof TriggerSave>;

/**
 * What happened to an event. `waiting`: for a slot under `maxAtOnce`. `started`: a session works on it. `queued`: the
 * focus limit or a usage limit held it, so it went to the queue as an item that starts by itself. `skipped`: not
 * started, with the reason (Start anyway). `watched`: a Watch only trigger would have started it, and didn't. `replaced`: a newer failure of the same workflow took its place. `failed`: its
 * session couldn't start (its worktree couldn't be made, the process didn't start), with git's or Claude Code's reason:
 * the trigger's next check tries again, up to `TRIGGER_START_TRIES` times in all (`startTries`), then it stays failed
 * (Start anyway).
 */
export const TriggerEventStatus = z.enum(['waiting', 'started', 'queued', 'skipped', 'replaced', 'failed', 'watched']);
export type TriggerEventStatus = z.infer<typeof TriggerEventStatus>;

/** How many times a trigger tries to start an event whose start failed, before it stays failed. */
export const TRIGGER_START_TRIES = 3;

/** How long an event's reason may be. */
export const TRIGGER_REASON_MAX = 300;

/** What an event is: a failed run, an issue, or a pull request that asks for a review. */
export const TriggerEventKind = z.enum(['ci', 'issue', 'pr']);
export type TriggerEventKind = z.infer<typeof TriggerEventKind>;

/** One event of a trigger: a failed run, an issue that newly matched, or a pull request that asks for a review. */
export const TriggerEvent = z.object({
  id: z.string().min(1).max(100),
  triggerId: z.string().min(1).max(100),
  /** What it is told apart by: the workflow and commit of a run, the number of an issue or pull request. */
  key: z.string().min(1).max(300),
  kind: TriggerEventKind,
  /** The run's title (its commit's first line), the issue's or the pull request's. */
  title: z.string().max(500),
  url: z.string().max(1000),
  /** What `{{event.<field>}}` fills in: `number`, `workflow`, `branch`, `commit`, `run`, `author`, `labels`, … */
  fields: z.record(z.string(), z.string().max(2000)).default({}),
  status: TriggerEventStatus,
  /** Why it was skipped, held or failed, in a few words. */
  reason: z.string().max(TRIGGER_REASON_MAX).nullable().default(null),
  /** How many of its starts failed (`failed`), also when one worked since; the item matching again counts from 0. */
  startTries: z.number().int().min(0).default(0),
  sessionId: z.string().max(200).nullable().default(null),
  /** The pipeline run that works on it, for a trigger that starts a pipeline. */
  runId: z.string().max(200).nullable().default(null),
  /** The queued item it became (`queued`). */
  itemId: z.string().max(100).nullable().default(null),
  /** The state label Seshboard last put on the issue; null before it did, or with state labels off. */
  label: z.string().max(50).nullable().default(null),
  /** Who has the issue now, when it was assigned to someone else while its session works. */
  reassignedTo: z.string().max(100).nullable().default(null),
  /** When Seshboard moved its session (or run) to Done (`doneWhenFinished`); it does that once. */
  doneAt: z.number().nullable().default(null),
  createdAt: z.number(),
  startedAt: z.number().nullable().default(null),
});
export type TriggerEvent = z.infer<typeof TriggerEvent>;

/** A session (or a pipeline's run row) a trigger started: the bolt on its row, and the line in its header. */
export const TriggerSession = z.object({
  /** The session, or the run's id for a pipeline run. */
  sessionId: z.string(),
  triggerId: z.string(),
  eventId: z.string(),
  /** The trigger's name when it started, kept for a trigger deleted since. */
  triggerName: z.string(),
  kind: TriggerEventKind,
  /** "CI #4512", "#212" or "PR #88". */
  ref: z.string(),
  url: z.string(),
  at: z.number(),
});
export type TriggerSession = z.infer<typeof TriggerSession>;

/** How many days `triggers.outcome` looks back when it isn't told. */
export const TRIGGER_OUTCOME_DAYS = 30;

/**
 * What a trigger's starts cost and what came of them over the last `days`: its sessions and pipeline runs, each
 * counted once by where it ended. `usd` is what their tokens would cost at API prices (Usage's estimate), `partial`
 * when a model without a known price was left out. A start that failed counts under `failed`.
 */
export const TriggerOutcome = z.object({
  days: z.number().int(),
  usd: z.number().min(0),
  partial: z.boolean(),
  /** Its pull request merged. */
  merged: z.number().int().min(0),
  /** Moved to Done, without a merged pull request. */
  done: z.number().int().min(0),
  /** Still going, waiting for you, or finished but not Done (an open pull request counts here). */
  open: z.number().int().min(0),
  /** Its start failed, its session ended in an error, or its run stopped. */
  failed: z.number().int().min(0),
});
export type TriggerOutcome = z.infer<typeof TriggerOutcome>;

/** What the editor shows about the project's repository: who gh is, the default branch, the workflows. */
export const TriggerRepoInfo = z.object({
  /** `owner/name`; null when the project has no remote on GitHub. */
  repo: z.string().nullable(),
  /** The account gh is signed in with; null when it isn't (or gh is missing). */
  login: z.string().nullable(),
  defaultBranch: z.string().nullable(),
  workflows: z.array(z.string()),
  /** The repository's labels, for Duplicate to… (a label the trigger uses may not exist there). */
  labels: z.array(z.string()).default([]),
  /** Whether gh read the workflows: false when it couldn't (an empty list then says nothing). Left out by older engines. */
  workflowsRead: z.boolean().optional(),
  /** Whether the workflows are all of them: false when the list reached its limit, so a name not in it may still exist. */
  workflowsComplete: z.boolean().optional(),
  /** Whether gh read the labels: false when it couldn't, or timed out (an empty list then says nothing). */
  labelsRead: z.boolean().optional(),
  /** Whether the labels are all of them: false when the list reached its limit, so a label not in it may still exist. */
  labelsComplete: z.boolean().optional(),
  /** People who can push; null when gh can't tell (you can't see them). */
  collaborators: z.number().int().nullable(),
  /** Why the rest is missing, in words; null when gh answered. */
  problem: z.string().nullable(),
});
export type TriggerRepoInfo = z.infer<typeof TriggerRepoInfo>;

/** How gh is doing for triggers: who it is signed in as and what is left of the rate limit. */
export const TriggerGhHealth = z.object({
  /** `ok`: signed in. `signed-out` and `missing` pause triggers; `offline` and `failed` say nothing about the account. */
  state: z.enum(['ok', 'signed-out', 'missing', 'offline', 'failed']),
  login: z.string().nullable(),
  /** The tighter of GitHub's core and GraphQL limits (what triggers use); null when gh couldn't say. */
  rateLimit: z.object({ limit: z.number(), remaining: z.number(), resetsAt: z.number() }).nullable(),
  /** gh's own words when `state` isn't `ok`. */
  message: z.string().nullable(),
  /** When the engine asked gh (ms); an answer is kept for a few minutes. */
  at: z.number(),
});
export type TriggerGhHealth = z.infer<typeof TriggerGhHealth>;

/** What main's notifier hears: a session started, an issue picked up (it waits for a slot), or a trigger paused. */
export const TriggerNotice = z.object({
  kind: z.enum(['started', 'pickedUp', 'paused']),
  triggerId: z.string(),
  triggerName: z.string(),
  /** The trigger's project: a click on the notification opens its Triggers tab. */
  projectRoot: z.string(),
  projectName: z.string(),
  /** The event's kind, for the wording; null for a pause. */
  eventKind: TriggerEventKind.nullable(),
  /** "main", for a CI failure. */
  branch: z.string().nullable(),
  /** "CI #4512", "#212" or "PR #88". */
  ref: z.string().nullable(),
  /** The session's title. */
  title: z.string().nullable(),
  /** The session, or the run's id for a pipeline run. */
  sessionId: z.string().nullable(),
  /** Why it paused. */
  reason: z.string().nullable(),
});
export type TriggerNotice = z.infer<typeof TriggerNotice>;


// --- Switches and Triggers settings (the Triggers view) ----------------------------------------------------------

/**
 * An on/off switch that can be off for a while. A trigger runs only when the global switch, its project's switch and
 * its own (`paused`) are all on. Off means: no checks, no starts; what already runs keeps going, waiting events stay.
 * Kept per computer, never synced: the watcher runs on this computer only.
 */
export const AutomationSwitch = z.object({
  on: z.boolean().default(true),
  /** When it went off; null while on. "Were off for 3 hours", and where what came in meanwhile starts. */
  offSince: z.number().nullable().default(null),
  /** Off until then, when it goes on by itself; null: until you turn it on. Only while off. */
  offUntil: z.number().nullable().default(null),
});
export type AutomationSwitch = z.infer<typeof AutomationSwitch>;

/**
 * What happens with what came in while triggers were off (or one trigger was paused), when they go on again, for the
 * triggers whose `afterPause` is `default` (the others follow their own). `start`: oldest first, within each trigger's
 * limits, each item looked at again first. `skip`: marked as seen. `ask`: the UI asks; where nobody can answer (a
 * timed off ending, the phone, the tray, an agent, an import) it starts: nothing is skipped unless someone asked.
 */
export const TurnOnChoice = z.enum(['ask', 'start', 'skip']);
export type TurnOnChoice = z.infer<typeof TurnOnChoice>;

/** A project's triggers switch, for a project that has one set. */
export const ProjectTriggerSwitch = z.object({ root: AbsolutePath, switch: AutomationSwitch });
export type ProjectTriggerSwitch = z.infer<typeof ProjectTriggerSwitch>;

/** Triggers settings: the global switch, the limits over all triggers, and what a new trigger starts with. */
export const TriggerSettings = z.object({
  /** All triggers. */
  switch: AutomationSwitch.default(AutomationSwitch.parse({})),
  /** When triggers go on again (the global or a project switch, or one trigger's Resume). */
  whenOnAgain: TurnOnChoice.default('start'),
  /** Most sessions or runs all triggers may have busy at once; null: no cap. Each trigger's own `maxAtOnce` still holds. */
  maxAtOnce: z.number().int().min(1).max(50).nullable().default(null),
  /**
   * Slots of `maxAtOnce` kept for High triggers: Normal and Low share the rest, High can use them all. Part of the
   * cap, never on top of it; ignored without a cap, and at most the cap less one (Normal and Low always keep a slot).
   */
  highSlots: z.number().int().min(0).max(50).default(0),
  /** The projects in priority order, by folder; projects not listed come after, in name order. Per computer. */
  projectOrder: z.array(AbsolutePath).max(1000).default([]),
  /** Most starts per day over all triggers (local day); null: no cap. */
  maxStartsPerDay: z.number().int().min(1).max(1000).nullable().default(null),
  /** Only check and start in this window; null: always. */
  activeHours: ActiveHours.nullable().default(null),
  /** No new starts above this share (percent) of the 5-hour or weekly limit of the trigger's account; null: off. */
  usageGuardPercent: z.number().int().min(1).max(100).nullable().default(null),
  /**
   * Fit with AI's default: the profile and model the helper runs on, a Claude Code profile only (another provider's,
   * or one that is gone, falls back to the built-in one); null: Claude Code's built-in profile with a small model. The
   * duplicate and sync dialogs can pick another Claude Code profile.
   */
  fitWithAi: z.object({ profileId: z.string().min(1).max(100).nullable().default(null), model: z.string().max(200).nullable().default(null) }).default({ profileId: null, model: null }),
  /** What a new trigger starts with. */
  newTriggers: z
    .object({
      waiting: z.enum(['list', 'none']).default('none'),
      maxWaiting: z.number().int().min(TRIGGER_LIMITS.waiting.min).max(TRIGGER_LIMITS.waiting.max).default(10),
      intervalMinutes: z.number().int().min(TRIGGER_LIMITS.interval.min).max(TRIGGER_LIMITS.interval.max).default(5),
      profileId: z.string().min(1).max(100).nullable().default(null),
      model: z.string().max(200).nullable().default(null),
      workspace: z.enum(['current', 'worktree']).default('worktree'),
      stateLabels: z.boolean().default(false),
      doneWhenFinished: z.boolean().default(false),
    })
    .default({ waiting: 'none', maxWaiting: 10, intervalMinutes: 5, profileId: null, model: null, workspace: 'worktree', stateLabels: false, doneWhenFinished: false }),
});
export type TriggerSettings = z.infer<typeof TriggerSettings>;

const withoutSwitch = TriggerSettings.omit({ switch: true });
/** A shape with its fields' defaults taken off, so a field left out stays out. */
const withoutDefaults = <S extends z.ZodRawShape>(shape: S) => Object.fromEntries(Object.entries(shape).map(([key, field]) => [key, field instanceof z.ZodDefault ? field.unwrap() : field])) as unknown as S;

/** A change to Triggers settings: only the fields given; in `newTriggers` too, only those given. */
export type TriggerSettingsChange = Omit<Partial<Omit<TriggerSettings, 'switch'>>, 'newTriggers'> & { newTriggers?: Partial<TriggerSettings['newTriggers']> };

/**
 * A change to Triggers settings: only the fields given, and nothing else, down into `newTriggers`.
 * `TriggerSettings.partial()` would fill every field left out with its default, so one saved field wiped the others
 * (a cap, the project order, what new triggers start with). At runtime the defaults are taken off first.
 */
export const TriggerSettingsChange = z
  .object({ ...withoutDefaults(withoutSwitch.shape), newTriggers: z.object(withoutDefaults(TriggerSettings.shape.newTriggers.unwrap().shape)).partial() })
  .partial() as unknown as z.ZodType<TriggerSettingsChange, TriggerSettingsChange>;

/** The furthest a timed off may reach: a week. */
export const OFF_UNTIL_MAX_MS = 7 * 86_400_000;

/**
 * When a timed off ends (`offUntil`): null or left out is until you turn it on; else later than now and at most a week
 * ahead, from any caller (a window, the tray, the phone, an agent).
 */
export const OffUntil = z
  .number()
  .nullable()
  .optional()
  .refine((at) => at == null || (Number.isFinite(at) && at > Date.now() && at <= Date.now() + OFF_UNTIL_MAX_MS), 'Pick a time between now and a week from now');

/** Which switch: all triggers, or one project's. */
export const TriggerSwitchScope = z.discriminatedUnion('kind', [z.object({ kind: z.literal('all') }), z.object({ kind: z.literal('project'), root: AbsolutePath })]);
export type TriggerSwitchScope = z.infer<typeof TriggerSwitchScope>;

/** What a look without starting found for the turn-on dialog: new items per kind, over the triggers that would run. */
export const TriggerLookResult = z.object({
  /** How long the switch was off, in ms; null when it was on. */
  offForMs: z.number().nullable(),
  issues: z.number().int().min(0),
  prs: z.number().int().min(0),
  runs: z.number().int().min(0),
  /** Events that were already waiting before it went off. */
  waiting: z.number().int().min(0),
  /**
   * Triggers among those that would run whose `afterPause` is `start` or `skip`: they follow their own choice, so the
   * counts above leave them out and the dialog's answer doesn't reach them. Always given by this engine.
   */
  ownChoice: z.number().int().min(0).optional(),
  /** False when a check failed or was rate limited, so the counts are a floor. */
  complete: z.boolean(),
});
export type TriggerLookResult = z.infer<typeof TriggerLookResult>;

/** Every trigger with its events (the last `TRIGGER_EVENTS_KEPT` each, and everything waiting) and sessions. */
export const TriggersState = z.object({
  /** Triggers settings, with the global switch. */
  settings: TriggerSettings,
  /** The projects whose triggers are switched off (a project not listed is on). */
  projectSwitches: z.array(ProjectTriggerSwitch),
  triggers: z.array(Trigger),
  events: z.array(TriggerEvent).max(TRIGGER_EVENTS_KEPT * 1000),
  sessions: z.array(TriggerSession),
});
export type TriggersState = z.infer<typeof TriggersState>;

// --- Duplicate to… and Sync from… (Fit with AI) -----------------------------------------------------------------

/**
 * What Fit with AI proposes for a trigger in another project: only the fields it rewrites. Checked against
 * `TriggerSave` and the target's repository info before it is returned; the UI shows a diff per field and saves
 * nothing by itself.
 */
export const TriggerFitProposal = z.object({
  name: Trigger.shape.name.optional(),
  prompt: Trigger.shape.prompt.optional(),
  source: TriggerSource.optional(),
  start: TriggerStart.optional(),
});
export type TriggerFitProposal = z.infer<typeof TriggerFitProposal>;

/**
 * A profile for Fit with AI's picker: Claude Code's, and another provider's whose driver answers one question with no
 * tools (Copilot's). Another provider's profile is listed with `unavailable`, saying why it can't run it.
 */
export const TriggerFitProfile = z.object({
  profileId: z.string(),
  name: z.string(),
  provider: z.string(),
  /** The model it uses when none is picked; null: the provider's own default. */
  defaultModel: z.string().nullable(),
  /** Models it offers in the picker. */
  models: z.array(z.string()),
  /** Why Fit with AI can't run on it (a provider that can't turn its tools off); absent where it can. */
  unavailable: z.string().optional(),
});
export type TriggerFitProfile = z.infer<typeof TriggerFitProfile>;

// --- History (undo and earlier versions) -------------------------------------------------------------------------

/** Who made a version of a trigger: you (the app, the phone), an agent (MCP), device sync, an import, or a restore. */
export const TriggerVersionBy = z.enum(['you', 'agent', 'sync', 'import', 'restore']);
export type TriggerVersionBy = z.infer<typeof TriggerVersionBy>;

/**
 * One saved version of a trigger: what it was right after a save (the last `TRIGGER_VERSIONS_KEPT` per trigger).
 * Switch changes and checks make no version. Kept on this computer with the trigger, in backup, never synced.
 */
export const TriggerVersion = z.object({
  id: z.string().min(1).max(100),
  triggerId: z.string().min(1).max(100),
  at: z.number(),
  by: TriggerVersionBy,
  /** The trigger as it was saved, without what Seshboard keeps about its checks. */
  trigger: TriggerSave,
});
export type TriggerVersion = z.infer<typeof TriggerVersion>;
