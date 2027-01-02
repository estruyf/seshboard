import { CHAT_STYLES, MAX_CANVAS_NAME } from './companionChat.ts';
import { COMPANION_BODIES, COMPANION_COLOR_NAMES, type CompanionColor } from './companionFaces.ts';
import { z } from 'zod';
import { CanvasSendChoice, CanvasSendQuestion } from './canvases.ts';
import { isProviderFeature, OPTIONAL_PROVIDERS } from './providerConstants.ts';
import type { ContractShape } from './rpc.ts';
import { CompanionStatus } from './companion.ts';
import { ActivityDay, RemoteActivityEntry } from './activity.ts';
import { CatchUp } from './catchUp.ts';
import { AGENT_LEVELS, AGENT_MODE_CAPS } from './agentPolicy.ts';
import { COMPUTER_ACCESS } from './computerConstants.ts';
import { AGENT_MESSAGE_APPROVALS } from './agentMessage.ts';
import { ChangedFile, CheckLog, GitSyncAction, PrChecks, PrDraft, PrProgress, SeenCheckout, WorktreeStatus } from './git.ts';
import { ClonePlan, CloneProgress } from './clone.ts';
import { ApiRetry, ApprovalCard, ApprovalChoice, AutoTierSchema, BackgroundTask, Effort, ElicitationCard, ImageAttachment, LiveStepSchema, MidTurnReply, ModelOption, PermissionDecision, PermissionMode, QueuedMessage, SendMode, SlashCommand, StreamDelta, WorktreeBaseSchema } from './host.ts';
import { Pipeline, PipelineRun, PipelineRunStep, PushPreview } from './pipelineSchema.ts';
import { ProfileColor } from './profiles.ts';
import { MAX_WORKER_TITLE } from './orchestrator.ts';
import { MAX_COMPANION_NAME } from './companions.ts';
import { NOTE_FILE_MAX } from './companionNotes.ts';
import { MAX_SUGGESTION } from './companionLook.ts';
import { MAX_CHOICE, MAX_CHOICE_DETAIL, MAX_CHOICES, MAX_OWN_ANSWER, MAX_QUESTION, MAX_QUESTION_CONTEXT, QUESTION_ACTIONS } from './companionQuestion.ts';
import { CompanionSummary } from './companionSummary.ts';
import { SESSION_NOTE_MAX } from './sessionNote.ts';
import { ProjectIcon } from './sessions.ts';
import { MAX_PROMPT_LENGTH } from './promptConstants.ts';
import { MAX_SIDE_QUESTION_LENGTH } from './sideQuestionConstants.ts';
import { AskEvent, AskThreadList } from './sideQuestions.ts';
import { COLOR_PATTERN } from './color.ts';
import { ActiveHours, AutomationSwitch } from './triggerSchema.ts';
import { TERMINAL_SIZE, TerminalInfo as LocalTerminalInfo, TerminalKind } from './terminal.ts';
import { THEME_NAME_MAX, THEME_TOKENS } from './themeFormat.ts';
import { CanvasIcon, CanvasState } from './canvases.ts';
import { PAGE_KEYS, REMOTE_ATTACHMENT_BYTES, REMOTE_CANVAS_BODY_CHARS, REMOTE_CANVAS_UPLOAD_CHARS, REMOTE_CHANGED_FILES, REMOTE_DEVICE_NAME_MAX, REMOTE_FILE_PATHS, REMOTE_GREP_LIMIT, REMOTE_IMAGE_BYTES, REMOTE_MAX_FILES, REMOTE_MAX_IMAGES } from './remoteConstants.ts';
import { RemoteLimitStanding } from './usageLimit.ts';
import { RepoPages, WorktreePullRequest } from './worktrees.ts';
import { UsageBreakdown, UsageGroup, UsagePeriod, UsageRow, UsageSnapshot, WindowCost } from './usage.ts';

/**
 * Remote's contracts: what a paired phone may ask the engine, and the one request of a phone that is pairing. They
 * are their own contracts, not the app's: a new method in `contract.ts` never becomes reachable from a phone by
 * accident. Each result is a smaller remote type, without what a phone has no use for (other profiles' paths,
 * settings, the environment). See docs/remote-access.md.
 */

const SessionId = z.string().min(1).max(200);
/** A file's path in an answer to `files.list`, `files.search` and `files.grep`: as long as `files.resolve` takes one. */
const BrowsedPath = z.string().max(4096);
const Prompt = z.string().trim().min(1).max(MAX_PROMPT_LENGTH);
/** A project as the phone knows it: an opaque id, never its path. */
const ProjectId = z.string().regex(/^[a-f0-9]{16}$/);
const ProfileId = z.string().min(1).max(100);
/** The name a phone gives itself while pairing ("Elio's iPhone"). */
export const DeviceName = z.string().trim().min(1).max(REMOTE_DEVICE_NAME_MAX);

/**
 * The session on the calling computer whose agent makes a call (#419): the policy for agents applies, and the session
 * it starts says it was started by that one. The computer is the calling device itself, so it isn't sent.
 */
export const RemoteAgentOrigin = z.object({
  sessionId: SessionId,
  title: z.string().max(200),
  /** The asking session is a companion (#424, message_companion): its message is written as a companion's handing over work. */
  companion: z.boolean().optional(),
});
export type RemoteAgentOrigin = z.infer<typeof RemoteAgentOrigin>;

/** A session's agent link as a phone sees it (#419 phase 3): the other session, its computer, paused, which way. */
export const RemoteAgentLink = z.object({
  sessionId: SessionId.nullable(),
  title: z.string().max(200),
  computer: z.string().max(200).nullable(),
  paused: z.boolean(),
  direction: z.enum(['both', 'in', 'out']),
});
export type RemoteAgentLink = z.infer<typeof RemoteAgentLink>;

/** What agents on a paired computer may do on this one, as Settings › Remote › Paired devices sets it (`AgentPolicy`). */
export const AgentPolicySchema = z.object({
  level: z.enum(AGENT_LEVELS),
  projects: z.union([z.literal('all'), z.array(ProjectId).max(500)]),
  modeCap: z.enum(AGENT_MODE_CAPS),
  /** Companions here take work from that computer's agents (`AgentPolicy.companionWork`); left out by an older Seshboard: off. */
  companionWork: z.boolean().optional(),
  /** Sessions here take your approvals passed on by that computer's agents (`AgentPolicy.relayApprovals`); left out by an older Seshboard: off. */
  relayApprovals: z.boolean().optional(),
});

/** What agents on the calling computer may do on this one, with whether agents across computers are on here at all. */
export const RemoteAgentPolicy = AgentPolicySchema.extend({ enabled: z.boolean() });
export type RemoteAgentPolicy = z.infer<typeof RemoteAgentPolicy>;

/** A session `sessions.find` found: its catch-up's first line says what it did. */
export const RemoteFoundSession = z.object({ id: z.string(), title: z.string(), updatedAt: z.number(), did: z.string().nullable() });
export type RemoteFoundSession = z.infer<typeof RemoteFoundSession>;

/** A Claude profile as a session row shows it: its colour and name. */
export const RemoteSessionProfile = z.object({ id: z.string(), name: z.string(), color: ProfileColor });
export type RemoteSessionProfile = z.infer<typeof RemoteSessionProfile>;

/** Which trigger started a session or a run (`triggerOrigin.ts`); one this version can't read is left out, not the session. */
export const RemoteTriggerOriginSchema = z
  .object({ name: z.string().max(200), kind: z.enum(['ci', 'issue', 'pr']), ref: z.string().max(100), url: z.string().max(2_000), at: z.number() })
  .optional()
  .catch(undefined);

export const RemoteSession = z.object({
  id: z.string(),
  title: z.string(),
  projectId: ProjectId,
  projectName: z.string(),
  branch: z.string().nullable(),
  status: CompanionStatus,
  updatedAt: z.number(),
  /**
   * When its turn began (Claude Code's registry: when it went busy), which the Working section orders by: the last
   * write moves all the time. Null when not known; left out by a Seshboard from before phones ordered by it.
   */
  workingSince: z.number().nullable().optional(),
  /** Finished since you last looked, on any device: the title shows in bold. */
  unread: z.boolean(),
  pinned: z.boolean(),
  /**
   * Another provider runs it (GitHub Copilot): Claude Code's model, effort and mode chips and Ask about this session
   * don't apply. Null or left out: Claude Code.
   */
  provider: z.enum(OPTIONAL_PROVIDERS).nullable().optional(),
  /**
   * Its provider can't continue it here (OpenAI Codex, read-only for now): the phone shows the command that continues it
   * in the provider's own CLI in place of the message box. Left out: it can be sent to.
   */
  readOnly: z.object({ resumeCommand: z.string() }).optional(),
  /** While it runs in Seshboard: its model, effort and permission mode, for the chips in the message box. */
  model: z.string().nullable(),
  /** Null: the model's own. Left out by a Seshboard from before a phone could change it. */
  effort: Effort.nullable().optional(),
  permissionMode: PermissionMode.nullable(),
  /** The Claude profile (login) it runs with; null while there is only one profile (the app shows none then), or not known. */
  profile: RemoteSessionProfile.nullable(),
  /**
   * Auto picked the model it started on, until you change the model: what it picked (null: picking failed, the default
   * model), or `choosing` while it still picks. Null without Auto; left out by a Seshboard from before phones knew it.
   */
  auto: z.object({ picked: AutoTierSchema.nullable(), choosing: z.boolean() }).nullable().optional(),
  /**
   * What it keeps running after its turn (a shell command, an agent, a workflow), while it runs in Seshboard; each
   * can be stopped with `session.stopTask`. Left out by a Seshboard from before phones knew them.
   */
  background: z.array(BackgroundTask).optional(),
  /** Claude Code is retrying a failed API call; the line under the conversation says so. Left out when it isn't, and by a Seshboard from before phones knew it. */
  apiRetry: ApiRetry.optional(),
  /** Only what the job card needs to explain a delay. */
  usageLimit: z.object({ resetsAt: z.number().nullable() }).optional(),
  queueHold: z.enum(['stopped', 'error', 'saved']).optional(),
  compacting: z.boolean().optional(),
  waitLine: z.string().max(200).optional(),
  /**
   * Claude Code's guess at your next message after its turn ("go"): the box offers it as a chip that sends it. Left
   * out when there is none, and by a Seshboard from before phones knew it.
   */
  suggestion: z.string().optional(),
  /**
   * The call it is in now, while it runs (`liveStepOf`): what its live line says (`liveLine`), on a companion's job card.
   * Left out between calls, and by a Seshboard from before phones knew it.
   */
  step: LiveStepSchema.optional().catch(undefined),
  /**
   * The session or run row it sits under: a pipeline step's sub-session under the session the run started from, or
   * under its run (a run row's id, `RemoteRun.id`). Null on its own; left out by a Seshboard from before phones knew runs.
   */
  parentId: z.string().nullable().optional(),
  /**
   * The paired device (phone, browser or computer) that started it from afar, by its name there, or that of the
   * session it sits under; null when it was started on this computer itself. With `REMOTE_FEATURE_STARTED_BY`.
   */
  startedBy: z.string().max(200).nullable().optional(),
  /** The paired device that added it (or the session it sits under) to its own sessions, by its name there: shown before `startedBy`. Left out when none did. */
  assignedTo: z.string().max(200).optional().catch(undefined),
  /**
   * The companion there that started it (#424), by its id: a job, which turns unread when its turn ends. Null when none
   * did; left out by a Seshboard from before it said (a computer reading it then goes by its companions' `started`).
   */
  startedByCompanion: z.string().max(200).nullable().optional().catch(undefined),
  /** The trigger that started it (#180): the bolt on its row and "Started by …" under its header. Left out when none did. */
  trigger: RemoteTriggerOriginSchema,
  /**
   * The sessions it is linked with (#419 phase 3), whose agents may message it: "Linked with …" under its header.
   * `sessionId` when the other session is on this computer, so the phone can open it; `direction` from this session's
   * side. Left out when it has none.
   */
  agentLinks: z.array(RemoteAgentLink).max(20).optional(),
  /** Your note on it ("push after review"), as the sidebar shows it: one line, at most `SESSION_NOTE_MAX`. Left out when it has none, and by a Seshboard from before phones showed it. */
  note: z.string().max(SESSION_NOTE_MAX).optional().catch(undefined),
  /**
   * What it left behind in git or on GitHub (the sidebar's loose-ends marker), one line each ("3 files not committed").
   * Left out when nothing is left, and by a Seshboard from before phones showed it. A queued prompt or an unsent
   * message are the computer's own, so they are not here.
   */
  looseEnds: z.array(z.string().max(200)).max(10).optional().catch(undefined),
});
export type RemoteSession = z.infer<typeof RemoteSession>;

/** A pipeline as a phone knows it: its steps, without where it is saved (a project's folder). */
export const RemotePipeline = Pipeline.omit({ scope: true });
export type RemotePipeline = z.infer<typeof RemotePipeline>;

/** A pipeline run as a phone sees it: its project as an id and a name, never its folders or its profile's. */
export const RemoteRun = PipelineRun.omit({ pipeline: true, projectRoot: true, cwd: true, profileId: true }).extend({
  pipeline: RemotePipeline,
  projectId: ProjectId,
  projectName: z.string(),
  /** Its steps work in a worktree, not the project's folder. */
  worktree: z.boolean(),
  /** The trigger that started it (#185), as a session's. Left out when none did. */
  trigger: RemoteTriggerOriginSchema,
});
export type RemoteRun = z.infer<typeof RemoteRun>;

/** One round of one step, without the approved plan and the output of the actions that ran first. */
export const RemoteRunStep = PipelineRunStep.omit({ plan: true, actions: true });
export type RemoteRunStep = z.infer<typeof RemoteRunStep>;

/** A run with its steps, as the app's `PipelineRunState`. */
export const RemoteRunState = z.object({ run: RemoteRun, steps: z.array(RemoteRunStep) });
export type RemoteRunState = z.infer<typeof RemoteRunState>;

/**
 * Seshboard's approval card (`ApprovalCard`) as another device gets it, with `REMOTE_FEATURE_APPROVAL_CARDS`: the same
 * card without its draft, which only the editor on that computer reads. Every text is the engine's. A block's `text` is
 * null when it is too long for the list: `session.approvalText` sends it whole, and Allow waits for it. `kind` is any
 * word, so a newer computer's card still shows.
 */
export const RemoteApproval = z.object({
  kind: z.string().max(40),
  description: z.string().nullable(),
  allowLabel: z.string().max(40),
  lines: z.array(z.object({ text: z.string(), detail: z.string().nullable(), depth: z.number().int().min(0).max(3) })),
  /** `length`: how long the whole text is, so a device can tell that it has all of it. */
  blocks: z.array(z.object({ label: z.string(), length: z.number().int().min(0), text: z.string().nullable() })),
  options: z.array(z.object({ key: z.string(), label: z.string(), detail: z.string().nullable(), checked: z.boolean() })),
  choices: ApprovalCard.shape.choices,
  icon: ApprovalCard.shape.icon,
  /** It can be changed first in an editor, on the computer it runs on only. */
  editor: z.boolean(),
});
export type RemoteApproval = z.infer<typeof RemoteApproval>;

/** Something a session waits on you for that this device can't be shown: what, in Seshboard's words ("save a schedule"). */
export const RemoteWaiting = z.object({ requestId: z.string(), sessionId: z.string(), what: z.string(), createdAt: z.number() });
export type RemoteWaiting = z.infer<typeof RemoteWaiting>;

/** A permission prompt, question or plan waiting for an answer, as the card on the Mac shows it. */
export const RemotePrompt = z.object({
  requestId: z.string(),
  sessionId: z.string(),
  toolName: z.string(),
  input: z.json(),
  /** `input` is shorter than what Claude sent: Allow approves all of it, so the card says so. */
  truncated: z.boolean().optional(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  /** What "Always allow" would do; null when not offered. */
  alwaysLabel: z.string().nullable(),
  /** What the call does, in words (a browser card's "Click “Sign in”"), when Seshboard knows better than the input. */
  detail: z.string().optional(),
  /** The pickers of an approval card (Run pipeline's tool for the steps), with `REMOTE_FEATURE_APPROVAL_CHOICES`; answered in `updatedInput.choices`. */
  choices: z.array(ApprovalChoice).max(4).optional(),
  /** Seshboard's approval card, with `REMOTE_FEATURE_APPROVAL_CARDS`; `input` is empty then, and the picks are in it. */
  approval: RemoteApproval.optional(),
  /** An MCP server's form, with `REMOTE_FEATURE_ELICITATION_FORMS`: its answer is `updatedInput`, as the computer's card sends it. */
  elicitation: ElicitationCard.optional(),
  /** The call it asks about, and whether a subagent made it: which thread of a companion's chat it belongs to (`threadOfRequest`). */
  toolUseId: z.string().optional(),
  subagent: z.boolean().optional(),
  createdAt: z.number(),
});
export type RemotePrompt = z.infer<typeof RemotePrompt>;

/**
 * An orchestrator (docs/orchestrator.md) as a phone gets it: its session and the sessions it started, oldest first, with
 * the title it gave each. A start that still waits in the queue has an `itemId` and no session yet. No folders.
 */
export const RemoteOrchestrator = z.object({
  sessionId: z.string(),
  createdAt: z.number(),
  workers: z.array(
    z.object({
      sessionId: z.string().nullable(),
      itemId: z.string().nullable(),
      title: z.string().max(MAX_WORKER_TITLE),
      startedAt: z.number(),
      pr: z.object({ number: z.number().int(), url: z.string().max(2_000), state: z.enum(['open', 'merged', 'closed']) }).nullable().optional(),
    }),
  ),
});
export type RemoteOrchestrator = z.infer<typeof RemoteOrchestrator>;

/**
 * A companion (#424) as a phone gets it: its name, its own session (its chat), how it and the sessions it started are
 * doing, and which sessions it started ("Started by Nova"). Its projects by name, never their folders. With
 * `REMOTE_FEATURE_COMPANIONS`.
 */
/** What you have seen of a companion's jobs (#424, board 14): by job (its session id), the time of the newest item seen. */
export const RemoteCompanionSeen = z.record(z.string().min(1).max(400), z.number().nonnegative()).refine((r) => Object.keys(r).length <= 2000, 'Too many threads');
export type RemoteCompanionSeen = z.infer<typeof RemoteCompanionSeen>;

export const RemoteCompanion = z.object({
  id: z.string().max(100),
  name: z.string().max(MAX_COMPANION_NAME),
  sessionId: z.string().nullable(),
  /** "All projects", or its projects' names. */
  projects: z.string().max(500),
  paused: z.boolean(),
  /** Its own session's state: working, needs you (a question of its own, or one of its sessions'), or idle. */
  state: z.enum(['idle', 'working', 'needs-you']),
  /** How many of the sessions it started work now, and how many wait on you. */
  working: z.number().int().min(0),
  needsYou: z.number().int().min(0),
  /** The sessions it started, newest last. */
  started: z.array(z.string()).max(200),
  /**
   * The sessions it started, newest last, for its panel on the phone. One on this computer by its id (its state is in
   * the list). One on another paired computer by its key there (`remote:<computer>:<id>`), with that computer's name
   * and what this computer last heard of it: its state, when it changed, and whether the computer is offline now (its
   * state is then the last one it had). With `REMOTE_FEATURE_COMPANION_PANEL`.
   */
  startedSessions: z
    .array(
      z.object({
        id: z.string().max(400),
        title: z.string().max(500),
        startedAt: z.number(),
        /** Its lane colour (`JOB_LANES`), the one the computer gave it; a computer from before lanes sends none. */
        lane: z.number().int().min(0).max(63).optional(),
        /** Its pull request (board 16), for the chip on its card. Left out when it has none, and by an older computer. */
        pr: z.object({ number: z.number().int(), url: z.string().max(2000), state: z.enum(['open', 'merged', 'closed']) }).optional().catch(undefined),
        /**
         * What it still has pending once it finished (`followUpOf`: changes not committed or pushed, its next step, a
         * question back), until it clears or you close it with Done. Read, it waits under To follow up. Left out when
         * nothing is pending, for one on another computer, and by an older computer.
         */
        followUp: z.object({ kind: z.enum(['question', 'uncommitted', 'unpushed', 'next']), label: z.string().max(300) }).optional().catch(undefined),
        /**
         * When its session was marked Done (by you anywhere, or its merged pull request): the job is done, read or not,
         * whatever it has pending, until it is reopened. A session in Done leaves the list, so this is how the phone still
         * lists it under Done. Left out while it isn't, for one on another computer, and by an older computer.
         */
        doneAt: z.number().optional().catch(undefined),
        /** The message of yours it started from (board 16): its uuid in the chat and its first line. Left out when none is known. */
        startedFrom: z.object({ key: z.string().max(200), excerpt: z.string().max(300) }).optional().catch(undefined),
        summary: CompanionSummary.nullable().optional().catch(undefined),
        /**
         * Why it can't take a message from its companion's thread now: its computer is offline, isn't paired any more, or
         * is too old to reopen a session in Done (`older`); it is gone from this computer; or Seshboard can only read it.
         * Left out when it can. With `REMOTE_FEATURE_COMPANION_RELAY_ANYWHERE`.
         */
        cantSend: z.enum(['offline', 'unpaired', 'older', 'gone', 'read-only']).optional().catch(undefined),
        computer: z
          .object({
            name: z.string().max(200),
            offline: z.boolean(),
            status: CompanionStatus.nullable(),
            unread: z.boolean(),
            asking: z.boolean(),
            projectName: z.string().max(200).nullable(),
            updatedAt: z.number().nullable(),
          })
          .optional(),
      }),
    )
    .max(200)
    .optional(),
  /** What its background look suggests and waits for your answer, oldest first. With `REMOTE_FEATURE_COMPANIONS`. */
  suggestions: z.array(z.object({ id: z.string().max(100), text: z.string().max(MAX_SUGGESTION), project: z.string().max(200).nullable() })).max(50).optional(),
  /**
   * Its open questions (ask_user, board 17), oldest first: cards in its chat and in Waiting on you. `later`: put off with
   * Not now. A computer from before sends none; one that sends them answers `companion.question`.
   */
  questions: z.array(z.object({ id: z.string().max(100), job: z.string().max(200).nullable(), question: z.string().max(MAX_QUESTION), context: z.string().max(MAX_QUESTION_CONTEXT).optional(), choices: z.array(z.string().max(MAX_CHOICE)).min(1).max(MAX_CHOICES), details: z.array(z.string().max(MAX_CHOICE_DETAIL)).max(MAX_CHOICES).optional().catch(undefined), recommended: z.number().int().min(0).optional().catch(undefined), askedAt: z.number(), later: z.boolean(), laterUntil: z.number().nullable().optional().catch(undefined) })).max(50).optional(),
  /** The questions you answered or dismissed in the last day, newest first. With `REMOTE_FEATURE_COMPANION_THREADS`. */
  handled: z.array(z.object({ id: z.string().max(100), job: z.string().max(200).nullable(), question: z.string().max(MAX_QUESTION), choices: z.array(z.string().max(MAX_CHOICE)).max(MAX_CHOICES), answer: z.string().max(MAX_OWN_ANSWER + MAX_CHOICE + 10).nullable(), askedAt: z.number(), handledAt: z.number() })).max(50).optional().catch(undefined),
  /** What else you put off under Waiting on you, by `laterKey`. With `REMOTE_FEATURE_COMPANION_THREADS`. */
  later: z.array(z.object({ item: z.string().max(600), until: z.number().nullable() })).max(200).optional().catch(undefined),
  /** Its open cards that ask you to decide, oldest first. With `REMOTE_FEATURE_COMPANION_THREADS`. */
  decides: z.array(z.object({ id: z.string().max(100), title: z.string().max(500), at: z.number() })).max(50).optional().catch(undefined),
  /** The threads you follow or stopped following yourself, by their root's key. With `REMOTE_FEATURE_COMPANION_THREADS`. */
  follows: z.record(z.string().max(200), z.boolean()).optional().catch(undefined),
  /**
   * It waits for your answer itself: an open question, or a card that asks you to decide. `state` is then
   * `needs-you`. Left out when it doesn't, and by a computer from before.
   */
  asks: z.boolean().optional(),
  /**
   * When it last put a card in its chat on its own (its brief, an event), by that computer's clock; null for none. A
   * computer from before leaves it out: its cards mark nothing.
   */
  newsAt: z.number().nullable().optional(),
  /** How it looks (`companionFaces.ts`): a computer from before faces sends none, and the phone draws the initial. */
  appearance: z.enum(['face', 'initial']).optional(),
  body: z.enum(COMPANION_BODIES).optional(),
  color: z.enum(COMPANION_COLOR_NAMES as [CompanionColor, ...CompanionColor[]]).optional(),
  /** The name of the persona it links to. Left out when it has its own text or none, and by an older computer. */
  personaName: z.string().max(100).optional(),
  /** Simple chat, or Detailed; with `REMOTE_FEATURE_COMPANION_SIMPLE`. A style this app doesn't know reads as left out: Detailed. */
  chatStyle: z.enum(CHAT_STYLES).optional().catch(undefined),
  /** The name of the canvas beside its chat on the computer. Left out when it has none. */
  canvasName: z.string().max(MAX_CANVAS_NAME).optional().catch(undefined),
  /** Its projects by folder and name, so a line can say "Looked at your diary". With `REMOTE_FEATURE_COMPANION_SIMPLE`, only in Simple chat. */
  projectNames: z.array(z.object({ root: z.string().max(1024), name: z.string().max(200) })).max(100).optional().catch(undefined),
});
export type RemoteCompanion = z.infer<typeof RemoteCompanion>;

/**
 * A question you asked a companion from a session (`@Nova …`) and its answer, as a phone gets it: shown in that
 * session, apart from its transcript. With `REMOTE_FEATURE_COMPANIONS`.
 */
export const RemoteCompanionAsk = z.object({
  id: z.string().max(100),
  companionId: z.string().max(100),
  companionName: z.string().max(MAX_COMPANION_NAME),
  fromSessionId: z.string(),
  text: z.string().max(MAX_PROMPT_LENGTH),
  attachments: z.number().int().min(0),
  at: z.number(),
  state: z.enum(['waiting', 'working', 'answered', 'failed', 'stopped']),
  answer: z.string().max(200_000).nullable(),
  error: z.string().max(2000).nullable(),
  doneAt: z.number().nullable(),
});
export type RemoteCompanionAsk = z.infer<typeof RemoteCompanionAsk>;

/**
 * A reply sent from a companion's chat straight to one of its sessions (To the session, #424 board 10), as a phone gets
 * it: a row in that chat. With `REMOTE_FEATURE_COMPANIONS`; an older computer has none.
 */
export const RemoteCompanionRelay = z.object({
  id: z.string().max(100),
  sessionId: z.string().max(200),
  title: z.string().max(500),
  text: z.string().max(MAX_PROMPT_LENGTH),
  quoteKey: z.string().max(200),
  excerpt: z.string().max(2000),
  at: z.number(),
});
export type RemoteCompanionRelay = z.infer<typeof RemoteCompanionRelay>;

/** A button on a companion's card (`CardAction`), as a phone gets it. */
export const RemoteCardAction = z.object({ kind: z.string().max(40), label: z.string().max(80), arg: z.string().max(8000).optional() });
export type RemoteCardAction = z.infer<typeof RemoteCardAction>;

/** What you chose on a card (`CardChoice`). A computer from before leaves it out. */
const RemoteCardChoice = z.object({ kind: z.string().max(40), label: z.string().max(80) });

/** One of a companion's cards in its chat (#424, boards 22 and 23): the brief, a proposed duty or a change, what it did on its own, a draft. Text only. */
export const RemoteCompanionCard = z.object({
  id: z.string().max(100),
  at: z.number(),
  kind: z.string().max(20),
  icon: z.string().max(20),
  title: z.string().max(500),
  line: z.string().max(2000),
  items: z.array(z.object({ icon: z.string().max(20), title: z.string().max(500), line: z.string().max(2000), actions: z.array(RemoteCardAction).max(3), before: z.string().max(500).optional(), chosen: RemoteCardChoice.optional() })).max(30),
  footer: z.string().max(2000).nullable(),
  actions: z.array(RemoteCardAction).max(4),
  state: z.string().max(20),
  tokens: z.number().nullable(),
  chosen: RemoteCardChoice.optional(),
  /** It shows a session's whole answer, or a visual, which `companion.cardParts` gives. With `REMOTE_FEATURE_COMPANION_CARD_PARTS`. */
  answer: z.literal(true).optional(),
  visual: z.object({ title: z.string().max(500) }).optional(),
});
export type RemoteCompanionCard = z.infer<typeof RemoteCompanionCard>;

/** What a card shows of a session (`CardPart`). `truncated`: a visual too large to come with the rest; asked for alone, by its `index`. */
export const RemoteCardPart = z.union([
  z.object({ kind: z.literal('text'), text: z.string() }),
  z.object({ kind: z.literal('visual'), code: z.string(), title: z.string(), truncated: z.literal(true).optional() }),
]);
export type RemoteCardPart = z.infer<typeof RemoteCardPart>;

/** One of a companion's duties, as the phone lists it: its words, when, its sources by name, its outcome, on or off. */
export const RemoteDuty = z.object({
  id: z.string().max(100),
  name: z.string().max(200),
  sentence: z.string().max(1000),
  when: z.string().max(200),
  sources: z.array(z.string().max(200)).max(20),
  outcome: z.enum(['tell', 'draft', 'act']),
  on: z.boolean(),
  status: z.string().max(500),
});
export type RemoteDuty = z.infer<typeof RemoteDuty>;

/** What a try of a duty found (Try it now). */
export const RemoteDutyRun = z.object({ result: z.enum(['found', 'nothing', 'failed']), summary: z.string().max(500), tokens: z.number().nullable(), ms: z.number().optional(), card: z.object({ title: z.string().max(500), line: z.string().max(2000) }).nullable().optional(), error: z.string().max(500).optional() });
export type RemoteDutyRun = z.infer<typeof RemoteDutyRun>;

export const RemoteSessions = z.object({
  /** Needs you first, then working, then the most recent. */
  sessions: z.array(RemoteSession),
  /** What those sessions wait on you for, oldest first. */
  prompts: z.array(RemotePrompt),
  /** What they wait for that can only be answered on the computer itself. Left out when there is nothing, and by an older one. */
  waiting: z.array(RemoteWaiting).optional(),
  /**
   * The pipeline runs of the sessions listed, and the run rows (runs started from New session) the sidebar lists,
   * newest first. With `REMOTE_FEATURE_PIPELINES`.
   */
  runs: z.array(RemoteRunState).optional(),
  /** The orchestrators among the sessions listed, for the overview above their conversation. With `REMOTE_FEATURE_ORCHESTRATOR`. */
  orchestrators: z.array(RemoteOrchestrator).optional(),
  /** The companions, in the order the computer lists them. With `REMOTE_FEATURE_COMPANIONS`. */
  companions: z.array(RemoteCompanion).optional(),
});
export type RemoteSessions = z.infer<typeof RemoteSessions>;

/**
 * A session in Done (the sidebar's Archived): archived by hand or after the archive days. A phone lists these, reopens
 * them (`session.setFlags` with `archived: false`) and, with `REMOTE_FEATURE_READ_DONE`, reads them (`session.lookup`).
 * With `REMOTE_FEATURE_ARCHIVED`.
 */
export const RemoteArchivedSession = z.object({
  id: z.string(),
  title: z.string(),
  projectId: ProjectId,
  projectName: z.string(),
  branch: z.string().nullable(),
  updatedAt: z.number(),
  /** When it went to Done: when it was archived, or for one archived by itself, its last activity plus the archive days. */
  archivedAt: z.number(),
  /** It went to Done by itself, after the archive days without activity, rather than marked done. */
  inactive: z.boolean(),
  /** The Claude profile it ran with; null while there is only one profile. */
  profile: RemoteSessionProfile.nullable(),
  /** The sessions its pipeline runs started, which come back with it. */
  steps: z.number().int().nonnegative(),
});
export type RemoteArchivedSession = z.infer<typeof RemoteArchivedSession>;

/**
 * Where one session is (`session.lookup`), for a caller that holds its id (a companion's job) and doesn't find it listed:
 * - `listed`: the list has it (again);
 * - `done`: in Done, and it can be read. `session` is null for a pipeline run's own row, which has no conversation;
 * - `hidden`: on the computer, but not shared with this device (out of the sidebar's scope, or too far back in Done);
 * - `gone`: not on the computer any more.
 * `session` comes with `listed` and `done` only.
 */
export const RemoteSessionLookup = z.object({ state: z.enum(['listed', 'done', 'hidden', 'gone']), session: RemoteSession.nullable() });
export type RemoteSessionLookup = z.infer<typeof RemoteSessionLookup>;

/**
 * A project you added. `repo` is the GitHub repository its folder's remote points at (`owner/name`, lowercased), so
 * another computer can find the same project when its folder there has another path; null without one, and left out
 * by an older Seshboard.
 */
export const RemoteProject = z.object({ id: ProjectId, name: z.string(), repo: z.string().max(200).nullable().optional() });
export type RemoteProject = z.infer<typeof RemoteProject>;

/**
 * A project's icon as another computer gets it. Only an image in the answer itself: an address would make this computer
 * load it. `hash` names what it shows, so an icon the caller has isn't sent again; `icon` null: it has none any more.
 */
export const RemoteProjectIcon = z.object({
  id: ProjectId,
  hash: z.string().max(64),
  icon: ProjectIcon.refine((icon) => icon.kind !== 'image' || /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i.test(icon.dataUrl), 'Not an image').nullable(),
});
export type RemoteProjectIcon = z.infer<typeof RemoteProjectIcon>;

/** A transcript block for the phone: images are only a placeholder, tool output is plain text. */
export const RemoteBlock = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('thinking'), text: z.string() }),
  z.object({ type: z.literal('tool_use'), id: z.string(), name: z.string(), input: z.json(), truncated: z.boolean() }),
  z.object({ type: z.literal('tool_result'), toolUseId: z.string(), isError: z.boolean(), text: z.string(), truncated: z.boolean() }),
  z.object({ type: z.literal('image') }),
  z.object({ type: z.literal('unknown'), kind: z.string() }),
]);
export type RemoteBlock = z.infer<typeof RemoteBlock>;

/**
 * The tokens of the API response an assistant message came from, as the computer counts them. Claude Code writes one
 * message per content block with the same `id` and usage, so the phone counts each `id` once per turn.
 */
export const RemoteUsage = z.object({
  id: z.string(),
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
});
export type RemoteUsage = z.infer<typeof RemoteUsage>;

export const RemoteMessage = z.object({
  uuid: z.string(),
  role: z.enum(['user', 'assistant', 'system']),
  timestamp: z.number().nullable(),
  parentToolUseId: z.string().nullable(),
  blocks: z.array(RemoteBlock),
  /** The paired phone that sent it, for your own messages sent from a phone. */
  device: z.string().optional(),
  /** Claude's tokens for this message, when the computer reported them (an older computer doesn't: no tokens shown). */
  usage: RemoteUsage.nullable().optional(),
  /** On the `system` line of a compaction: the summary Claude Code goes on from (an older computer doesn't send it). */
  compactSummary: z.string().optional(),
});
export type RemoteMessage = z.infer<typeof RemoteMessage>;

export const RemoteTranscriptUpdate = z.object({
  sessionId: z.string(),
  mode: z.enum(['append', 'replace']),
  messages: z.array(RemoteMessage),
  /** On a `replace` that was too long to send whole: it has the newest messages, and `transcript.get` the ones before. */
  hasMore: z.boolean().optional(),
});
export type RemoteTranscriptUpdate = z.infer<typeof RemoteTranscriptUpdate>;

/**
 * The permission modes a phone may pick. The others (don't ask, bypass permissions) let Claude run anything without
 * asking: they are only offered on the computer.
 */
export const RemotePermissionMode = z.enum(['default', 'acceptEdits', 'plan', 'auto']);
export type RemotePermissionMode = z.infer<typeof RemotePermissionMode>;

/** What a phone may choose for a new session; anything left out is the project's default, then its profile's. */
export const RemoteSessionOptions = z.object({
  /**
   * The profile to run with, for this session only; left out: the project's, else the default. A profile of another
   * provider (GitHub Copilot) starts it with that provider: only `model` and `permissionMode` apply, both its own.
   */
  profileId: ProfileId.optional(),
  model: z.string().min(1).max(200).nullable().optional(),
  effort: Effort.nullable().optional(),
  permissionMode: RemotePermissionMode.optional(),
  /** In a new worktree (true) or the project's folder (false). */
  worktree: z.boolean().optional(),
  /**
   * In the project's folder: a local branch to check out first (one `projects.branches` lists), with
   * `REMOTE_FEATURE_BRANCHES`. Left out, the session starts on what is checked out. Not with a worktree.
   */
  checkoutBranch: z.string().min(1).max(250).optional(),
  /**
   * In a new worktree: where it starts (`fresh`, `head`, or a branch's full ref that `projects.branches` lists), with
   * `REMOTE_FEATURE_WORKTREE_BASE`. Left out, the project's default base.
   */
  worktreeBase: WorktreeBaseSchema.optional(),
});
export type RemoteSessionOptions = z.infer<typeof RemoteSessionOptions>;

/** A project's or a profile's defaults for new sessions (null: not set there). */
export const RemoteDefaults = z.object({
  model: z.string().nullable(),
  effort: Effort.nullable(),
  permissionMode: PermissionMode.nullable(),
  worktree: z.boolean().nullable(),
  /** Where a new worktree starts (null: not set there). With `REMOTE_FEATURE_WORKTREE_BASE`. */
  baseRef: WorktreeBaseSchema.nullable().optional(),
});
export type RemoteDefaults = z.infer<typeof RemoteDefaults>;

/** A provider's own mode for one of Seshboard's (Copilot's, described in its words). */
export const RemoteProviderMode = z.object({ value: RemotePermissionMode, label: z.string(), description: z.string() });

/**
 * A profile (login) as a phone knows it: its name and colour, never its folder or account. A profile of another
 * provider (GitHub Copilot) says so, with that provider's own modes; left out: Claude Code's.
 */
export const RemoteProfile = z.object({
  id: z.string(),
  name: z.string(),
  color: ProfileColor,
  defaults: RemoteDefaults,
  provider: z.object({ id: z.enum(OPTIONAL_PROVIDERS), name: z.string(), modes: z.array(RemoteProviderMode), /** Claude Code's features it has too; a computer from before says none, and ones this build doesn't know are left out. */ supports: z.array(z.string()).default([]).transform((list) => list.filter(isProviderFeature)) }).optional(),
});
export type RemoteProfile = z.infer<typeof RemoteProfile>;

/** A model in a phone's list. `efforts` (a provider's models, from `providers.ready`): the levels it takes; left out: every level. */
export const RemoteModel = ModelOption.pick({ value: true, displayName: true, description: true, supportsEffort: true, efforts: true });
export type RemoteModel = z.infer<typeof RemoteModel>;

/**
 * New session's choices: the models, efforts and profiles, and each project's profile and defaults. A new session
 * takes the project's defaults, then its profile's, then Seshboard's own.
 */
export const RemoteOptions = z.object({
  models: z.array(RemoteModel),
  efforts: z.array(Effort),
  modes: z.array(RemotePermissionMode),
  profiles: z.array(RemoteProfile),
  /** The profile of projects without one of their own. */
  defaultProfileId: z.string(),
  /**
   * Auto model (Settings › Conversation): when on, New session offers Auto, and Haiku picks one of `allowed` from the
   * first prompt. Off, a default of Auto starts on the default model. Left out by a Seshboard from before phones knew it.
   */
  auto: z.object({ enabled: z.boolean(), allowed: z.array(AutoTierSchema) }).optional(),
  projects: z.array(
    z.object({
      id: ProjectId,
      /** The project's own profile (null: the default). */
      profileId: z.string().nullable(),
      defaults: RemoteDefaults,
    }),
  ),
});
export type RemoteOptions = z.infer<typeof RemoteOptions>;

/** The local branches of a project's folder, most recent first; empty outside a git repository. */
export const RemoteBranches = z.object({
  /** What is checked out there now; null when detached or not a repository. */
  current: z.string().nullable(),
  branches: z.array(z.string()),
  /** Checked out in another worktree: git won't check them out in the project's folder too. */
  checkedOutElsewhere: z.array(z.string()),
  /** Remote branches (`origin/dev`), most recent first: a new worktree can start from one. With `REMOTE_FEATURE_WORKTREE_BASE`. */
  remoteBranches: z.array(z.string()).optional(),
  /** The remote a worktree from `fresh` starts from (origin when there is one); null without a remote. */
  remote: z.string().nullable().optional(),
  /** The branch `fresh` starts from: the project's default branch, else the remote's; null when unknown. */
  baseBranch: z.string().nullable().optional(),
});
export type RemoteBranches = z.infer<typeof RemoteBranches>;

/** A changed file in the session's checkout. */
export const RemoteChangedFile = ChangedFile.pick({ path: true, status: true, additions: true, deletions: true }).extend({
  /** Fully staged. With `REMOTE_FEATURE_CHANGES_EDIT`. */
  staged: z.boolean().optional(),
  /** The file on disk then (its size and time), for a computer: `changes.revert` takes it back, as a binary file has no line counts. */
  stamp: z.string().max(100).optional(),
});
export type RemoteChangedFile = z.infer<typeof RemoteChangedFile>;

/** A browser's push subscription (`PushSubscription.toJSON()`), checked by the engine against the known push services. */
export const RemotePushSubscription = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(2_000),
  keys: z.object({ p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/), auth: z.string().regex(/^[A-Za-z0-9_-]{16,40}$/) }),
});
export type RemotePushSubscription = z.infer<typeof RemotePushSubscription>;

/** A device's own VAPID key pair, both base64url: the uncompressed P-256 point (65 bytes) and the private scalar (32). */
export const RemoteVapidKeys = z.object({ publicKey: z.string().regex(/^[A-Za-z0-9_-]{87}$/), privateKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
export type RemoteVapidKeys = z.infer<typeof RemoteVapidKeys>;

/** An image a phone sends with a message: the app's attachment, smaller. */
export const RemoteImage = ImageAttachment.extend({ data: z.string().min(1).max(REMOTE_IMAGE_BYTES) });
export type RemoteImage = z.infer<typeof RemoteImage>;

/** A file sent with a message, as it is: its name (no folders) and its bytes in base64. */
export const RemoteFile = z.object({
  name: z.string().trim().min(1).max(200).regex(/^[^/\\]+$/, 'A file name without folders'),
  data: z.string().min(1).max(REMOTE_ATTACHMENT_BYTES),
});
export type RemoteFile = z.infer<typeof RemoteFile>;

/**
 * A Claude profile's plan usage, for the remote app's Home: its name and colour (never its account), the 5-hour and
 * weekly windows, and why there are no numbers when the last check failed.
 */
export const RemoteProfileUsage = z.object({
  profile: RemoteSessionProfile,
  /** Null without a claude.ai plan, or before the first check. */
  usage: UsageSnapshot.nullable(),
  error: z.string().nullable(),
  /**
   * The account it signs in to as `accountTag` (never the account, nor the key `usage.tokens` takes): the same on
   * every computer, so Home shows a profile once when several computers sign in to it. Null without an account; left
   * out by a Seshboard from before.
   */
  account: z.string().nullable().optional(),
});
export type RemoteProfileUsage = z.infer<typeof RemoteProfileUsage>;

/** A row of `usage.tokens`: as on the computer, with its project's id and name instead of its folder. */
export const RemoteUsageRow = UsageRow.omit({ projectRoot: true }).extend({
  /** The project's id (`projects.list` has the ones you added); null outside a project. */
  projectId: ProjectId.nullable(),
  /** The project's name, or its folder's; null outside a project. */
  projectName: z.string().nullable(),
});
export type RemoteUsageRow = z.infer<typeof RemoteUsageRow>;

/** Where an account's tokens went on the computer in a period, as the Usage view's Tokens tab shows it there. */
export const RemoteUsageBreakdown = UsageBreakdown.omit({ rows: true }).extend({ rows: z.array(RemoteUsageRow) });
export type RemoteUsageBreakdown = z.infer<typeof RemoteUsageBreakdown>;

/** A clone's progress on the computer, with the project's id instead of its folder. */
export const RemoteCloneProgress = CloneProgress.omit({ root: true }).extend({ projectId: ProjectId.nullable() });
export type RemoteCloneProgress = z.infer<typeof RemoteCloneProgress>;

/** One mode of the computer's theme, every token worked out (`--sb-*` names without the prefix). Colours only. */
const RemoteThemeTokens = z.partialRecord(z.enum(THEME_TOKENS), z.string().max(80, { abort: true }).regex(new RegExp(COLOR_PATTERN)));

/**
 * The theme in use on the computer, resolved there (what it leaves out generated from its canvas and accent), so the
 * phone can look the same without the generator. The phone picks the mode it is in. With `REMOTE_FEATURE_THEME`.
 */
export const RemoteTheme = z.object({ name: z.string().max(THEME_NAME_MAX), light: RemoteThemeTokens, dark: RemoteThemeTokens });
export type RemoteTheme = z.infer<typeof RemoteTheme>;

/** The most lines `changes.diff` returns. */
export const REMOTE_DIFF_LINES = 2_000;

const RunId = z.string().min(1).max(100);
const RunParams = z.object({ runId: RunId });
const RunResult = z.object({ state: RemoteRunState });

/**
 * Seshboard's own updater on that computer, as Settings › About shows it there (a part of `UpdateState`). `status` is
 * the updater's (`UpdateStatus`); a computer that reads one it doesn't know shows nothing for it.
 */
export const RemoteAppUpdate = z.object({
  status: z.string().max(50),
  currentVersion: z.string().max(100),
  availableVersion: z.string().max(100).nullable(),
  downloadedVersion: z.string().max(100).nullable(),
  /** 0-100 while downloading. */
  downloadPercent: z.number().nullable(),
  /** The update channel there (Settings › About): Stable never gets a beta. */
  channel: z.enum(['stable', 'beta']).catch('stable'),
  error: z.string().max(1_000).nullable(),
  /** Why this build can't update itself (development, no feed, turned off). */
  disabledReason: z.string().max(1_000).nullable(),
  checkedAt: z.number().nullable(),
  /** Update when it's idle was picked: it installs once none of its sessions works (`app.update.cancel` stops the wait). */
  whenIdle: z.boolean().default(false),
});
export type RemoteAppUpdate = z.infer<typeof RemoteAppUpdate>;

/** The most messages one `transcript.get` returns. */
export const REMOTE_PAGE_LIMIT = 200;

/**
 * A trigger as the phone lists it: its name, project (by name, no folder), what it watches, and what the row says about
 * it. `held` is the switch above it that is off (all triggers first, then its project's), so the phone says why a trigger
 * doesn't run in the words the computer does (`triggerHoldLine`). With `REMOTE_FEATURE_AUTOMATION`.
 */
export const RemoteTrigger = z.object({
  id: z.string().min(1).max(100),
  name: z.string().max(200),
  project: z.string().max(200),
  source: z.enum(['ci', 'issues', 'reviews']),
  paused: z.boolean(),
  pausedReason: z.string().max(300).nullable(),
  failures: z.number().int().min(0),
  lastError: z.string().max(300).nullable(),
  blockedUntil: z.number().nullable(),
  held: z.enum(['all', 'project']).nullable(),
  /** Outside its active hours: when it checks again. Left out by a computer from before active hours. */
  quietUntil: z.number().nullable().optional(),
  /** Its own active hours, shown read-only; null: Triggers settings' or any time. Left out by a computer from before them. */
  activeHours: ActiveHours.nullable().optional(),
});
export type RemoteTrigger = z.infer<typeof RemoteTrigger>;

/** Every trigger, the switch over all triggers and the one over all schedules (kept on the computer, never synced). */
export const RemoteAutomation = z.object({
  triggers: z.array(RemoteTrigger).max(500),
  triggersSwitch: AutomationSwitch,
  schedulesSwitch: AutomationSwitch,
  /** How many schedules there are, for the line under the Schedules switch. */
  schedules: z.number().int().min(0),
});
export type RemoteAutomation = z.infer<typeof RemoteAutomation>;

/** A dev server a session runs on its computer: the address it printed, and what started it (a terminal's title, a command's description). */
/** An open canvas of one connection (`canvases.open`), as that computer names it: nothing can be read from it. */
const CanvasHandle = z.string().min(1).max(100);

/**
 * A canvas of a session or a companion there (docs/canvases.md, On another device). No folder, no file and no address:
 * `key` is what `canvases.open` takes, and means nothing elsewhere.
 */
export const RemoteCanvas = z.object({
  key: z.string().min(1).max(100),
  /** Its folder's name, `~` first for one of the user's own: how a conversation names it (`open_canvas`). */
  id: z.string().max(200),
  name: z.string().max(200),
  description: z.string().max(2_000).nullable(),
  icon: CanvasIcon.catch(null),
  /** Its project, where a companion has canvases of several. */
  project: z.string().max(200).nullable(),
  /** The companion's own canvas. */
  own: z.boolean(),
  /** Someone said yes to this exact code on that computer. A phone or another computer never does that. */
  trusted: z.boolean(),
  /** It works on a project nobody picked yet, which is done on that computer. */
  needsProject: z.boolean(),
  /** Someone stopped it there: it stays stopped until they start it again. */
  held: z.boolean(),
  state: CanvasState.catch('stopped'),
  /** Why its last run ended, while `failed`. */
  error: z.string().max(2_000).nullable(),
  badge: z.string().max(12).nullable(),
});
export type RemoteCanvas = z.infer<typeof RemoteCanvas>;

const CanvasBody = z.string().max(REMOTE_CANVAS_BODY_CHARS);
/** A piece of an answer's body in base64, and whether there is more (`canvases.read`). */
const CanvasPiece = { body: CanvasBody, more: z.boolean() };

export const SessionServer = z.object({ port: z.number().int().min(1).max(65_535), url: z.string().max(2_000), title: z.string().max(200) });
export type SessionServer = z.infer<typeof SessionServer>;

/**
 * What a `stream` socket is for (#551): one connection to a server from `servers.list` (a port that isn't in the
 * session's list is refused), one terminal from `terminals.list`, or the page a session's agent has open, live (only
 * for a computer that sees those, as `browser.picture`), or a canvas's page.
 */
export const RemoteStreamRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('server'), sessionId: SessionId, port: SessionServer.shape.port }),
  z.object({ kind: z.literal('terminal'), id: z.string().max(100) }),
  z.object({ kind: z.literal('page'), sessionId: SessionId }),
  // One connection to the page of a canvas this computer opened (`canvases.open`): the only kind that needs no Full access.
  z.object({ kind: z.literal('canvas'), handle: CanvasHandle }),
]);
export type RemoteStreamRequest = z.infer<typeof RemoteStreamRequest>;

/** A terminal there (#551). A kind this version doesn't know (from a newer one) reads as a shell, so the rest still shows. */
const TerminalInfo = LocalTerminalInfo.extend({ kind: TerminalKind.catch('shell') });

/** A line of a terminal's stream from the computer it runs on: its recent output, which replaces everything before it (first, and again when the reader fell behind), or what it printed since. */
export const TerminalOutput = z.union([z.object({ replay: z.string(), info: TerminalInfo }), z.object({ data: z.string() })]);
export type TerminalOutput = z.infer<typeof TerminalOutput>;

/** A line of a terminal's stream to that computer: what was typed, or the size it shows at. */
export const TerminalInput = z.union([z.object({ write: z.string().max(1_000_000) }), z.object({ resize: z.object(TERMINAL_SIZE) })]);
export type TerminalInput = z.infer<typeof TerminalInput>;

/** The largest picture of an agent's page, in base64: at most 1280 pixels a side as a JPEG, which is far smaller. */
export const REMOTE_PAGE_BYTES = 4 * 1024 * 1024;

/**
 * A line of an agent's page's stream: the page as it is now (a JPEG in base64; null: the agent has none open), why there
 * is no picture of it now, or whether the reader has taken the page over.
 */
export const AgentPageLine = z.union([z.object({ page: z.object({ data: z.string().max(REMOTE_PAGE_BYTES), url: z.string().max(4_096) }).nullable() }), z.object({ stopped: z.string().max(1_000) }), z.object({ control: z.boolean() })]);
export type AgentPageLine = z.infer<typeof AgentPageLine>;

/**
 * What someone who took the page over does in it. A place is a part of the picture's width and height; `drag` is a move
 * with the button down. `site`: the origin of the page they see (null: it has none, such as a file), so nothing they press or type lands on another site it
 * went to meanwhile.
 */
const PageSeen = { site: z.string().max(4_096).nullable().optional() };
const PagePlace = { ...PageSeen, x: z.number().min(0).max(1), y: z.number().min(0).max(1) };
const PageScroll = z.number().min(-10_000).max(10_000);
export const AgentPageAct = z.union([
  z.object({ mouse: z.enum(['move', 'drag', 'down', 'up']), ...PagePlace, clicks: z.number().int().min(1).max(3) }),
  z.object({ scroll: z.object({ x: PageScroll, y: PageScroll }), ...PagePlace }),
  z.object({ key: z.enum(PAGE_KEYS), shift: z.boolean(), ...PageSeen }),
  z.object({ text: z.string().min(1).max(100_000), ...PageSeen }),
]);
export type AgentPageAct = z.infer<typeof AgentPageAct>;

/** A line of that stream to that computer: takes the page over or gives it back, or acts in it, which only counts while it is taken over. */
export const AgentPageInput = z.union([z.object({ control: z.boolean() }), AgentPageAct]);
export type AgentPageInput = z.infer<typeof AgentPageInput>;

/** A line of that stream to that computer: one of its lines arrived, so the next may follow (`agentPageStream.ts`). */
export const AgentPageTaken = z.object({ taken: z.literal(true) });

/** What the asking computer may do there. A level this version doesn't know (from a newer one) reads as the least. */
const ReadAccess = z.enum(COMPUTER_ACCESS).catch('sessions');

export const remoteContract = {
  requests: {
    /** The first request on a connection, after the handshake. */
    hello: {
      params: z.object({
        client: z.object({
          version: z.string().max(50),
          /** What this client shows beyond what every one does (`REMOTE_FEATURE_APPROVAL_CHOICES`): the computer sends it nothing it can't show. Missing from an older one. */
          features: z.array(z.string().max(50)).max(50).optional(),
        }),
      }),
      result: z.object({
        app: z.object({ version: z.string() }),
        device: z.object({ id: z.string(), name: z.string() }),
        /** What people call the computer ("Elio's iMac"), for the connection chip and the offline help. */
        computer: z.object({ name: z.string() }),
        /** What it takes beyond what every version does (`REMOTE_FEATURE_ATTACHMENTS`); missing from an older one. */
        // Only this computer checks it, so the count can grow: the other side reads the names it knows.
        features: z.array(z.string().max(50)).max(200).default([]),
        /**
         * The app icon colourway the remote app shows (`AppIconKey`; Settings › Appearance › App icon there), Graphite
         * while "Use it on your phone too" is off. Missing from an older one, and a key the phone doesn't know, is Graphite.
         */
        appIcon: z.string().max(50).optional(),
      }),
    },
    'sessions.list': { params: z.object({}), result: RemoteSessions },
    /** The sessions in Done, most recently done first. With `REMOTE_FEATURE_ARCHIVED`. */
    'sessions.archived': { params: z.object({}), result: z.object({ sessions: z.array(RemoteArchivedSession) }) },
    /** Where a session is that the list doesn't have: in Done, to read without a reopen, or deleted. With `REMOTE_FEATURE_READ_DONE`. */
    'session.lookup': { params: z.object({ sessionId: SessionId }), result: RemoteSessionLookup },
    'projects.list': { params: z.object({}), result: z.object({ projects: z.array(RemoteProject) }) },
    /**
     * The icons of the projects you added and of the sessions listed, that differ from the ones the caller has (`known`,
     * each project's `hash`). `more`: they didn't fit one answer, so it asks again with these. With `REMOTE_FEATURE_PROJECT_ICONS`.
     */
    'projects.icons': {
      params: z.object({ known: z.record(ProjectId, z.string().max(64)) }),
      result: z.object({ icons: z.array(RemoteProjectIcon), more: z.boolean() }),
    },
    /** The branches New session offers for the project's folder, read from git each time. With `REMOTE_FEATURE_BRANCHES`. */
    'projects.branches': { params: z.object({ projectId: ProjectId }), result: RemoteBranches },
    /**
     * A page of a transcript. Without `before` or `after`, the last `limit` messages. `after` resumes from the last
     * message the phone has: `reset` says that message is gone (a rewind or compaction) and `messages` is the last page.
     */
    'transcript.get': {
      params: z.object({
        sessionId: SessionId,
        before: z.string().max(200).optional(),
        after: z.string().max(200).optional(),
        limit: z.number().int().min(1).max(REMOTE_PAGE_LIMIT).default(50),
      }),
      result: z.object({ messages: z.array(RemoteMessage), hasMore: z.boolean(), reset: z.boolean() }),
    },
    /** From now on, `transcript.updated` for this session (one at a time per phone; watching another stops this one). */
    'transcript.watch': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    'transcript.unwatch': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /**
     * A visual's call whole (`VISUAL_TOOL`), for one whose code a page or an update left out (`leaveOutVisuals`): a
     * `tool_use` that says `truncated` and has no `widget_code`. Only a computer that leaves code out sends one.
     */
    'session.visual': { params: z.object({ sessionId: SessionId, toolUseId: z.string().min(1).max(200) }), result: z.object({ input: z.json(), truncated: z.boolean() }) },
    /**
     * Sends a prompt, or queues it while Claude is working (`mode`, as on the Mac), with images pasted, dropped or
     * photographed, and files (`REMOTE_FEATURE_ATTACHMENTS`), which the prompt mentions by their path on the computer.
     * The text may be empty when images or files go with it (`REMOTE_FEATURE_SEND_ATTACHMENTS_ONLY`).
     */
    'session.send': {
      params: z
        .object({
          sessionId: SessionId,
          text: z.string().trim().max(MAX_PROMPT_LENGTH),
          mode: SendMode.default('queue'),
          images: z.array(RemoteImage).max(REMOTE_MAX_IMAGES).default([]),
          files: z.array(RemoteFile).max(REMOTE_MAX_FILES).default([]),
        })
        // Images or files alone are a message too (`REMOTE_FEATURE_SEND_ATTACHMENTS_ONLY`); an older computer wants text.
        .refine((p) => p.text || p.images.length || p.files.length, { message: 'Type a message or attach something', path: ['text'] }),
      result: z.object({ queued: z.boolean() }),
    },
    /** The skills, custom commands and plugin commands a session can run, for the / menu. With `REMOTE_FEATURE_COMMANDS`. */
    'session.commands': { params: z.object({ sessionId: SessionId }), result: z.object({ commands: z.array(SlashCommand) }) },
    'session.queue.remove': { params: z.object({ sessionId: SessionId, id: z.string().min(1).max(200) }), result: z.object({}) },
    /** Sends one message from Up next now, stopping Claude's turn first; the rest keep waiting. With `REMOTE_FEATURE_QUEUE_SEND_NOW`. */
    'session.queue.sendNow': { params: z.object({ sessionId: SessionId, id: z.string().min(1).max(200) }), result: z.object({}) },
    /** Puts one message from Up next at another place in it (`toIndex`, from 0). With `REMOTE_FEATURE_QUEUE_MOVE`. */
    'session.queue.move': { params: z.object({ sessionId: SessionId, id: z.string().min(1).max(200), toIndex: z.number().int().min(0).max(1000) }), result: z.object({}) },
    'session.interrupt': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /** Stops one of the session's background tasks (`RemoteSession.background`); Claude is told it was stopped. */
    'session.stopTask': { params: z.object({ sessionId: SessionId, taskId: z.string().min(1).max(200) }), result: z.object({}) },
    /**
     * Answers a permission prompt, question, plan or approval card. NOT_FOUND when it was already answered. Only a
     * person's click: a call that says it is an agent's (`agent`) is refused, whatever the agents' level.
     */
    'session.respond': { params: z.object({ requestId: z.string().min(1).max(200), decision: PermissionDecision, agent: RemoteAgentOrigin.optional() }), result: z.object({}) },
    /** One text of an approval card in full (`RemoteApproval.blocks` with a null `text`). With `REMOTE_FEATURE_APPROVAL_CARDS`. */
    'session.approvalText': { params: z.object({ requestId: z.string().min(1).max(200), block: z.number().int().min(0).max(100) }), result: z.object({ text: z.string() }) },
    /** A new session in a project Seshboard knows. What it leaves out of the options is the project's default. */
    'session.create': {
      params: z
        .object({
          projectId: ProjectId,
          prompt: Prompt,
          /** With `REMOTE_FEATURE_ATTACHMENTS`, as `session.send` takes them. */
          images: z.array(RemoteImage).max(REMOTE_MAX_IMAGES).default([]),
          files: z.array(RemoteFile).max(REMOTE_MAX_FILES).default([]),
          /**
           * Start it as the project's orchestrator (docs/orchestrator.md), as Run as › Orchestrator does on the computer.
           * With `REMOTE_FEATURE_ORCHESTRATOR`.
           */
          orchestrator: z.boolean().optional(),
          /**
           * Its title in the sidebar, as a session another one started there gets (start_session with `computer`,
           * docs/orchestrator.md). An older Seshboard leaves it out and names it from the prompt.
           */
          title: z.string().trim().min(1).max(80).optional(),
          /** An agent's start (start_session with `computer`): the policy for agents applies. An older Seshboard leaves it out. */
          agent: RemoteAgentOrigin.optional(),
        })
        .extend(RemoteSessionOptions.shape),
      result: z.object({ sessionId: z.string() }),
    },
    /** Puts a prompt in Seshboard's queue (Later) for a project, to start when you choose. */
    'later.add': { params: z.object({ projectId: ProjectId, prompt: Prompt }).extend(RemoteSessionOptions.shape), result: z.object({ id: z.string() }) },
    /**
     * Ask about this session, as on the computer: Claude answers from the conversation and the project with read-only
     * tools, beside a turn in progress, and nothing reaches the conversation. Without `threadId` it starts a new thread.
     * The answer comes through `session.ask` events with the returned ids.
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
    /** The questions kept for a session, newest thread first. */
    'session.askThreads': { params: z.object({ sessionId: SessionId }), result: AskThreadList },
    /** Marks a session read, as opening it on the computer does. */
    'session.markRead': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /** Marks a session unread again: Undo after a swipe marked it read. With `REMOTE_FEATURE_MARK_UNREAD`. */
    'session.markUnread': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /** Add to my sessions (or Remove) on the calling device: a session (or a run row's run) here names it (`assignedTo`). With `REMOTE_FEATURE_SET_MINE`. */
    'session.setMine': { params: z.object({ sessionId: SessionId, mine: z.boolean() }), result: z.object({}) },
    /**
     * Pins or archives a session; an archived one leaves the phone's list. `archived: false` also reopens a session in
     * Done (`sessions.archived`), with its pipeline runs' sessions.
     */
    'session.setFlags': { params: z.object({ sessionId: SessionId, pinned: z.boolean().optional(), archived: z.boolean().optional() }), result: z.object({}) },
    /** The model of a running session (null: the default). */
    'session.setModel': { params: z.object({ sessionId: SessionId, model: z.string().min(1).max(200).nullable() }), result: z.object({}) },
    /** The effort of a running session (null: the model's own). */
    'session.setEffort': { params: z.object({ sessionId: SessionId, effort: Effort.nullable() }), result: z.object({}) },
    'session.setPermissionMode': { params: z.object({ sessionId: SessionId, mode: RemotePermissionMode }), result: z.object({}) },
    /** New session's choices. */
    'options.get': { params: z.object({}), result: RemoteOptions },
    /**
     * Whether a provider profile (one `options.get` lists with a `provider`) can start a session now (installed and
     * signed in with its own CLI, which says how when it isn't), and its models. Asked when New session picks it: it
     * starts the profile's runtime on the computer.
     */
    'providers.ready': {
      params: z.object({ profileId: ProfileId }),
      result: z.object({
        problem: z.string().nullable(),
        models: z.array(RemoteModel),
        /** The models the profile's menu hides (Settings › Profiles): a session already running on one still shows it. Left out by an older Seshboard. */
        hidden: z.array(RemoteModel).optional(),
      }),
    },
    /**
     * Plan usage of every Claude profile, the default first. From the computer's last check when it is less than a
     * minute old; `refresh` checks now. `usage.changed` follows each new check.
     */
    'usage.get': { params: z.object({ refresh: z.boolean().default(false) }), result: z.object({ profiles: z.array(RemoteProfileUsage) }) },
    /**
     * Where the tokens of the profile signed in to an account went on the computer, as `usage.breakdown` there.
     * `account` is the account's `accountKey`, so only someone who knows the account can ask, and the answer never
     * names it. `breakdown` is null when no profile there signs in to it. With `REMOTE_FEATURE_USAGE_TOKENS`.
     */
    'usage.tokens': {
      params: z.object({
        account: z.string().regex(/^[a-f0-9]{64}$/),
        period: UsagePeriod,
        groupBy: UsageGroup.default('session'),
        model: z.string().max(200).nullable().default(null),
        timeZone: z.string().max(100).default('UTC'),
      }),
      result: z.object({ breakdown: RemoteUsageBreakdown.nullable() }),
    },
    /**
     * The estimated API cost of a session there since it started (`usage.sessionCost` on that computer), in US dollars.
     * With `REMOTE_FEATURE_COSTS`.
     */
    'usage.sessionCost': {
      params: z.object({ sessionId: SessionId }),
      result: z.object({ cost: z.object({ usd: z.number(), partial: z.boolean() }).nullable() }),
    },
    /**
     * What the tokens there of the profile signed in to an account would cost in the given plan windows, each from
     * `from` until now: the plan's windows are the account's, so the asking computer says when they began. `account`
     * as in `usage.tokens`; `windows` is null when no profile there signs in to it. With `REMOTE_FEATURE_COSTS`.
     */
    'usage.windowCosts': {
      params: z.object({
        account: z.string().regex(/^[a-f0-9]{64}$/),
        windows: z.array(z.object({ kind: z.string().max(100), scope: z.string().max(200).nullable(), from: z.number() })).max(10),
      }),
      result: z.object({ windows: z.array(WindowCost).nullable() }),
    },
    /**
     * What the sessions there did per day, as `activity.range` on that computer: the project as a name, no folders.
     * With `REMOTE_FEATURE_ACTIVITY`.
     */
    'activity.range': {
      params: z.object({ from: ActivityDay, to: ActivityDay, timeZone: z.string().max(100).default('UTC') }),
      result: z.object({ entries: z.array(RemoteActivityEntry) }),
    },
    /** The catch-up of a session's last turn, without paths outside its project. */
    'catchup.get': { params: z.object({ sessionId: SessionId }), result: z.object({ catchUp: CatchUp.nullable() }) },
    /**
     * What agents on the calling computer may do here. With `REMOTE_FEATURE_AGENTS`. With `engineKey` (the calling
     * computer's Remote key, `REMOTE_FEATURE_AGENTS_PEER`) and the caller under Other computers here: `deviceId`, the
     * id the caller gave this computer (its device id for this one), and `out`, what agents here may do there. With
     * `sessionId`, a session here (or the one it went on as after /clear): `sessionProject`, the project it works in now.
     * Null when it is in none the calling computer sees, or moved out of its project; an older Seshboard leaves it out.
     */
    'agents.policy': {
      params: z.object({ engineKey: z.string().max(200).optional(), sessionId: SessionId.optional() }),
      result: RemoteAgentPolicy.extend({ deviceId: z.string().max(200).optional(), out: z.enum(AGENT_LEVELS).optional(), sessionProject: z.string().nullable().optional() }),
    },
    /**
     * This computer's companions, by name, for an agent on the calling computer: each with its chat's id (which
     * `session.message` and `session.reply` take, under the Message level and, with `REMOTE_FEATURE_COMPANION_WORK`,
     * the policy's `companionWork`), the projects it reaches that the policy lets that device see, its state and whether
     * it takes work from there. Needs the Read level. With `REMOTE_FEATURE_AGENT_COMPANIONS`.
     */
    'agents.companions': {
      params: z.object({ agent: RemoteAgentOrigin }),
      result: z.object({
        companions: z
          .array(
            z.object({
              name: z.string().max(MAX_COMPANION_NAME),
              sessionId: z.string().nullable().optional(),
              projects: z.array(z.string().max(200)).max(200),
              all: z.boolean(),
              /** What it is doing (`REMOTE_FEATURE_COMPANION_WORK`): its chat's state, or paused. */
              state: z.enum(['idle', 'working', 'needs-you', 'paused']).optional(),
              /** It takes work from the calling computer's agents: the Message level and `companionWork` here. */
              takesWork: z.boolean().optional(),
            }),
          )
          .max(50),
      }),
    },
    /**
     * A project's sessions here for an agent on the calling computer, newest first; with `query`, those whose
     * conversation has it. Needs the Read level for that project. With `REMOTE_FEATURE_AGENTS`.
     */
    'sessions.find': {
      params: z.object({ projectId: ProjectId, query: z.string().trim().max(200).optional(), limit: z.number().int().min(1).max(30).default(10), agent: RemoteAgentOrigin }),
      result: z.object({ sessions: z.array(RemoteFoundSession) }),
    },
    /**
     * A session's brief, as session linking writes it, without its folder, for an agent on the calling computer. Needs
     * the Read level for its project, or Start for a session that asking session started here
     * (`REMOTE_FEATURE_AGENT_READ_STARTED`). Stateless, unlike `transcript.watch`. With `REMOTE_FEATURE_AGENTS`.
     */
    'session.brief': { params: z.object({ sessionId: SessionId, agent: RemoteAgentOrigin }), result: z.object({ brief: z.string() }) },
    /**
     * A message from an agent on the calling computer to a session it started or is linked with here: written as an agent message
     * (`writeAgentMessage`, with the calling computer's name) and steered into it: Claude reads it at its next step. Needs the Message level for
     * its project. With `REMOTE_FEATURE_AGENT_MESSAGES`.
     */
    'session.message': {
      params: z.object({
        sessionId: SessionId,
        text: Prompt,
        agent: RemoteAgentOrigin,
        /** The asking session waits for the reply: a wait back from the target is refused as a deadlock. */
        waits: z.boolean().optional(),
        /**
         * A relayed approval (`on_behalf_of_user`): the user allowed this exact text on a card on the calling computer
         * (`card`), or its rule let it go without one (`rule`). Taken only for a session that asking agent started here,
         * at the Message level, with the policy's `relayApprovals`; else refused, never sent as an agent's. This computer
         * writes the header itself, naming the calling computer. With `REMOTE_FEATURE_AGENT_RELAY`.
         */
        approval: z.enum(AGENT_MESSAGE_APPROVALS).optional(),
      }),
      result: z.object({}),
    },
    /** The last reply of a session the calling computer's agent started or is linked with here, as `session.message` checks. With `REMOTE_FEATURE_AGENT_MESSAGES`. */
    'session.reply': { params: z.object({ sessionId: SessionId, agent: RemoteAgentOrigin }), result: z.object({ reply: z.string().nullable() }) },
    /**
     * Links a session here with one on the calling computer (#419 phase 3), so their agents may message each other:
     * this computer keeps its own row of the link and enforces it. `peer.engineKey` is the calling computer's Remote
     * key, so this computer can tell whether it has it under Other computers and can message it back. `agent`: an
     * agent asked (link_session), else a person. Answers which way the link works from here: `in` (the peer may message
     * this session), `out` (this session may message the peer) or `both`. Refused when neither. With
     * `REMOTE_FEATURE_AGENT_LINKS`.
     */
    'links.create': {
      params: z.object({ sessionId: SessionId, peer: z.object({ sessionId: SessionId, title: z.string().max(200), engineKey: z.string().max(200).optional() }), agent: RemoteAgentOrigin.optional() }),
      /** `deviceId`: the id the calling computer gave this one, so it can check its own policy for messages back. */
      result: z.object({ direction: z.enum(['both', 'in', 'out']), deviceId: z.string().max(200).optional() }),
    },
    /**
     * The calling computer just paired with this one and asks to be paired back (#419 phase 4): this computer pairs with
     * its pair link, which then waits for Allow there. `started` is false when this computer has it already. From
     * Seshboard on another computer only. With `REMOTE_FEATURE_PAIR_BACK`.
     */
    'pair.back': { params: z.object({ link: z.string().trim().min(1).max(2_000) }), result: z.object({ started: z.boolean() }) },
    /** Pauses or resumes this computer's row of a link with the calling computer. Best effort. With `REMOTE_FEATURE_AGENT_LINKS`. */
    'links.update': { params: z.object({ sessionId: SessionId, peerSessionId: SessionId, paused: z.boolean() }), result: z.object({}) },
    /** Removes this computer's row of a link with the calling computer. Best effort. With `REMOTE_FEATURE_AGENT_LINKS`. */
    'links.remove': { params: z.object({ sessionId: SessionId, peerSessionId: SessionId }), result: z.object({}) },
    /** What changed in the session's checkout (its worktree when it has one), not committed yet: at most `REMOTE_CHANGED_FILES` files, and `error` says so when there are more. */
    'changes.get': {
      params: z.object({ sessionId: SessionId }),
      /** `folder`: the session's own folder from the top of the checkout, with `/`, empty for the top itself. The files' paths start at the top. */
      result: z.object({ branch: z.string().nullable(), files: z.array(RemoteChangedFile), error: z.string().nullable(), folder: z.string().max(4096).optional() }),
    },
    /** One changed file's unified diff, at most `REMOTE_DIFF_LINES` lines. Only files `changes.get` lists. */
    'changes.diff': { params: z.object({ sessionId: SessionId, path: z.string().min(1).max(4096) }), result: z.object({ diff: z.string(), truncated: z.boolean() }) },
    /**
     * Stages or unstages files, and puts files back to HEAD (new ones go to the Trash there), for a computer with Full
     * access; FORBIDDEN for anyone else (#551). Only files `changes.get` lists. A revert names the lines added and deleted
     * in each file as you saw them, and its `stamp`: CHANGED when one has others now. With `REMOTE_FEATURE_CHANGES_EDIT`.
     */
    'changes.stage': { params: z.object({ sessionId: SessionId, paths: z.array(z.string().min(1).max(4096)).min(1).max(REMOTE_CHANGED_FILES), staged: z.boolean() }), result: z.object({}) },
    'changes.revert': {
      params: z.object({ sessionId: SessionId, files: z.array(z.object({ path: z.string().min(1).max(4096), additions: z.number().int().min(0), deletions: z.number().int().min(0), stamp: z.string().max(100).optional() })).min(1).max(REMOTE_CHANGED_FILES) }),
      result: z.object({}),
    },
    /**
     * Reads a file of the session, to preview it: one Claude wrote with Write in this session, one in the session's
     * scratchpad, or (with `REMOTE_FEATURE_PROJECT_FILES`) one inside the session's own folder that git doesn't ignore
     * and that doesn't usually hold secrets. `path` is absolute or from the session's folder. Any other path is NOT_FOUND
     * with the same words, whether it exists or not. The shape of the app's `files.read`, with at most
     * `REMOTE_FILE_TEXT_BYTES` of text and an HTML page's images left out. With `REMOTE_FEATURE_FILES`.
     */
    'files.read': {
      params: z.object({ sessionId: SessionId, path: z.string().min(1).max(4096) }),
      result: z.object({ kind: z.enum(['markdown', 'html', 'code', 'text']), size: z.number(), content: z.string().nullable(), modified: z.number() }),
    },
    /** An image of the session (as `files.read` decides), as base64, up to `REMOTE_FILE_IMAGE_BYTES`. With `REMOTE_FEATURE_FILES`. */
    'files.image': {
      params: z.object({ sessionId: SessionId, path: z.string().min(1).max(4096) }),
      result: z.object({ mediaType: z.string(), data: z.string() }),
    },
    /**
     * Which of the paths a reply names `files.read` or `files.image` would open, so only those show as links. A yes or no
     * for each, in order: a path that is refused and one that isn't there get the same no. With `REMOTE_FEATURE_PROJECT_FILES`.
     */
    'files.resolve': {
      params: z.object({ sessionId: SessionId, paths: z.array(z.string().min(1).max(4096)).max(REMOTE_FILE_PATHS) }),
      result: z.object({ opens: z.array(z.boolean()) }),
    },
    /**
     * The files of the session's folder, for a computer with Full access; FORBIDDEN for anyone else (#551). Paths are
     * relative to that folder, with `/`, and only of files `files.read` would give: what git ignores and what usually holds
     * secrets is never named. NOT_FOUND for a session whose folder isn't shared (the home folder). `truncated` when there
     * are more than fit. With `REMOTE_FEATURE_FILES_BROWSE`, as the next two.
     */
    'files.list': { params: z.object({ sessionId: SessionId }), result: z.object({ files: z.array(BrowsedPath), truncated: z.boolean() }) },
    /** The same files by part of their name, best first, as Quick open lists them on that computer. */
    'files.search': {
      params: z.object({ sessionId: SessionId, query: z.string().max(500), limit: z.number().int().min(1).max(200).default(50) }),
      result: z.object({ files: z.array(BrowsedPath) }),
    },
    /**
     * Searches inside the same files: the app's `files.grep` without its limit (`REMOTE_GREP_LIMIT` always). A new search
     * of this computer with the same `searchId` cancels the one before. INVALID_QUERY for a regular expression that
     * doesn't compile.
     */
    'files.grep': {
      params: z.object({
        sessionId: SessionId,
        query: z.string().max(1000),
        regex: z.boolean().default(false),
        caseSensitive: z.boolean().default(false),
        wholeWord: z.boolean().default(false),
        include: z.string().max(2000).default(''),
        exclude: z.string().max(2000).default(''),
        searchId: z.string().max(100),
      }),
      result: z.object({
        matches: z.array(z.object({ path: BrowsedPath, line: z.number(), column: z.number(), length: z.number(), text: z.string(), textStart: z.number() })).max(REMOTE_GREP_LIMIT),
        files: z.number(),
        truncated: z.boolean(),
      }),
    },
    /**
     * Commits every change in the session's checkout, without a terminal. A failed commit (a hook said no) is not an
     * error: `output` has the last lines of what it printed. It never pushes. `staged` is whether the
     * window saw staged files (`REMOTE_FEATURE_CHANGES_EDIT`): true commits only what is staged, and fails when nothing
     * is any more. False commits as the computer's own Commit does: what is staged, or every change when nothing is.
     * `branch` is the one `changes.get` gave: CHANGED when another one is checked out now.
     */
    'changes.commit': {
      params: z.object({ sessionId: SessionId, message: z.string().trim().min(1).max(20_000), staged: z.boolean().optional(), branch: z.string().max(1_000).nullable().optional() }),
      result: z.discriminatedUnion('ok', [z.object({ ok: z.literal(true), sha: z.string() }), z.object({ ok: z.literal(false), output: z.string() })]),
    },
    /**
     * The git button of a session (#551), for a computer with Full access; FORBIDDEN for anyone else. Each is the app's own
     * request with that name, for the checkout the session works in, which this computer picks: with its git, its gh and
     * their logins. With `REMOTE_FEATURE_GIT`. This one is `worktree.status`; `readOnly` for a fork's pull request
     * Seshboard can't push to.
     */
    'git.status': { params: z.object({ sessionId: SessionId }), result: z.object({ status: WorktreeStatus, readOnly: z.boolean() }) },
    /** Runs in a terminal of the session, which `terminals.list` has. */
    'git.sync': { params: z.object({ sessionId: SessionId, action: GitSyncAction, seen: SeenCheckout.optional() }), result: z.object({ terminalId: z.string() }) },
    'git.commitMessage': { params: z.object({ sessionId: SessionId }), result: z.object({ message: z.string() }) },
    /** As `git.sync`, in a terminal; `changes.commit` is the one without, and says what `staged` is for. */
    'git.commit': { params: z.object({ sessionId: SessionId, message: z.string().trim().min(1).max(20_000), staged: z.boolean().optional(), seen: SeenCheckout.optional() }), result: z.object({ terminalId: z.string() }) },
    /** `base` left out: the default branch the project has there. */
    'git.prDraft': { params: z.object({ sessionId: SessionId, base: z.string().min(1).max(250).optional() }), result: PrDraft },
    /** Returns once it has started; `git.pr` reports to this computer. */
    'git.prCreate': {
      params: z.object({
        sessionId: SessionId,
        seen: SeenCheckout.optional(),
        // Shorter than the app's own: that computer puts the asking one's id in front.
        jobId: z.string().min(1).max(50),
        title: z.string().trim().min(1).max(1_000),
        body: z.string().max(2_000_000),
        base: z.string().min(1).max(250),
        draft: z.boolean().default(false),
        web: z.boolean().default(false),
      }),
      result: z.object({}),
    },
    'git.prFor': { params: z.object({ sessionId: SessionId }), result: z.object({ pr: WorktreePullRequest.nullable() }) },
    /** Not there on a Seshboard from before it: the asking computer then shows no repository. */
    'git.pages': { params: z.object({ sessionId: SessionId }), result: RepoPages.nullable() },
    'git.prReady': { params: z.object({ sessionId: SessionId, number: z.number().int().positive() }), result: z.object({}) },
    /** There is no event for a new read: while some run, the asking computer asks again. */
    'git.prChecks': { params: z.object({ sessionId: SessionId, afterPush: z.boolean().default(false) }), result: z.object({ checks: PrChecks.nullable() }) },
    'git.prCheckLogs': {
      params: z.object({ sessionId: SessionId, checks: z.array(z.object({ name: z.string().max(500), workflow: z.string().max(500), link: z.string().max(2_000) })).min(1).max(50) }),
      result: z.object({ logs: z.array(CheckLog) }),
    },
    /**
     * Clone from GitHub on the computer, in its own Clone into folder (`REMOTE_FEATURE_CLONE`): where it would go, and
     * whether its setting is on (`off` otherwise).
     */
    'projects.clonePlan': { params: z.object({ url: z.string().max(2_000), name: z.string().max(255).optional() }), result: ClonePlan },
    /** Clones and adds the project there; `projects.cloneProgress` reports to this connection, as on the computer. */
    'projects.clone': { params: z.object({ jobId: z.string().min(1).max(100), url: z.string().max(2_000), name: z.string().min(1).max(255) }), result: z.object({}) },
    'projects.cancelClone': { params: z.object({ jobId: z.string().min(1).max(100) }), result: z.object({}) },
    /** The pipelines a project can run there: the built-ins (unless hidden there), every project's, and its own. With `REMOTE_FEATURE_PIPELINES`. */
    'pipelines.list': { params: z.object({ projectId: ProjectId }), result: z.object({ pipelines: z.array(RemotePipeline) }) },
    /**
     * Runs a pipeline, as on the computer: from a session the list shows (it becomes the parent), or from New session
     * with a task in a project (a run row is the parent), with images and files as `session.create` takes them and the
     * message box's choices for the steps that don't set their own. With `REMOTE_FEATURE_PIPELINES`.
     */
    'pipelines.run': {
      params: z
        .object({
          pipelineId: z.string().min(1).max(100),
          parentSessionId: SessionId.optional(),
          projectId: ProjectId.optional(),
          task: Prompt.optional(),
          images: z.array(RemoteImage).max(REMOTE_MAX_IMAGES).default([]),
          files: z.array(RemoteFile).max(REMOTE_MAX_FILES).default([]),
        })
        .extend(RemoteSessionOptions.pick({ profileId: true, model: true, effort: true, permissionMode: true }).shape)
        .refine((p) => (p.parentSessionId ? !p.projectId && !p.task : p.projectId && p.task), 'From a session, or with a project and a task'),
      result: RunResult,
    },
    /** Continue: the step that waits for you starts (Push, with `message` as the commit message when given), or the run goes on after a stop. */
    'runs.continue': { params: RunParams.extend({ message: z.string().trim().min(1).max(5_000).optional() }), result: RunResult },
    /** Run this step again: a new round of the current step, in a new sub-session. */
    'runs.retryStep': { params: RunParams, result: RunResult },
    /** Another round: a verdict still asking for changes after its rounds sends them once more. */
    'runs.anotherRound': { params: RunParams, result: RunResult },
    /** Skip this step: the next one starts, or waits. */
    'runs.skipStep': { params: RunParams, result: RunResult },
    /** Stop the run: the step that works stops, and nothing starts after it. */
    'runs.stop': { params: RunParams, result: RunResult },
    /** Archives a run's tree (its parent and every sub-session) or unarchives it; refused while the run goes on. */
    'runs.archive': { params: RunParams.extend({ archived: z.boolean() }), result: z.object({}) },
    /** Push's card: the commit message Haiku wrote from the diff (once per run, unless `fresh`), the files and the branches. */
    'runs.pushPreview': { params: RunParams.extend({ fresh: z.boolean().default(false) }), result: z.object({ preview: PushPreview }) },
    /** Writes in a run row: the run gets a session of its own, in its folder, with the run's brief first. */
    'runs.write': { params: RunParams.extend({ text: Prompt }), result: z.object({ sessionId: z.string() }) },
    /** The engine's VAPID public key, for `pushManager.subscribe` (made the first time a phone asks). */
    'push.key': { params: z.object({}), result: z.object({ publicKey: z.string() }) },
    /**
     * Push to this device when a session needs you, finishes, or both; replaces what it had. With
     * `REMOTE_FEATURE_PUSH_KEY`: `vapid`, the key the subscription was made with (the device's own, shared by every
     * computer it is paired with), and `label`, what each push starts with (this computer's name, with more than one).
     */
    'push.subscribe': {
      params: z.object({
        subscription: RemotePushSubscription,
        needsYou: z.boolean(),
        finished: z.boolean(),
        /** Reminders that come due (Remind me later); left out by a phone from before: it follows `finished`. */
        reminders: z.boolean().optional(),
        /**
         * With `REMOTE_FEATURE_PUSH_AWAY`: the moments that push only while nobody uses this computer. Left out by a
         * phone from before, which gets every moment it asked for; a reminder left out follows `finished`.
         */
        onlyWhenAway: z.object({ needsYou: z.boolean().optional(), finished: z.boolean().optional(), reminders: z.boolean().optional() }).optional(),
        vapid: RemoteVapidKeys.optional(),
        label: z.string().trim().min(1).max(60).optional(),
        /** The companions (#424) whose pushes this device doesn't want, by id: its Settings' switch per companion. */
        mutedCompanions: z.array(z.string().max(100)).max(50).optional(),
      }),
      result: z.object({}),
    },
    'push.unsubscribe': { params: z.object({}), result: z.object({}) },
    /**
     * How a session stands with its profile's usage limit (null: not at one). With `REMOTE_FEATURE_LIMITS`;
     * `limits.changed` follows each change for the session the phone watches.
     */
    'limits.get': { params: z.object({ sessionId: SessionId }), result: z.object({ limit: RemoteLimitStanding.nullable() }) },
    /** Resume now: sends the session its resume message at once, as on the computer. */
    'limits.resume': { params: z.object({ sessionId: SessionId }), result: z.object({}) },
    /** Resume when it resets, on or off. */
    'limits.arm': { params: z.object({ sessionId: SessionId, armed: z.boolean() }), result: z.object({}) },
    /** Whether the app is on this device's screen now: no push while it is. Sent after hello and on each change. */
    'device.visibility': { params: z.object({ visible: z.boolean() }), result: z.object({}) },
    /**
     * What the calling computer may do here (`COMPUTER_ACCESS`), as Settings › Remote sets it on this one; always
     * `sessions` for a phone or a browser. `access.changed` follows each change. With `REMOTE_FEATURE_ACCESS`.
     * `browser`: whether it may ask for `browser.picture`; left out by a version without it.
     */
    'access.get': { params: z.object({}), result: z.object({ access: ReadAccess, browser: z.boolean().optional() }) },
    /**
     * A picture of the page the session's agent has open now (#551), for a computer that was given that apart from Full
     * access; FORBIDDEN for anyone else. Only the tab the agent opened itself, never one of yours: null when it has none.
     * `url` is without its user, password, query and hash, which can hold a sign-in. With `REMOTE_FEATURE_AGENT_BROWSER`.
     */
    'browser.picture': { params: z.object({ sessionId: SessionId }), result: z.object({ picture: z.object({ data: z.string(), mimeType: z.literal('image/jpeg'), url: z.string().max(2_000) }).nullable() }) },
    /** The dev servers a session runs now (#551), for a computer with Full access; FORBIDDEN for anyone else. With `REMOTE_FEATURE_SERVERS`. */
    'servers.list': { params: z.object({ sessionId: SessionId }), result: z.object({ servers: z.array(SessionServer) }) },
    /**
     * The terminals of the sessions in this computer's list (#551), for a computer with Full access; FORBIDDEN for anyone
     * else. `terminals.changed` follows. A stream shows one and types into it. With `REMOTE_FEATURE_TERMINALS`.
     */
    'terminals.list': { params: z.object({}), result: z.object({ terminals: z.array(TerminalInfo) }) },
    /** A shell in the session's folder, which this computer picks. */
    'terminals.open': { params: z.object({ sessionId: SessionId, ...TERMINAL_SIZE }), result: TerminalInfo },
    /** As `terminal.restart`, `terminal.stop` and `terminal.close` in the app's own contract. */
    'terminals.restart': { params: z.object({ id: z.string().max(100) }), result: TerminalInfo },
    'terminals.stop': { params: z.object({ id: z.string().max(100) }), result: z.object({}) },
    'terminals.close': { params: z.object({ id: z.string().max(100) }), result: z.object({}) },
    /**
     * Seshboard's updater there, for Seshboard on another paired computer; null where it can't be asked (a computer
     * without the app's main process). With `REMOTE_FEATURE_UPDATE`. The `app.update.*` methods answer FORBIDDEN to a
     * phone or a browser: only another computer may update this one, and each call is logged there with its name.
     */
    'app.update.get': { params: z.object({}), result: z.object({ update: RemoteAppUpdate.nullable() }) },
    /** Checks for a newer version now, even after a recent check. `app.update.changed` follows. */
    'app.update.check': { params: z.object({}), result: z.object({}) },
    /**
     * Checks now, downloads what it found and restarts into it: the connection closes until Seshboard runs again, and
     * its `hello` then has the new version. `idle` waits until none of its sessions works (`whenIdle`).
     */
    'app.update.install': { params: z.object({ when: z.enum(['now', 'idle']) }), result: z.object({}) },
    /** Stops waiting for idle. An update that already started goes on. */
    'app.update.cancel': { params: z.object({}), result: z.object({}) },
    /** A companion's session, started again when it has none: its id. With `REMOTE_FEATURE_COMPANIONS`. */
    'companion.start': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ sessionId: z.string() }) },
    /** Renames a companion; its session reads the new name when it starts next. With `REMOTE_FEATURE_COMPANIONS`. */
    'companion.rename': { params: z.object({ id: z.string().min(1).max(100), name: z.string().trim().min(1).max(MAX_COMPANION_NAME) }), result: z.object({}) },
    /** Pauses or resumes a companion: paused, it starts no sessions. With `REMOTE_FEATURE_COMPANIONS`. */
    'companion.pause': { params: z.object({ id: z.string().min(1).max(100), paused: z.boolean() }), result: z.object({}) },
    /** A companion's tokens (its chat and the sessions it started), today and over the last 7 days. With `REMOTE_FEATURE_COMPANIONS`. */
    'companion.activity': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ today: z.number(), week: z.number(), brief: z.object({ schedule: z.string().max(200), last: z.number().nullable(), working: z.boolean() }).optional() }) },
    'companion.lookNow': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ held: z.string().nullable() }) },
    /** Answers one of a companion's suggestions: Start sends it to the companion, Not now and Never put it away. */
    /** Answers one of a companion's questions (ask_user): a choice sends it the answer, Not now moves it under Later. `text` is your own words, with `REMOTE_FEATURE_COMPANION_OWN_ANSWER`. The other actions, and `until`, with `REMOTE_FEATURE_COMPANION_THREADS`. */
    'companion.question': { params: z.object({ id: z.string().min(1).max(100), questionId: z.string().min(1).max(100), action: z.enum(QUESTION_ACTIONS), choice: z.string().max(MAX_CHOICE).optional(), text: z.string().trim().min(1).max(MAX_OWN_ANSWER).optional(), until: z.number().nullable().optional() }), result: z.object({}) },
    /** `companions.later` and `companions.follow` from here. With `REMOTE_FEATURE_COMPANION_THREADS`. */
    'companion.later': { params: z.object({ id: z.string().min(1).max(100), item: z.string().min(1).max(600), until: z.number().nullable().optional() }), result: z.object({}) },
    'companion.follow': { params: z.object({ id: z.string().min(1).max(100), root: z.string().min(1).max(200), follow: z.boolean() }), result: z.object({}) },
    'companion.suggestion': { params: z.object({ id: z.string().min(1).max(100), suggestionId: z.string().min(1).max(100), action: z.enum(['start', 'not-now', 'never']) }), result: z.object({}) },
    /** A companion's notes, to read: its index, or one topic file by its path (`companionNotes.ts`). With `REMOTE_FEATURE_COMPANIONS`. */
    /** What you asked companions from a session (`@Nova …`) and their answers, oldest first. With `REMOTE_FEATURE_COMPANIONS`. */
    'companion.asks': { params: z.object({ sessionId: z.string().min(1).max(200) }), result: z.object({ asks: z.array(RemoteCompanionAsk).max(500) }) },
    'companion.notes': { params: z.object({ id: z.string().min(1).max(100), path: z.string().max(300).optional() }), result: z.object({ text: z.string().max(NOTE_FILE_MAX) }) },
    /** A companion's cards in its chat, newest first. With `REMOTE_FEATURE_COMPANION_CARDS`. */
    'companion.cards': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ cards: z.array(RemoteCompanionCard).max(200) }) },
    /** What one of its cards shows of a session, in order; with `index`, that part alone and whole. With `REMOTE_FEATURE_COMPANION_CARD_PARTS`. */
    'companion.cardParts': { params: z.object({ id: z.string().min(1).max(100), cardId: z.string().min(1).max(100), index: z.number().int().min(0).max(1000).optional() }), result: z.object({ parts: z.array(RemoteCardPart) }) },
    /** A button on one of its cards (Undo, Why?, Stop doing this, Change it, Just once, Discard…; `item`: one of the brief's cards; `label`: the button's words, to tell two that send a message apart). */
    'companion.cardAction': { params: z.object({ id: z.string().min(1).max(100), cardId: z.string().min(1).max(100), action: z.enum(['open-session', 'open-url', 'message', 'later', 'run-brief', 'undo', 'why', 'stop', 'discard', 'duty-off', 'review', 'once', 'change', 'keep', 'update', 'both', 'retry']), item: z.number().int().min(0).max(50).optional(), label: z.string().max(80).optional() }), result: z.object({}) },
    /** Its duties, with their status. */
    'companion.duties': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ duties: z.array(RemoteDuty).max(50) }) },
    /** Turns a duty on or off: the one setting a phone changes. */
    'companion.dutyOn': { params: z.object({ id: z.string().min(1).max(100), dutyId: z.string().min(1).max(100), on: z.boolean() }), result: z.object({}) },
    /** Try it now on a proposed duty (the proposal from its card, as it came): what you would get. Saves nothing. */
    'companion.tryDuty': { params: z.object({ id: z.string().min(1).max(100), proposal: z.string().min(2).max(8000) }), result: z.object({ run: RemoteDutyRun }) },
    /** Saves a proposed duty, which makes it live. */
    'companion.saveDuty': { params: z.object({ id: z.string().min(1).max(100), proposal: z.string().min(2).max(8000) }), result: z.object({ dutyId: z.string() }) },
    /** A reply from a companion's chat straight to one of its sessions, as your message there; the chat keeps a row of it. */
    // `quote`: the update it replies to; none from a job's thread (`REMOTE_FEATURE_THREAD_RELAY`). `sessionId`: one in the
    // list, or, with `REMOTE_FEATURE_COMPANION_RELAY_ANYWHERE`, any other the companion started, by its key.
    'companion.relay': { params: z.object({ id: z.string().min(1).max(100), sessionId: z.string().min(1).max(200), text: z.string().trim().min(1).max(MAX_PROMPT_LENGTH), mode: SendMode.optional(), images: z.array(RemoteImage).max(REMOTE_MAX_IMAGES).optional(), quote: z.object({ key: z.string().min(1).max(200), excerpt: z.string().max(2000) }).optional() }), result: z.object({}) },
    /** Follow a job's Up next without giving up the chat's transcript watch. */
    'companion.queue': { params: z.object({ chat: SessionId, sessionId: SessionId.nullable() }), result: z.object({}) },
    /** A companion chat's replies sent straight to its sessions, oldest first. */
    'companion.relays': { params: z.object({ sessionId: z.string().min(1).max(200) }), result: z.object({ relays: z.array(RemoteCompanionRelay).max(500) }) },
    /** What you have seen of a companion's jobs, the same as in the computer's windows. With `REMOTE_FEATURE_COMPANION_SEEN`. */
    'companion.seen': { params: z.object({ id: z.string().min(1).max(100) }), result: z.object({ seen: RemoteCompanionSeen }) },
    /** Marks jobs seen up to a time each (never back in time). With `REMOTE_FEATURE_COMPANION_SEEN`. */
    'companion.markSeen': { params: z.object({ id: z.string().min(1).max(100), seen: RemoteCompanionSeen }), result: z.object({}) },
    /** The triggers and the two switches over triggers and schedules; `automation.changed` follows each change. With `REMOTE_FEATURE_AUTOMATION`. */
    'automation.get': { params: z.object({}), result: RemoteAutomation },
    /**
     * Pauses or resumes one trigger. Resuming sends no answer for what came in meanwhile: the trigger's own choice, else
     * Triggers settings decide there (Ask starts, since nobody can answer a dialog from here). With `REMOTE_FEATURE_AUTOMATION`.
     */
    'automation.setTriggerPaused': { params: z.object({ id: z.string().min(1).max(100), paused: z.boolean() }), result: z.object({}) },
    /**
     * Turns all triggers, or all schedules, on or off. Off takes the choice (`off`: 1 hour, until tomorrow morning, or
     * until you turn it on); the computer works out the time in its own time zone. Turning on never answers the questions
     * the computer asks (what came in meanwhile, which schedules run): Triggers settings decide, and each schedule follows
     * its own Missed setting. With `REMOTE_FEATURE_AUTOMATION`.
     */
    'automation.setSwitch': { params: z.object({ what: z.enum(['triggers', 'schedules']), on: z.boolean(), off: z.enum(['hour', 'tomorrow', 'manual']).optional() }), result: z.object({}) },
    /**
     * The canvases of a session, or of a companion's chat: all it reaches there. In a companion's app only that
     * companion's (`appAccess.ts`). `canvases.changed` follows for this session until the connection ends. With
     * `REMOTE_FEATURE_CANVASES`, as the five below.
     */
    'canvases.list': { params: z.object({ sessionId: SessionId }), result: z.object({ canvases: z.array(RemoteCanvas).max(200) }) },
    /**
     * Opens one, and starts it when it isn't running. Never one that isn't trusted there (`UNTRUSTED`) or that someone
     * stopped (`HELD`). The handle is this connection's. `origin` is the canvas's address on that
     * computer (for links the page writes in full; it reaches nothing from here), and `path` its page on it.
     */
    'canvases.open': { params: z.object({ sessionId: SessionId, canvas: z.string().min(1).max(100) }), result: z.object({ handle: CanvasHandle, canvas: RemoteCanvas, origin: z.string().max(300), path: z.string().max(4_096), title: z.string().max(200).nullable() }) },
    /**
     * One request of an open canvas's page, to that canvas's own address and no other. That computer makes the request
     * itself: it sets the address, the origin and the cookies, and follows only redirects within the canvas
     * (`elsewhere` is one that leaves it). `path` in the answer is where it ended.
     */
    'canvases.request': {
      params: z.object({
        handle: CanvasHandle,
        method: z.string().regex(/^[A-Za-z]{1,20}$/),
        path: z.string().min(1).max(8_192),
        headers: z.array(z.tuple([z.string().max(200), z.string().max(8_192)])).max(100).default([]),
        body: z.string().max(REMOTE_CANVAS_UPLOAD_CHARS).default(''),
        /**
         * You tapped or typed in the page just before: `host.send` works for a moment, and asks on this device. Only from
         * an app that says it shows the question (`REMOTE_FEATURE_CANVAS_SEND`).
         */
        tapped: z.boolean().optional(),
      }),
      result: z.object({ request: z.string().max(100), status: z.number().int(), statusText: z.string().max(500), headers: z.array(z.tuple([z.string(), z.string()])), path: z.string(), elsewhere: z.string().max(8_192).nullable(), ...CanvasPiece }),
    },
    /** The next piece of an answer. It waits a while for one, and then says there is none yet (an empty `body`). */
    'canvases.read': { params: z.object({ handle: CanvasHandle, request: z.string().min(1).max(100) }), result: z.object(CanvasPiece) },
    /** Ends a request whose answer nobody reads any more. */
    'canvases.cancel': { params: z.object({ handle: CanvasHandle, request: z.string().min(1).max(100) }), result: z.object({}) },
    /** The page is closed: the canvas stops by itself after a while, as when a window closes it. */
    'canvases.close': { params: z.object({ handle: CanvasHandle }), result: z.object({}) },
    /** The answer to a `canvases.sendAsk` this connection was sent; NOT_FOUND once it was answered, or for another's. */
    'canvases.sendAnswer': { params: z.object({ askId: z.string().min(1).max(100), answer: CanvasSendChoice }), result: z.object({}) },
    /** The theme in use on the computer (null until the app showed one); `theme.changed` follows each change. With `REMOTE_FEATURE_THEME`. */
    'theme.get': { params: z.object({}), result: z.object({ theme: RemoteTheme.nullable() }) },
  },
  events: {
    'sessions.changed': RemoteSessions,
    'transcript.updated': RemoteTranscriptUpdate,
    'session.stream': StreamDelta,
    'upNext.changed': z.object({ sessionId: z.string(), queue: z.array(QueuedMessage) }),
    /**
     * Claude's answers to messages sent while it worked, of the session the phone watches: all of them, when the watch
     * starts and after each change. An older phone or computer has no listener for it and shows nothing.
     */
    'midTurnReplies.changed': z.object({ sessionId: z.string(), replies: z.array(MidTurnReply) }),
    /**
     * A session went on under another id (/clear starts a new transcript), once the new one is listed: to the phones that
     * watch it, and to every computer with Full access, for every session it is shown (its forwarded dev servers follow).
     */
    'session.idChanged': z.object({ from: z.string(), to: z.string() }),
    /** An answer to Ask about this session coming in, and its end: for the session the phone watches, and for questions it asked. */
    'session.ask': AskEvent,
    /** The asks from the session the phone watches changed (`companion.asks`). */
    'companion.asks': z.object({ sessionId: z.string(), asks: z.array(RemoteCompanionAsk).max(500) }),
    /** The relays of the companion chat the phone watches changed (`companion.relays`). */
    'companion.relays': z.object({ sessionId: z.string(), relays: z.array(RemoteCompanionRelay).max(500) }),
    /** What you have seen of a companion's jobs changed, in a window or on a phone (`companion.seen`). */
    'companion.seen': z.object({ id: z.string(), seen: RemoteCompanionSeen }),
    /** A companion's cards changed: all of them again, newest first (`companion.cards`). */
    'companion.cards': z.object({ id: z.string(), cards: z.array(RemoteCompanionCard).max(200) }),
    /** A profile's plan usage changed (a new check on the computer). */
    'usage.changed': z.object({ profileId: z.string(), usage: UsageSnapshot.nullable() }),
    /** The usage limit standing of the session the phone watches changed. */
    'limits.changed': z.object({ sessionId: z.string(), limit: RemoteLimitStanding.nullable() }),
    /** The catch-up of the session the phone watches changed. */
    'catchup.changed': z.object({ sessionId: z.string(), catchUp: CatchUp.nullable() }),
    /** A clone this connection started moved on (`projects.clone`). */
    'projects.cloneProgress': RemoteCloneProgress,
    /** The app icon colourway changed on the computer (as `appIcon` in hello): the open tab swaps its icons. */
    'app.icon': z.object({ key: z.string().max(50) }),
    /** A trigger, a switch or a schedule changed on the computer (`automation.get`). */
    'automation.changed': RemoteAutomation,
    /** The canvases of a session this connection listed changed (`canvases.list`): all of them again. */
    'canvases.changed': z.object({ sessionId: z.string(), canvases: z.array(RemoteCanvas).max(200) }),
    /** The canvas you just tapped here wants to send a message (`host.send`): this device asks you, and answers with `canvases.sendAnswer`. */
    'canvases.sendAsk': CanvasSendQuestion.extend({ askId: z.string(), handle: CanvasHandle }),
    /** That question is over: answered, or too late. */
    'canvases.sendDone': z.object({ askId: z.string() }),
    /** The canvas you just tapped here opens a conversation (`host.showSession`). */
    'canvases.showSession': z.object({ handle: CanvasHandle, sessionId: z.string() }),
    /** Someone picked another theme on the computer, or edited the one in use. */
    'theme.changed': RemoteTheme,
    /** Seshboard's updater there moved on (`app.update.get`); to paired computers only. */
    'app.update.changed': RemoteAppUpdate,
    /** What the paired computer that gets this may do here changed (`access.get`); to that computer only. */
    'access.changed': z.object({ access: ReadAccess, browser: z.boolean().optional() }),
    /** The full list whenever a terminal starts, exits or closes (`terminals.list`); to computers with Full access only. */
    'terminals.changed': z.object({ terminals: z.array(TerminalInfo) }),
    /** A pull request this computer asked for (`git.prCreate`) moved on; to that computer only. */
    'git.pr': PrProgress,
  },
} as const satisfies ContractShape;
export type RemoteContract = typeof remoteContract;

/** The only request a pairing phone can make, once it proved it scanned the QR code. */
export const remotePairContract = {
  requests: {
    /** Resolves once you click Allow on the Mac (fails with DENIED on Deny, a timeout or a closed dialog). */
    'pair.request': {
      params: z.object({ name: DeviceName }),
      result: z.object({ deviceId: z.string() }),
    },
  },
  events: {},
} as const satisfies ContractShape;
export type RemotePairContract = typeof remotePairContract;

// ---------------------------------------------------------------------------
// Settings › Remote, between the engine and the app's windows
// ---------------------------------------------------------------------------

/** The port Remote listens on, on this computer only (`127.0.0.1`); the tunnel forwards to it. */
export const REMOTE_DEFAULT_PORT = 47615;

/**
 * Where the remote app lives: one fixed HTTPS address, so a phone pairs once whatever the tunnel's address is, and
 * the app's code comes from Seshboard's own site rather than from the tunnel. The engine only accepts sockets
 * from this origin.
 */
export const REMOTE_APP_URL = 'https://seshboard.app/remote/';

/**
 * The remote app on the website's preview, built from `dev` by Cloudflare Pages. Development and beta builds also
 * accept sockets from it (`previewApp`), so the remote app's next version can be tried before it ships; a release
 * never does, so code that is only on `dev` can't talk to anyone's computer.
 */
export const REMOTE_PREVIEW_APP_URL = 'https://beta.seshboard.app/remote/';

/**
 * How a phone reaches this computer from anywhere:
 *  - `cloudflare`: a Cloudflare quick tunnel (`cloudflared`, no account; a new address each time it starts);
 *  - `ngrok`: an ngrok tunnel (an account; a fixed address with your ngrok domain);
 *  - `tailscale`: `tailscale serve`, only for your own devices on your tailnet (HTTPS certificates must be on);
 *  - `custom`: a tunnel or proxy you run yourself, forwarding your `https://` address to Remote's port.
 */
export const RemoteTunnel = z.enum(['cloudflare', 'ngrok', 'tailscale', 'custom']);
export type RemoteTunnel = z.infer<typeof RemoteTunnel>;

/** An `https://` origin, without a path. */
const HttpsOrigin = z.string().max(300).regex(/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/);

export const RemoteSettings = z.object({
  /** Allow access from my phone. */
  enabled: z.boolean(),
  tunnel: RemoteTunnel,
  /** `custom`: the public address that forwards to Remote's port. */
  customUrl: HttpsOrigin.nullable(),
  /** `ngrok`: your ngrok domain, for an address that doesn't change (`name.ngrok-free.app`). */
  ngrokDomain: z.string().max(253).regex(/^[A-Za-z0-9.-]+$/).nullable(),
  port: z.number().int().min(1024).max(65535),
  /** Agents across computers (#419): false turns agents' calls off both ways, for every paired computer. Left out: on. */
  agents: z.boolean().optional(),
  /** The most messages one session sends another in an hour (`MESSAGES_PER_HOUR` when left out). */
  agentMessagesPerHour: z.number().int().min(1).max(500).optional(),
  /** The most messages one session sends another without a prompt of yours in between (`MESSAGES_WITHOUT_YOU`). */
  agentMessagesWithoutYou: z.number().int().min(1).max(100).optional(),
});
export type RemoteSettings = z.infer<typeof RemoteSettings>;

/** A companion as its own app on a phone: which companion, and the name you gave the app. */
const CompanionAppName = z.object({ companionId: z.string(), name: z.string() });
export const RemoteStatus = z.object({
  /** False when this build doesn't offer Remote. */
  available: z.boolean(),
  settings: RemoteSettings,
  /** The remote app, for the QR codes. */
  appUrl: z.string(),
  /** The engine's public address while the tunnel runs (`https://…`). */
  address: z.string().nullable(),
  tunnel: z.object({
    state: z.enum(['off', 'starting', 'running', 'failed']),
    /** Why it failed, in the tool's own words when it said something. */
    message: z.string().nullable(),
  }),
  /** Which tunnel tools this computer has (`custom` needs none). */
  tools: z.object({ cloudflare: z.boolean(), ngrok: z.boolean(), tailscale: z.boolean() }),
  /** Why Remote isn't running when it should. */
  problem: z
    .discriminatedUnion('kind', [
      /** `suggestedPort`: the next port that was free when Remote tried to start (null: none nearby). */
      z.object({ kind: z.literal('port-in-use'), port: z.number(), suggestedPort: z.number().nullable().default(null) }),
      z.object({ kind: z.literal('tool-missing'), tunnel: RemoteTunnel }),
      z.object({ kind: z.literal('failed'), message: z.string() }),
    ])
    .nullable(),
  /** Paired devices: phones, browsers on a computer, and Seshboard on other computers. */
  devices: z.array(z.object({ id: z.string(), name: z.string(), kind: z.enum(['phone', 'browser', 'computer']).default('phone'), createdAt: z.number(), lastSeenAt: z.number().nullable(), /** A computer's: what its agents may do here (#419). */ agents: AgentPolicySchema.optional(), /** A computer's: what it may do here (#551). */ access: z.enum(COMPUTER_ACCESS).optional(), /** A computer's: it sees the pages agents open here. */ browser: z.boolean().optional(), /** A computer's: when it last saw one, `now` while it watches; null: never. */ sawPage: z.union([z.literal('now'), z.number()]).nullable().optional(), /** It is one companion's app on a phone: the companion, and what you called the app. */ app: CompanionAppName.nullable().optional() })),
  /** The projects you added, by the ids a paired computer knows them by, for a computer's agents' projects (#419). */
  agentProjects: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  connections: z.array(z.object({ deviceId: z.string(), name: z.string(), since: z.number() })),
  /** The computers that watch the page a session's agent has open here now, for the sign in that session's browser; `control`: it took the page over, and the agent's calls are refused. */
  watching: z.array(z.object({ sessionId: z.string(), name: z.string(), control: z.literal(true).optional() })).optional(),
  /**
   * Addresses that wait after refused handshakes (a revoked device, a used pairing link), until `until`; `attempts` failed
   * in a row. Behind one network every device shares its address, so a paired phone can wait too. Unblock clears them.
   */
  blocked: z.array(z.object({ address: z.string(), attempts: z.number(), until: z.number() })).default([]),
  /**
   * The tunnel came back with a new address that no paired device has used yet: a quick tunnel restarted (Cloudflare,
   * or ngrok without a domain). Settings › Remote then offers Reconnect a paired device. Never for an address that
   * stays the same (your own, ngrok with a domain, Tailscale).
   */
  addressChanged: z.boolean().default(false),
  pairing: z.object({
    offer: z.object({ expiresAt: z.number() }).nullable(),
    /** `back`: a computer this one just paired with pairs back (#419); the app asks with its own card. */
    request: z.object({ id: z.string(), name: z.string(), code: z.string(), expiresAt: z.number(), back: z.literal(true).optional(), /** It asks to be this companion's app, which gets that chat only. */ app: CompanionAppName.optional() }).nullable(),
    locked: z.boolean(),
  }),
});
export type RemoteStatus = z.infer<typeof RemoteStatus>;
