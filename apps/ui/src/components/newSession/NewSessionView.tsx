import { ViewHeader } from '../ViewHeader.tsx';
import { openSidePanelOnStart } from '../../state/sidePanelOnStart.ts';
import { CalendarClock, ChevronDown, Clock, CornerDownRight, Folder, FolderGit2, GitBranch, Info, Link2, ListEnd, MessageCircleQuestion, Play, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { newSessionHistory } from '../composer/promptHistory.ts';
import { AUTO_MODEL, menuChoices, describe as describeRule, notWithYet, PROVIDER_NAMES, remoteOnlyBranches, PROVIDER_SHORT_NAMES, projectOf, type OptionalProvider, type SessionProvider, type ContextItem, type Effort, type GithubIssueDetail, type ProviderFeature, type GithubPrDetail, type ImageAttachment, type LaterDraft, type LaterItem, type PermissionMode, type ProjectInspection, type Schedule, type QueueWaitFor, type SlashCommand, type WorktreeStatus } from '@seshboard/protocol/client';
import { useProvider, useProviderReadiness, useProviders } from '../../state/providersStore.ts';
import { ProviderUsage } from '../providers/ProviderUsage.tsx';
import { hasPlanUsage } from '../providers/quotaText.ts';
import { startAfterProfile } from '../providers/startable.ts';
import { askWhat, offersProjectProfile, switchNoticeFor, type SwitchNoticeState } from './providerSwitch.ts';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { ChoiceMenu } from './ChoiceMenu.tsx';
import { FolderPicker } from './FolderPicker.tsx';
import { NewSessionContext } from './NewSessionContext.tsx';
import { NEW_SESSION_GRID } from './newSessionLayout.ts';
import { contextRows, contextSections, defaultsLines } from './sessionContext.ts';
import { useNewSessionMode } from './useNewSessionLayout.ts';
import { AddProjectDialog } from '../projects/AddProjectDialog.tsx';
import { routeHint } from './route.ts';
import { filterBranches } from '../worktree/branchMenu.ts';
import { fastModeFace } from '../../lib/fastMode.ts';
import { basename, tildify } from '../../lib/format.ts';
import { findModelOption } from '../../lib/models.ts';
import { MODE_LABEL, nextMode, randomWorktreeName } from '../../lib/modes.ts';
import { thisComputerName } from '../../lib/platform.ts';
import { passFocusGate, useFocus } from '../../state/focusGate.ts';
import { trustRepository } from '../../state/repoTrust.ts';
import { useHomeFolder } from '../../state/homeStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { useKeptSessions } from '../../state/keptSessions.ts';
import { addToQueue, removeFromQueue, setAutoStart, setWaitFor, updateQueued, useLater } from '../../state/laterStore.ts';
import { useSchedules, saveEditedSchedule } from '../../state/schedulesStore.ts';
import { scheduleChanged, scheduleEdit, timingOf, type ScheduleTiming } from '../../state/scheduleEdit.ts';
import { goInHistory, useCanGoInHistory } from '../../state/navHistoryStore.ts';
import { ScheduleDialog } from '../schedules/ScheduleDialog.tsx';
import { openTriggerEditor } from '../../state/triggersStore.ts';
import { startRun, usePipelines } from '../../state/pipelinesStore.ts';
import { boxChoiceUse, keptRunAs, modelWord, pipelinesFor, runAsSteps } from '../../state/pipelines.ts';
import { rememberPipeline } from '../../state/lastPipeline.ts';
import { RunAsChip } from './RunAsChip.tsx';
import { RunAsSteps } from './RunAsSteps.tsx';
import { useStartAfter } from '../../state/startAfterStore.ts';
import { autoStartBlock, busyInFolder, busyInProject, promptLabel, queueSession, sameDraft } from '../../state/queue.ts';
import { useLinks } from '../../state/linksStore.ts';
import { usePaletteBus } from '../../state/paletteBus.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { addedProjects } from '../../state/projectList.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { markKept, useSessions } from '../../state/sessionsStore.ts';
import { inScope } from '../../state/sidebarRows.ts';
import { PromptChips } from '../savedPrompts/PromptChips.tsx';
import { useSavedPrompts } from '../savedPrompts/savedPromptsStore.ts';
import { Composer, type SentParts } from '../composer/Composer.tsx';
import { promptWithContext } from '../composer/contextItems.ts';
import { padTag, tagIndex } from '../composer/tags.ts';
import { StartButton } from './StartButton.tsx';
import { RunOnSwitch } from './RunOnSwitch.tsx';
import { RemoteNewSession } from '../computers/RemoteNewSession.tsx';
import { ClonePanel } from '../clone/ClonePanel.tsx';
import { CloneCancelled, useCloneJob, type CloneResult } from '../clone/useCloneJob.ts';
import { canClone, planLine } from '../clone/cloneModel.ts';
import { useClone, useCloneEnabled } from '../../state/cloneStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { THIS_COMPUTER } from '../../state/remoteRows.ts';
import { useRunOn } from '../../state/runOnStore.ts';
import { AutoWand } from '../composer/ComposerChips.tsx';
import { AUTO_OFF_NOTE, effectiveModel, modelChoices, modelLabel } from '../../lib/autoModel.ts';
import { focusStartBlock, startButtonState } from './startMenu.ts';
import { newDraftKey, newSessionDraftBanner, draftMessage } from '../../state/drafts.ts';
import { useDrafts, type ComposerDraft } from '../../state/draftsStore.ts';
import { DraftBanner } from '../drafts/DraftBanner.tsx';
import { FocusLine } from '../focus/FocusLine.tsx';
import { QueuedInProject } from '../queue/QueuedInProject.tsx';
import { waitForEntries } from '../queue/queueMenu.tsx';
import { Menu, useMenu } from '../Menu.tsx';
import { useMinute } from '../focus/useMinute.ts';
import { ComposerChipRow } from '../composer/ComposerChips.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { ProjectIcon, useProjectColor } from '../ProjectIcon.tsx';
import { OpenInButton } from '../OpenInButton.tsx';
import { CatchUpButton } from '../git/CatchUpButton.tsx';
import { UsageBand, useUsageLines } from '../UsageBand.tsx';
import { openUsage } from '../../state/usageViewStore.ts';
import { linkNoticeText } from './linkNotice.ts';
import { startFromGithub, useGithubStart, type GithubStartRequest } from '../../state/githubStartStore.ts';
import { usePrefetchBase } from './usePrefetchBase.ts';
import { useStartUnder } from '../../state/startUnderStore.ts';
import { currentCheckoutBlocked, forkCaution, linkBanner, NO_AUTOSTART, otherRepository, prBranch, readOnlyFork, startNote, startPrompt, takenWorktreeNames, uniqueWorktreeName, worktreeNameFor } from '../github/githubStart.ts';
import { chipItem, reasonLine } from '../github/githubText.ts';
import { activityByProject, latestBranches, orderProjects, tileStatus } from './projectTiles.ts';
import { tagHints, taggableProjects } from './projectTags.ts';
import { ProjectTagsIntro } from './ProjectTagsIntro.tsx';
import { addOrSelect } from './pathInput.ts';
import { branchLabel, branchNote } from './trayLabels.ts';
import { baseChoices } from './worktreeBases.ts';
import { branchBlocked, checkoutBranchFor, ELSEWHERE_NOTE, shouldPrewarm, startNewSession } from './startSession.ts';
import { carriedPicks, DEFAULTS_KEY, globalChoices, INITIAL_CHOICES, LAST_MODE_KEY, layeredDefaults, linkStartingChoices, losesModel, newSessionChoices, providerStart, readGlobals, readLastMode, sameDefaults, toProjectDefaults, type Choices } from './choices.ts';
import { INITIAL_QUESTION_CHOICES, isQuestionsFolder, QUESTION_DEFAULTS_KEY, QUESTION_LABEL, questionPatch, questionStartingChoices, readQuestionChoices, sessionOptions, type QuestionChoices } from '../../lib/questions.ts';
import type { BlockedReason } from '@seshboard/protocol/bridge';
import { BlockedError } from '../blocked/BlockedFix.tsx';
import { canMatchProfile, openSyncProfiles, useMissingProfile } from '../sync/MissingProfile.tsx';

/**
 * Starts a new Claude Code session. The prompt is the main thing; around it sit the project, the
 * profile, model, effort and permission mode, and the route the session takes (this checkout, another
 * branch or a worktree). Options start from the project's defaults; fields it leaves unset use the
 * choices last made here.
 */
/**
 * New session: on this computer (`LocalNewSession`), or, with another computer picked in Run on, on that one
 * (`RemoteNewSession`, docs/remote-access.md, keyed by computer so each keeps its own prompt). A computer that goes away
 * falls back to this one.
 */
export function NewSessionView() {
  const target = useRunOn((s) => s.target);
  const computer = useComputers((s) => (target === THIS_COMPUTER ? null : (s.status?.computers.find((c) => c.id === target && c.state === 'connected') ?? null)));
  const connection = useEngineConnection();
  if (computer) return <RemoteNewSession key={computer.id} client={connection.status === 'connected' ? connection.client : null} computer={computer} />;
  return <LocalNewSession />;
}

function LocalNewSession() {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const sessions = useSessions((s) => s.sessions);
  const companionFolders = useProjects((s) => s.companionFolders);
  const promptHistory = useMemo(() => newSessionHistory(sessions.values(), companionFolders), [sessions, companionFolders]);
  const baseRows = useRows((s) => s.rows);
  const select = useSessions((s) => s.select);
  const models = useHosts((s) => s.models);
  const commandsVersion = useHosts((s) => s.commandsVersion);
  const focusRequest = useSessions((s) => s.newSessionRequest);
  const live = useSessions((s) => s.live);
  const scope = usePreferences((s) => s.prefs.sessionScope);
  const archiveAfterDays = usePreferences((s) => s.prefs.archiveAfterDays);
  const autoModel = usePreferences((s) => s.prefs.autoModel);
  const projectOrder = usePreferences((s) => s.prefs.projectOrder);
  /** Project tags: New session opens on a quick question, and the `@` list picks the project. */
  const projectTagsOn = usePreferences((s) => s.prefs.projectTags);
  const projectTagsIntro = usePreferences((s) => s.prefs.projectTagsIntro === 'ask' && !s.prefs.projectTags);
  const newSessionMode = usePreferences((s) => s.prefs.newSessionMode);
  const newSessionModel = usePreferences((s) => s.prefs.newSessionModel);
  const newSessionEffort = usePreferences((s) => s.prefs.newSessionEffort);
  /** The model and effort Settings › New sessions sets, where the project and profile set none. */
  const globals = globalChoices({ newSessionModel, newSessionEffort });
  const view = useSessions((s) => s.view);
  const [cwd, setCwd] = useState<string | null>(null);
  /** The choices last made for a quick question, kept apart from those for projects. */
  const [questionChoices, setQuestionChoices] = useState<QuestionChoices>(INITIAL_QUESTION_CHOICES);
  /** The bolt: off every time, and kept out of the choices, so a project's defaults and drafts never carry it. */
  const [fastStart, setFastStart] = useState(false);
  // Before a folder is picked, the mode is already the one Settings sets.
  const [d, setD] = useState<Choices>(() => newSessionChoices(null, newSessionMode, INITIAL_CHOICES.permissionMode, globals));
  /** The permission mode last picked here or in the palette, for Settings › New sessions › Permission mode › Remember last. */
  const [lastMode, setLastMode] = useState<PermissionMode>(INITIAL_CHOICES.permissionMode);
  const [loaded, setLoaded] = useState(false);
  const [inspection, setInspection] = useState<ProjectInspection | null>(null);
  const [gitBranches, setGitBranches] = useState<{ current: string | null; branches: string[]; checkedOutElsewhere?: string[]; remoteBranches?: string[] }>({ current: null, branches: [] });
  /** Where the checkout stands: the remote a fresh worktree branches from, its default branch, and how far the upstream is ahead. */
  const [gitStatus, setGitStatus] = useState<WorktreeStatus | null>(null);
  const [worktreeName, setWorktreeName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  // Made up once and kept, so the name in the field is the one the worktree gets; a new one after each start.
  const [suggestedName, setSuggestedName] = useState(randomWorktreeName);
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  const [draftPrompt, setDraftPrompt] = useState('');
  /** The project picked with `@`: its tag is in the text while New session works in it. */
  const [taggedRoot, setTaggedRoot] = useState<string | null>(null);
  /** The images in the message box, which go to the queue with the prompt. */
  const [draftAttachments, setDraftAttachments] = useState<ImageAttachment[]>([]);
  /** The context chips in the message box (files, folders, pasted text), which go to the queue as chips. */
  const [draftContext, setDraftContext] = useState<ContextItem[]>([]);
  /** The prompt was left here earlier (in the drafts store, per project): say so above the box, with Discard. */
  const [restored, setRestored] = useState<ComposerDraft | null>(null);
  const [addAsProject, setAddAsProject] = useState(true);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  /** A profile chosen for this session only (null: the project's, else the default). */
  const [profileOverride, setProfileOverride] = useState<string | null>(null);
  /** Switching to another provider's profile turned something off: the notice in the box, with Back. */
  const [switched, setSwitched] = useState<SwitchNoticeState | null>(null);
  /** The project whose profile was just set from the hint's link: the hint says it now comes from its defaults. */
  const [profileSavedFor, setProfileSavedFor] = useState<string | null>(null);
  /**
   * A profile picked by hand, or asked for when New session opened (Copilot is ready's Start): picking a project or a
   * draft loading after it doesn't undo it, until another profile is picked.
   */
  const pinnedProfile = useRef<string | null>(null);
  // A provider profile's (GitHub Copilot's) own model and mode, picked here for this session. Null until picked: the
  // project's and profile's defaults then decide ('' is the provider's own default model).
  const [providerModel, setProviderModel] = useState<string | null>(null);
  /** The effort for the provider's model, when it takes one ('' is the model's own). */
  const [providerEffort, setProviderEffort] = useState<Effort | '' | null>(null);
  const [providerMode, setProviderMode] = useState<PermissionMode | null>(null);
  /**
   * A queued item or a schedule opened here: its model, effort and mode for another provider's chips too. Which set
   * applies follows its profile.
   */
  const restoreProviderChoices = (draft: { model?: string | null; effort?: Effort | null; permissionMode?: PermissionMode | null }) => {
    setProviderModel(draft.model ?? '');
    setProviderEffort(draft.effort ?? '');
    setProviderMode(draft.permissionMode ?? null);
  };
  /** Back to the defaults for another provider's model, effort and mode. */
  const forgetProviderChoices = () => {
    setProviderModel(null);
    setProviderEffort(null);
    setProviderMode(null);
  };
  /** Run as (#179): the pipeline Start runs with the prompt as its task, or null for one session. Kept with the draft. */
  const [runAsId, setRunAsId] = useState<string | null>(null);
  /** Run as › Orchestrator (docs/orchestrator.md): Start makes the session the project's orchestrator. */
  const [orchestrate, setOrchestrate] = useState(false);
  /** The steps line's Change: opens the Run as menu. */
  const [runAsMenu, setRunAsMenu] = useState(0);
  const profiles = useProfiles((s) => s.profiles);
  const defaultProfile = useProfiles((s) => s.defaultId);
  /**
   * The folder the user changed options for: until the folder changes, late-arriving defaults never override their choices.
   * `undefined` while nothing was changed, so changes made before a folder is picked (`null`) count too.
   */
  const touchedFor = useRef<string | null | undefined>(undefined);
  /** The choices set by hand in this visit (see `carriedPicks`): picking another project keeps them over its defaults. */
  const picked = useRef<Partial<Choices>>({});
  /** Another provider's model, effort or mode was picked by hand: picking another project keeps them too. */
  const providerPicked = useRef(false);
  /** Something else chose the folder and the choices (a link, a queued item, a schedule): earlier picks no longer apply. */
  const forgetPicks = () => {
    picked.current = {};
    providerPicked.current = false;
    pinnedProfile.current = null;
  };
  /** A `seshboard://` link chose the folder (or chose to leave it empty): the remembered or preferred folder must not fill it. */
  const folderFromLink = useRef(useClone.getState().form !== null);
  const linkRequest = useLinks((s) => s.newSession);
  const tabDraft = useLinks((s) => s.tabDraft);
  const [linkedDraftId, setLinkedDraftId] = useState<string | null>(null);
  /** Replaces the prompt: a link's prompt, or clearing it. */
  const [preset, setPreset] = useState<{ text: string; attachments?: ImageAttachment[]; context?: ContextItem[]; seq: number } | undefined>(undefined);
  const presets = useRef(0);
  /** The prompt came from a link and hasn't been sent or cleared: its length, to say so under the message box. */
  const [linkPrompt, setLinkPrompt] = useState<number | null>(null);
  /** The link's prompt came from a site action in the browser, not a `seshboard://` link. */
  const [linkPromptFrom, setLinkPromptFrom] = useState<'browser' | undefined>(undefined);
  /** A link's `repo`: being looked up, or not found among your checkouts. */
  const [linkRepo, setLinkRepo] = useState<{ repo: string; state: 'looking' | 'missing' } | null>(null);
  /** The link named no folder: rather than guess, the folder is left empty and the picker opens. */
  const [linkNoFolder, setLinkNoFolder] = useState(false);
  const [pickerRequest, setPickerRequest] = useState(0);
  /** Add project…: the dialog onboarding uses, here picking what it adds. */
  const [addingProject, setAddingProject] = useState(false);
  /** An `autostart` link's prompt, sent as soon as its folder and the project's defaults are in place. */
  const [pendingStart, setPendingStart] = useState<string | null>(null);
  /** An `autostart` link is waiting: its choices never take the permission mode you last picked (see `linkStartingChoices`). */
  const autostarting = pendingStart !== null;
  /** Why the folder couldn't be checked (the engine call failed). */
  const [inspectError, setInspectError] = useState<string | null>(null);
  /**
   * A queued item is open (Edit in New session): the box is the item's, not New session's prompt for the project,
   * which is left as it was. Edits are kept on the item; it stays queued until it starts (which takes it off).
   */
  const [fromLater, setFromLater] = useState<LaterItem | null>(null);
  /**
   * A schedule is open (Edit…): the box holds its prompt and choices, apart from New session's own prompt. Nothing is
   * kept until Save schedule; Start ▾ offers it instead of Schedule….
   */
  const [fromSchedule, setFromSchedule] = useState<Schedule | null>(null);
  /** The open schedule's name and timing, as Change timing… left them; Save keeps them with the prompt. */
  const [scheduleTiming, setScheduleTiming] = useState<ScheduleTiming | null>(null);
  /** Change timing… is open. */
  const [timingOpen, setTimingOpen] = useState(false);
  /** The schedule dialog is open, with the draft it will run. */
  const [scheduling, setScheduling] = useState<LaterDraft | null>(null);
  const scheduleRequest = useSchedules((s) => s.request);
  /** Opened with Schedule a session (Upcoming): Start ▾ is on Schedule…, and Enter opens the schedule dialog. */
  const [scheduleFirst, setScheduleFirst] = useState(false);
  const scheduleFirstRequest = useSchedules((s) => s.scheduleFirst);
  /** Edits to the open queued item not saved yet: they go to the item a moment after you stop, or when you leave it. */
  const unsavedQueued = useRef<{ id: string; draft: LaterDraft; timer: ReturnType<typeof setTimeout> } | null>(null);
  /** What the prompt would wait for once queued, when changed with "Wait for…"; null: the item's own, else its project. */
  const [queueWait, setQueueWait] = useState<QueueWaitFor | null>(null);
  /** Start by itself, when changed here; null: the item's own, else off. Never remembered for the next item. */
  const [queueAuto, setQueueAuto] = useState<boolean | null>(null);
  /** Opened with Start after this one…: the session it follows. Add to queue leads while Wait for still says it. */
  const [startAfterId, setStartAfterId] = useState<string | null>(null);
  /** Start session from a selection: the session the text came from, which the new one goes under once it starts. */
  const [parent, setParent] = useState<{ sessionId: string; label: string } | null>(null);
  const startAfterRequest = useStartAfter((s) => s.request);
  const waitMenu = useMenu();
  /** Start anyway in Start's menu sends what is in the box, without asking again. */
  const [submitRequest, setSubmitRequest] = useState(0);
  /**
   * Filled in from an issue or pull request (⌥↩ in the # list, the palette, a link): the request, the item once gh has
   * read it, or why it can't be used. Cleared when the prompt is, the project changes or the session starts.
   */
  const [fromGithub, setFromGithub] = useState<{ request: GithubStartRequest; issue: GithubIssueDetail | null; pr: GithubPrDetail | null; error: string | null; loading: boolean } | null>(null);
  const githubRequest = useGithubStart((s) => s.request);
  const startUnderRequest = useStartUnder((s) => s.request);
  /** A link's issue or pull request, waiting for the link's folder (a `repo` is looked up first). */
  const [linkGithub, setLinkGithub] = useState<{ type: 'issue' | 'pr'; ref: string; prompt: string | null; autostart: boolean; from?: 'browser' } | null>(null);
  // Clone from GitHub: the form (kept in the store, so Run on can move it to another computer) and its clone here.
  const cloneEnabled = useCloneEnabled();
  const cloneForm = useClone((s) => s.form);
  const cloneRequest = useClone((s) => s.request);
  const cloneJob = useCloneJob(client, cloneForm?.url ?? '', cloneForm?.name ?? '');
  /** A request that said which repository (the palette, a link, the folder field): clone as soon as the plan is in. */
  const [cloneSoon, setCloneSoon] = useState(false);
  /** The folder picked before the clone form opened, to go back to when it closes without a clone. */
  const beforeClone = useRef<string | null>(null);
  /** The view's width picks the layout (`newSessionLayout`); the CSS follows the same breakpoints. */
  const viewRef = useRef<HTMLDivElement>(null);
  const layoutMode = useNewSessionMode(viewRef);
  const focus = useFocus();
  const atLimit = focus.limit !== null && focus.count >= focus.limit;
  /** Strict at the limit: Start waits (⌘↵ still asks, with the queue offered), Add to queue stays in Start's menu. */
  const startBlocked = focusStartBlock(focus);
  const now = useMinute();
  const laterRequest = useLater((s) => s.request);

  const projects = useProjects((s) => s.projects);
  const projectFilter = useProjects((s) => s.filter);
  const newSessionIn = useProjects((s) => s.newSessionIn);
  const reloadProjects = useProjects((s) => s.reload);
  const yours = useMemo(() => addedProjects(projects), [projects]);
  const folders = useMemo(() => yours.filter((p) => p.exists).map((p) => p.root), [yours]);
  const home = useHomeFolder();
  const project = cwd ? projects.get(cwd) : undefined;
  const questionsDir = useProjects((s) => s.questionsDir);
  /** Quick question picked: the scratch folder, with no git and no project to add or keep defaults for. */
  const question = isQuestionsFolder(cwd, questionsDir);
  const options = sessionOptions(question);
  const isProject = project?.added ?? false;
  const projectProfile = project?.profileId && profiles.some((p) => p.id === project.profileId) ? project.profileId : null;
  const profileId = (profileOverride && profiles.some((p) => p.id === profileOverride) ? profileOverride : null) ?? projectProfile ?? defaultProfile;
  // A queued prompt, schedule or draft can name a profile that isn't here: nothing starts with another one until you pick it.
  const missingProfile = useMissingProfile(profileOverride);
  // Who runs the session follows from its profile: Claude Code, or another provider's (GitHub Copilot) with its own login.
  const chosenProvider = profiles.find((p) => p.id === profileId)?.provider ?? 'claude';
  const runWith: OptionalProvider | null = chosenProvider === 'claude' ? null : chosenProvider;
  // The plan usage on the tray, in one line for its folded chip's menu (Claude Code's profiles only).
  const planUsage = hasPlanUsage(runWith ?? 'claude');
  const usageLines = useUsageLines(planUsage ? profileId : null, planUsage);
  const runWithInfo = useProvider(runWith);
  const readiness = useProviderReadiness(runWith ? profileId : null);
  /** The project's defaults, then the profile's: picking another profile brings its defaults, until the user changes something. */
  const sessionDefaults = layeredDefaults(isProject ? project!.defaults : null, profiles.find((p) => p.id === profileId)?.defaults);
  /** The provider's own modes (Copilot's). */
  const runWithModes = runWithInfo?.modes ?? [];
  /** The provider's model, effort and mode: the ones picked, else the defaults, with the mode New session starts in. */
  const providerChoices = providerStart(
    { model: providerModel, effort: providerEffort, permissionMode: providerMode },
    sessionDefaults,
    d.permissionMode,
    { models: readiness?.models ?? [], modes: runWithModes, effort: runWithInfo?.supports.includes('effort') ?? false },
  );
  const runWithModel = providerChoices.model;
  const runWithMode = providerChoices.permissionMode;
  const providerEffortShown = providerChoices.effort;
  /** The provider's model, when it takes an effort and its provider has the setting (its Auto never does). */
  const providerEffortModel = runWithModel && runWithInfo?.supports.includes('effort') ? readiness?.models.find((m) => m.value === runWithModel && m.supportsEffort) : undefined;
  /** Who works in the folder, in the copy around the box. */
  const agent = runWith ? PROVIDER_SHORT_NAMES[runWith] : 'Claude';
  const catalog = useProviders((s) => s.providers);
  /** Why the provider can't start a session here: its own sign-in or install message, or that it is still being asked. */
  /** Another provider doesn't have this one of Claude Code's features yet (a worktree, a branch, a pipeline). */
  const lacks = (feature: ProviderFeature) => runWith !== null && !(runWithInfo?.supports.includes(feature) ?? false);
  const noWorktree = lacks('worktree');
  const noBranch = lacks('branch');
  const noPipeline = lacks('pipeline');
  const providerBlocked = runWith && readiness ? (readiness.error ?? readiness.status?.problem ?? (readiness.status ? null : `Checking ${PROVIDER_NAMES[runWith]}…`)) : null;
  /** It hasn't said yet whether it can start one here, and with which models. */
  const providerChecking = runWith !== null && readiness !== null && !readiness.status && !readiness.error;
  /** Only its login is missing: Sign in shows under the box, which opens once it is done. */
  const signInTo = useMemo<BlockedReason | null>(
    () => (runWith && profileId && readiness?.status?.needsSignIn ? { code: 'sign-in', about: { profile: profileId, agent: PROVIDER_NAMES[runWith] } } : null),
    [runWith, profileId, readiness?.status?.needsSignIn],
  );
  const defaultsKey = JSON.stringify(sessionDefaults);
  /** What a session here starts from: a quick question's own choices, else the project's and profile's defaults, with the mode Settings says (a link's never skips permission prompts). */
  const firstChoices = (): Choices =>
    question ? questionStartingChoices(questionChoices) : autostarting ? linkStartingChoices(globals, sessionDefaults, newSessionMode) : newSessionChoices(sessionDefaults, newSessionMode, lastMode, globals);
  /** The picked folder's colour: the message box's frame, matching its tile. */
  const projectColor = useProjectColor(project, cwd);
  const lastBranches = useMemo(() => latestBranches(sessions.values()), [sessions]);
  // The sessions the sidebar lists (sessions from other apps only when the scope shows them): the
  // tiles' status lines and "Pick up in" come from these.
  const kept = useKeptSessions();
  const rows = useMemo(() => markKept(baseRows, kept).filter((row) => inScope(row, scope)), [baseRows, kept, scope]);
  const activity = useMemo(() => activityByProject(rows), [rows]);
  const ordered = useMemo(
    () => orderProjects(folders, projectOrder, (root) => Math.max(projects.get(root)?.lastActivity ?? 0, activity.get(root)?.lastActivity ?? 0) || null),
    [folders, projectOrder, projects, activity],
  );
  const statusOf = (root: string) => tileStatus(activity.get(root), projects.get(root)?.lastActivity ?? null, Date.now());

  // Restore the last folder and the mode picked last. Other choices are not remembered: every session starts from its project's defaults.
  useEffect(() => {
    if (!client || loaded) return;
    let cancelled = false;
    // Quick question choices are optional: without them, a question starts from the initial ones.
    const questionStored = client.call('appState.get', { key: QUESTION_DEFAULTS_KEY }).then(({ value }) => value, () => null);
    const lastModeStored = client.call('appState.get', { key: LAST_MODE_KEY }).then(({ value }) => value, () => null);
    Promise.all([client.call('appState.get', { key: DEFAULTS_KEY }), questionStored, lastModeStored]).then(
      ([{ value }, questionValue, lastModeValue]) => {
        if (cancelled) return;
        const stored = readGlobals(value);
        setQuestionChoices(readQuestionChoices(questionValue));
        setLastMode(readLastMode(lastModeValue));
        // With project tags on, New session opens on a quick question (below), never on the last project.
        if (!folderFromLink.current && !usePreferences.getState().prefs.projectTags) setCwd((current) => current ?? stored.cwd);
        setLoaded(true);
      },
      // Without the remembered choices, start from the initial ones rather than never getting going.
      () => !cancelled && setLoaded(true),
    );
    return () => {
      cancelled = true;
    };
  }, [client, loaded]);
  const forgetUnsavedQueued = () => {
    if (unsavedQueued.current) clearTimeout(unsavedQueued.current.timer);
    unsavedQueued.current = null;
  };
  const saveQueued = () => {
    const pending = unsavedQueued.current;
    forgetUnsavedQueued();
    if (pending) void updateQueued(pending.id, pending.draft).catch(() => {});
  };
  useEffect(() => saveQueued, []);
  /**
   * Back from a queued item to New session: the item keeps its edits, and the box shows the project's own prompt
   * again (remounting the composer reads it from the drafts store), with its choices or the project's defaults.
   */
  const leaveQueued = () => {
    saveQueued();
    setFromLater(null);
    setFromSchedule(null);
    setQueueWait(null);
    setQueueAuto(null);
    setStartAfterId(null);
    setParent(null);
    setPreset(undefined);
    setDraftPrompt('');
    touchedFor.current = undefined;
    forgetPicks();
    forgetProviderChoices();
    setProfileOverride(null);
    setD(firstChoices());
  };
  // New session asked for again while a queued item is open (the + button, ⌘N, a project's unsent prompt): back
  // to New session's own prompt. Opening a queued item asks for it too, and is handled below.
  const seenFocusRequest = useRef(focusRequest);
  useEffect(() => {
    if (focusRequest === seenFocusRequest.current) return;
    seenFocusRequest.current = focusRequest;
    // New session asked for plainly (not through Schedule a session, taken below): Start is Start again.
    if (!useSchedules.getState().scheduleFirst) setScheduleFirst(false);
    if ((fromLater && !useLater.getState().request) || (fromSchedule && !useSchedules.getState().request)) leaveQueued();
    // With project tags on, an empty New session opens without a project again. A folder asked for comes after this.
    else if (projectTagsOn && questionsDir && !draftPrompt.trim() && !useProjects.getState().newSessionIn) setCwd(questionsDir);
  }, [focusRequest]);
  // Schedule a session: taken once, after the request above, which comes with it.
  useEffect(() => {
    if (!scheduleFirstRequest) return;
    useSchedules.setState({ scheduleFirst: false });
    setScheduleFirst(true);
  }, [scheduleFirstRequest]);

  // Copilot is ready's Start a Copilot session: this profile, for this session only.
  const newSessionProfile = useProjects((s) => s.newSessionProfile);
  useEffect(() => {
    if (!newSessionProfile) return;
    pinnedProfile.current = newSessionProfile;
    setProfileOverride(newSessionProfile);
    setSwitched(null);
    useProjects.getState().startWith(null);
  }, [newSessionProfile]);

  // The palette or Projects view asked for a folder (a session's git menu: in a new worktree).
  /** The folder that was asked for in a new worktree, or as it is, until its defaults are in or the user changes something. */
  const workspaceFor = useRef<{ folder: string; workspace: 'worktree' | 'current' } | null>(null);
  useEffect(() => {
    if (!newSessionIn) return;
    if (fromLater || fromSchedule) leaveQueued();
    const { newSessionWorkspace, newSessionPrompt } = useProjects.getState();
    workspaceFor.current = newSessionWorkspace ? { folder: newSessionIn, workspace: newSessionWorkspace } : null;
    setCwd(newSessionIn);
    // Home's start box: the text after the project's name is the prompt, for you to check and send.
    if (newSessionPrompt) {
      setRestored(null);
      setPreset({ text: newSessionPrompt, seq: ++presets.current });
      setDraftPrompt(newSessionPrompt);
    }
    useProjects.getState().startIn(null);
  }, [newSessionIn]);
  useEffect(() => {
    // Only fills an empty field. A project filtered in the sidebar is the natural default; with project tags on, a quick question.
    const preferred = projectTagsOn ? questionsDir : projectFilter && folders.includes(projectFilter) ? projectFilter : folders[0];
    if (loaded && !cwd && preferred && !folderFromLink.current) setCwd((c) => c ?? preferred);
  }, [loaded, folders, cwd, projectFilter, projectTagsOn, questionsDir]);
  // A `seshboard://new-session` link: fill in its folder and prompt. Unless it says `autostart`, nothing
  // is sent; the user reads it and presses Enter.
  useEffect(() => {
    if (!linkRequest) return;
    const link = useLinks.getState().take();
    if (!link) return;
    setLinkedDraftId(useLinks.getState().tabDraft?.id ?? null);
    if (fromLater || fromSchedule) leaveQueued();
    // The store has already turned a project name into its folder.
    folderFromLink.current = true;
    touchedFor.current = undefined;
    forgetPicks();
    forgetProviderChoices();
    setProfileOverride(null);
    setAddAsProject(true);
    setCwd(link.cwd);
    setLinkRepo(link.repo ? { repo: link.repo, state: 'looking' } : null);
    setLinkNoFolder(!link.cwd && !link.repo);
    if (!link.cwd && !link.repo) setPickerRequest((n) => n + 1);
    // An issue or pull request: filled in once its folder is known (below), and never started on its own.
    const githubType = link.issue ? 'issue' : link.pr ? 'pr' : null;
    setLinkGithub(githubType ? { type: githubType, ref: (link.issue ?? link.pr)!, prompt: link.prompt, autostart: link.autostart, from: link.from } : null);
    setFromGithub(null);
    if (githubType) {
      setPendingStart(null);
      return;
    }
    // Starting needs a folder the link chose; a link without one waits for the user like any other.
    setPendingStart(link.autostart && link.prompt && (link.cwd || link.repo) ? link.prompt : null);
    if (link.prompt) {
      setRestored(null);
      setPreset({ text: link.prompt, seq: ++presets.current });
      setDraftPrompt(link.prompt);
      setLinkPrompt(link.prompt.length);
      setLinkPromptFrom(link.from);
    }
  }, [linkRequest]);
  // Start after this one…: the session's project (through `startIn`, above), Wait for that session, Start by itself on.
  useEffect(() => {
    if (!startAfterRequest) return;
    const request = useStartAfter.getState().take();
    if (!request) return;
    if (fromLater || fromSchedule) leaveQueued();
    setCwd(request.root);
    setQueueWait({ kind: 'session', sessionId: request.sessionId });
    setQueueAuto(true);
    setStartAfterId(request.sessionId);
    // A provider session's follow-up starts with that provider (picking another still works); Claude Code's keeps the project's profile, also over a pin from before.
    const pin = startAfterProfile(request.profileId, profiles, catalog);
    pinnedProfile.current = pin;
    setProfileOverride(pin);
    setSwitched(null);
  }, [startAfterRequest]);
  // New session from selection: the session's project (through `startIn`, above, as its defaults say), the text quoted
  // with the line that says where it came from (the session's link), and the session to go under. A quick question or a
  // companion's chat has no project: the picker opens. Nothing starts until you press Start.
  useEffect(() => {
    if (!startUnderRequest) return;
    const request = useStartUnder.getState().take();
    if (!request) return;
    if (fromLater || fromSchedule) leaveQueued();
    if (!request.root) {
      folderFromLink.current = true;
      setCwd(null);
      setPickerRequest((n) => n + 1);
    }
    setRestored(null);
    setPreset({ text: request.prompt, context: request.context, seq: ++presets.current });
    setDraftPrompt(request.prompt);
    setParent(request.parent);
  }, [startUnderRequest]);
  // New session from an issue or pull request: its project, then (once gh has read it) the worktree, chip and prompt.
  // Like a link's, it never starts on its own.
  useEffect(() => {
    if (!githubRequest) return;
    const request = useGithubStart.getState().take();
    if (!request) return;
    if (fromLater || fromSchedule) leaveQueued();
    folderFromLink.current = true;
    touchedFor.current = undefined;
    forgetPicks();
    forgetProviderChoices();
    setProfileOverride(null);
    setPendingStart(null);
    setLinkRepo(null);
    setLinkNoFolder(false);
    setLinkPrompt(null);
    setCwd(request.root);
    setFromGithub({ request, issue: null, pr: null, error: null, loading: true });
  }, [githubRequest]);
  const githubLoading = fromGithub?.loading ? fromGithub.request : null;
  useEffect(() => {
    if (!client || !githubLoading) return;
    const request = githubLoading;
    const { root, type, ref } = request;
    let cancelled = false;
    const fail = (error: string) => !cancelled && setFromGithub((current) => (current?.request === request ? { ...current, error, loading: false } : current));
    void (async () => {
      const [status, found] = await Promise.all([
        client.call('github.status', { root }).catch(() => null),
        type === 'pr'
          ? client.call('github.pr', { root, ref }).then(({ pr, reason, message }) => ({ item: pr, reason, message }))
          : client.call('github.issue', { root, ref }).then(({ issue, reason, message }) => ({ item: issue, reason, message })),
      ]).catch(() => [null, null] as const);
      if (cancelled) return;
      const item = found?.item ?? null;
      const name = projects.get(root)?.name ?? basename(root);
      if (!item) return fail(found ? (reasonLine(found.reason, found.message) ?? `Couldn't read ${ref}.`) : `Couldn't read ${ref}.`);
      if (status?.repo && item.repo.toLowerCase() !== status.repo.toLowerCase()) return fail(otherRepository(type, name));
      // A worktree named after it, made unique against the worktrees and branches there already.
      const [listed, branches] = await Promise.all([client.call('worktrees.list', { root, facts: false }).catch(() => null), client.call('git.branches', { cwd: root }).catch(() => null)]);
      if (cancelled) return;
      const worktreeName = uniqueWorktreeName(worktreeNameFor(type, item.number, item.title), takenWorktreeNames(listed?.worktrees ?? [], branches?.branches ?? []));
      touchedFor.current = root;
      setD((current) => ({ ...current, workspace: 'worktree', branch: '' }));
      setWorktreeName(worktreeName);
      setNameTouched(true);
      // The chip replaces whatever the box held for this project; the prompt is the link's, else "Fix #32: …".
      const key = newDraftKey(root);
      const drafts = useDrafts.getState();
      drafts.removeContext(key, (drafts.drafts[key]?.context ?? []).map((chip) => chip.id));
      drafts.addContext(key, [chipItem(item)]);
      const prompt = request.link?.prompt ?? startPrompt(type, item.number, item.title);
      setRestored(null);
      setPreset({ text: prompt, seq: ++presets.current });
      setDraftPrompt(prompt);
      setFromGithub((current) => (current?.request === request ? { ...current, issue: type === 'issue' ? item : null, pr: type === 'pr' ? (item as GithubPrDetail) : null, loading: false } : current));
    })();
    return () => {
      cancelled = true;
    };
  }, [client, githubLoading]);
  // A prompt from the queue: its folder, choices and prompt, to check before starting. It opens in a box of its own;
  // one that left the queue (Undo of Add to queue) comes back as New session's prompt instead.
  useEffect(() => {
    if (!laterRequest) return;
    const request = useLater.getState().take();
    if (!request) return;
    const { item, asNew } = request;
    // Already open: the box may hold edits the queue doesn't have yet.
    if (!asNew && item.id === fromLater?.id) return;
    if (asNew && fromLater) leaveQueued();
    else saveQueued();
    // Like a link, it chose the folder; its own choices must not be replaced by the project's defaults.
    folderFromLink.current = true;
    touchedFor.current = item.cwd;
    workspaceFor.current = null;
    forgetPicks();
    setLinkRepo(null);
    setLinkNoFolder(false);
    setPendingStart(null);
    setLinkPrompt(null);
    setAddAsProject(true);
    setProfileOverride(item.profileId);
    setCwd(item.cwd);
    setD({ model: item.model ?? '', permissionMode: item.permissionMode, effort: item.effort ?? '', workspace: item.workspace, baseRef: item.baseRef, branch: item.branch ?? '' });
    restoreProviderChoices(item);
    setRestored(null);
    setPreset({ text: item.typed ?? item.prompt, attachments: item.attachments, context: item.context, seq: ++presets.current });
    setDraftPrompt(item.typed ?? item.prompt);
    setFromLater(asNew ? null : item);
    setQueueWait(null);
    setQueueAuto(null);
    setStartAfterId(null);
    setParent(null);
  }, [laterRequest]);
  // Edit… on a schedule: its folder, choices and prompt, in a box of its own, until Save schedule (or leaving it).
  useEffect(() => {
    if (!scheduleRequest) return;
    const schedule = useSchedules.getState().take();
    if (!schedule) return;
    if (fromLater) leaveQueued();
    const { draft } = schedule;
    folderFromLink.current = true;
    touchedFor.current = draft.cwd;
    workspaceFor.current = null;
    forgetPicks();
    setLinkRepo(null);
    setLinkNoFolder(false);
    setPendingStart(null);
    setLinkPrompt(null);
    setAddAsProject(true);
    setProfileOverride(draft.profileId);
    setCwd(draft.cwd);
    setD({ model: draft.model ?? '', permissionMode: draft.permissionMode, effort: draft.effort ?? '', workspace: draft.workspace, baseRef: draft.baseRef, branch: draft.branch ?? '' });
    restoreProviderChoices(draft);
    setRestored(null);
    setPreset({ text: draft.typed ?? draft.prompt, attachments: draft.attachments, context: draft.context, seq: ++presets.current });
    setDraftPrompt(draft.typed ?? draft.prompt);
    setFromSchedule(schedule);
    setScheduleTiming(timingOf(schedule));
    setTimingOpen(false);
    setQueueWait(null);
    setQueueAuto(null);
    setStartAfterId(null);
    setParent(null);
  }, [scheduleRequest]);
  // The command palette's prompt step, moved here with ⌘E: its folder, choices, profile and prompt.
  const handoff = usePaletteBus((s) => s.handoff);
  useEffect(() => {
    if (!handoff) return;
    const item = usePaletteBus.getState().takeHandoff();
    if (!item) return;
    if (fromLater || fromSchedule) leaveQueued();
    // Like a link, it chose the folder; the choices made in the palette must not be replaced by the project's defaults.
    folderFromLink.current = true;
    touchedFor.current = item.root;
    workspaceFor.current = null;
    forgetPicks();
    setLinkRepo(null);
    setLinkNoFolder(false);
    setPendingStart(null);
    setLinkPrompt(null);
    setAddAsProject(true);
    setProfileOverride(item.profileId);
    setCwd(item.root);
    setD({ ...item.choices, workspace: item.worktree ? 'worktree' : 'current' });
    setRestored(null);
    setPreset({ text: item.prompt, attachments: item.attachments, seq: ++presets.current });
    setDraftPrompt(item.prompt);
  }, [handoff]);
  // Clone from GitHub asked for here (the palette's step, a link's Clone, a URL in the folder field).
  useEffect(() => {
    if (!cloneRequest) return;
    const request = useClone.getState().take();
    if (!request) return;
    if (fromLater || fromSchedule) leaveQueued();
    setLinkRepo(null);
    setLinkNoFolder(false);
    // A clone never starts a session on its own: Start does, after asking about what the repository brings.
    setPendingStart(null);
    setCloneSoon(request.start);
    // Until the clone is there, no folder is picked: the strip and the lists under the box are about the clone.
    if (cwd) beforeClone.current = cwd;
    folderFromLink.current = true;
    setCwd(null);
  }, [cloneRequest]);
  /** The clone finished: its folder (a project now) is the one New session starts in. */
  const onCloned = (result: CloneResult) => {
    if (!result.root || result.root === cwd) return;
    reloadProjects();
    changeFolder(result.root);
  };
  const startClone = () => void cloneJob.wait().then(onCloned, () => {});
  useEffect(() => {
    if (!cloneSoon || !cloneForm || cloneJob.stage !== 'idle' || (!cloneJob.plan && !cloneJob.problem)) return;
    setCloneSoon(false);
    if (canClone(cloneJob.plan) && !cloneJob.problem) startClone();
  }, [cloneSoon, cloneForm, cloneJob.plan, cloneJob.problem, cloneJob.stage]);
  const closeClone = () => {
    setCloneSoon(false);
    useClone.getState().closeForm();
    // Closed without a clone: back to the project picked before.
    if (!cwd && beforeClone.current) setCwd(beforeClone.current);
    beforeClone.current = null;
  };
  /** The clone's folder, once it is there: a fresh one is worked in as it is (no worktree). */
  const clonedRoot = cloneForm && cloneJob.stage === 'done' ? cloneJob.result?.root ?? null : null;
  const freshClone = clonedRoot !== null && clonedRoot === cwd && !cloneJob.result?.reused;
  /** The form is open and Start would clone first: the box works without a folder. */
  const cloning = !!cloneForm && clonedRoot === null;

  // The link's folder is known: fill New session in from its issue or pull request, as ⌥↩ in the # list does.
  useEffect(() => {
    if (!linkGithub || !cwd || linkRepo) return;
    setLinkGithub(null);
    startFromGithub({ root: cwd, type: linkGithub.type, ref: linkGithub.ref, item: null, link: { prompt: linkGithub.prompt, autostart: linkGithub.autostart, from: linkGithub.from } });
  }, [linkGithub, cwd, linkRepo]);
  // Find a checkout of the link's repository among your projects and folders with sessions.
  const lookingFor = linkRepo?.state === 'looking' ? linkRepo.repo : null;
  useEffect(() => {
    if (!client || !lookingFor) return;
    let cancelled = false;
    client.call('projects.findByRepo', { repo: lookingFor }).then(
      ({ root }) => {
        if (cancelled) return;
        if (root) {
          setCwd(root);
          setLinkRepo(null);
        } else {
          setLinkRepo({ repo: lookingFor, state: 'missing' });
          setPendingStart(null);
        }
      },
      () => {
        if (cancelled) return;
        setLinkRepo({ repo: lookingFor, state: 'missing' });
        setPendingStart(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, lookingFor]);
  // Clearing the prompt ends the notices: whatever is typed next is the user's own. A queued item stays open
  // (its box emptied to type it again); Close leaves it.
  useEffect(() => {
    if (draftPrompt) return;
    if (linkPrompt !== null) setLinkPrompt(null);
    setRestored(null);
    // An issue or pull request filled in ends too; one still being read, or refused (its reason stays), doesn't.
    setFromGithub((current) => (current && !current.loading && !current.error ? null : current));
  }, [draftPrompt, linkPrompt]);
  // Another project (from any path: the picker, the palette, a project's page) leaves the issue behind.
  useEffect(() => {
    if (fromGithub && cwd !== fromGithub.request.root) setFromGithub(null);
  }, [cwd]);
  const clearPrompt = () => {
    setPendingStart(null);
    setFromGithub(null);
    setPreset({ text: '', attachments: [], context: [], seq: ++presets.current });
    setDraftPrompt('');
    setLinkPrompt(null);
    setRestored(null);
  };

  // The prompt is kept per project, with the choices made for it: picking a project with a prompt of its own brings
  // that back (and its choices); one without takes the prompt in the box along.
  // A queued item open here is kept on the queue, not as New session's prompt: no draft key while it is (nor while a
  // schedule is open).
  const draftKey = fromLater || fromSchedule ? undefined : newDraftKey(cwd);
  const sharedTab = tabDraft && tabDraft.id === linkedDraftId && tabDraft.cwd === cwd && draftKey && !cloneForm ? tabDraft : null;
  const hasDraft = useDrafts((s) => draftKey !== undefined && draftKey in s.drafts);
  const onDraftLoaded = (draft: ComposerDraft) => {
    setRestored(draft.seeded ? null : draft);
    if (!draft.form) return;
    touchedFor.current = cwd;
    // Choices set by hand before picking this project are newer than the ones kept with its prompt.
    setD(question ? draft.form.choices : { ...draft.form.choices, ...picked.current });
    if (pinnedProfile.current === null) setProfileOverride(draft.form.profileId);
    setRunAsId(draft.form.runAs ?? null);
  };
  const onPromptChange = useCallback((text: string) => {
    setDraftPrompt(text);
    setRestored((current) => (current && draftMessage(current) !== text ? null : current));
  }, []);
  useEffect(() => {
    if (hasDraft && draftKey !== undefined) useDrafts.getState().setForm(draftKey, { choices: d, profileId: profileOverride, ...(runAsId ? { runAs: runAsId } : {}) });
  }, [draftKey, hasDraft, d, profileOverride, runAsId]);

  // A new folder starts from its project's defaults (again when they arrive or change, until the user changes something).
  useEffect(() => {
    if (!loaded || touchedFor.current === cwd) return;
    if (!providerPicked.current) forgetProviderChoices();
    // What was set by hand goes over the defaults (a quick question keeps its own choices).
    const choices = question ? firstChoices() : { ...firstChoices(), ...picked.current };
    const asked = workspaceFor.current;
    setD(asked?.folder === cwd && !question ? { ...choices, workspace: asked.workspace } : choices);
  }, [loaded, cwd, defaultsKey, newSessionMode, newSessionModel, newSessionEffort, lastMode, autostarting, question, questionChoices]);

  // Inspect the folder (git? branch?), load its branches, and pre-warm Claude Code there.
  useEffect(() => {
    if (!client || !cwd) return;
    let cancelled = false;
    setInspection(null);
    setInspectError(null);
    setGitBranches({ current: null, branches: [] });
    setGitStatus(null);
    setSavedNote(null);
    client.call('projects.inspect', { path: cwd }).then(
      (r) => !cancelled && setInspection(r),
      (error: Error) => {
        if (cancelled) return;
        setInspectError(error.message);
        // A link doesn't start in a folder that couldn't be checked; the prompt stays filled in.
        setPendingStart(null);
      },
    );
    // A quick question has no checkout: no branches to offer, no remote to catch up with.
    if (options.git) {
      client.call('git.branches', { cwd }).then(
        (r) => !cancelled && setGitBranches(r),
        () => {},
      );
      client.call('worktree.status', { cwd }).then(
        (r) => !cancelled && setGitStatus(r),
        () => {},
      );
    }
    return () => {
      cancelled = true;
    };
  }, [client, cwd, profileId, options.git]);
  // Its commands, again after skills were reloaded.
  useEffect(() => {
    if (!client || !cwd) return;
    let cancelled = false;
    client.call('session.commands', { cwd, profileId }).then(
      (r) => !cancelled && setCommands(r.commands),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [client, cwd, profileId, commandsVersion]);
  useEffect(() => {
    // Claude Code is warmed up only when it is what starts.
    if (client && cwd && !runWith && shouldPrewarm(d)) void client.call('session.prewarm', { cwd, profileId, effort: d.effort || null });
  }, [client, cwd, d.workspace, d.branch, d.effort, profileId, runWith]);

  const persist = (folder: string | null) => void client?.call('appState.set', { key: DEFAULTS_KEY, value: { cwd: folder } });

  // A change applies to this session only; a project's own defaults are set in its configuration. Only the mode is
  // kept, for Remember last. Always build on the latest state: two quick changes (folder, then model) must not undo each other.
  // Any choice made by hand stops an `autostart` link that still waits: Start is yours then.
  /** A choice made in another provider's chips: it stays when the project's defaults change, as `update`'s. */
  const pickForProvider = () => {
    setPendingStart(null);
    touchedFor.current = cwd;
    providerPicked.current = true;
    setSavedNote(null);
    setSwitched(null);
  };
  const update = (patch: Partial<Choices>) => {
    setPendingStart(null);
    touchedFor.current = cwd;
    if (!question) picked.current = { ...picked.current, ...carriedPicks(patch) };
    setSavedNote(null);
    setSwitched(null);
    setD((current) => ({ ...current, ...patch }));
    if (patch.permissionMode && !question) {
      setLastMode(patch.permissionMode);
      void client?.call('appState.set', { key: LAST_MODE_KEY, value: patch.permissionMode });
    }
    if (question) {
      // A quick question's choices are its own: they never change what a project starts with.
      const remembered = questionPatch(patch);
      if (Object.keys(remembered).length) {
        setQuestionChoices((current) => {
          const next = { ...current, ...remembered };
          void client?.call('appState.set', { key: QUESTION_DEFAULTS_KEY, value: { ...next } });
          return next;
        });
      }
      return;
    }
  };
  const changeFolder = (folder: string) => {
    touchedFor.current = undefined;
    if (!providerPicked.current) forgetProviderChoices();
    if (folder !== fromGithub?.request.root) setFromGithub(null);
    setLinkRepo(null);
    setLinkNoFolder(false);
    setPendingStart(null);
    // A profile picked by hand, or asked for when New session opened (Start a Copilot session), stays through picking the project.
    if (pinnedProfile.current === null) setProfileOverride(null);
    setSwitched(null);
    setProfileSavedFor(null);
    setQueueWait(null);
    setQueueAuto(null);
    setStartAfterId(null);
    setParent(null);
    setCwd(folder);
    setAddAsProject(true);
    // Quick question is never the folder New session opens on next time: ⌘N stays on your last project.
    if (!isQuestionsFolder(folder, questionsDir)) persist(folder);
  };

  /** Adds a folder as a project and selects it; a folder that is already a project is only selected. */
  const addFolder = async (folder: string) => {
    if (client && addOrSelect(folder, projects) === 'add' && !isQuestionsFolder(folder, questionsDir)) {
      // A folder that can't be added (gone since) is still selected: New session says what is wrong with it.
      await client.call('projects.add', { path: folder }).then(reloadProjects, () => {});
    }
    changeFolder(folder);
  };
  /** The system folder dialog, and the folder chosen there is added and selected. Cancelling changes nothing. */
  const chooseFolder = async () => {
    const picked = await window.seshboard?.pickFolder(cwd ?? undefined);
    if (picked) await addFolder(picked);
  };

  const canWorktree = options.git && (inspection?.isGitRepo ?? false) && !freshClone;
  const useWorktree = d.workspace === 'worktree' && canWorktree;
  usePrefetchBase(client, cwd, useWorktree && !noWorktree, d.baseRef);
  const effectiveName = nameTouched ? worktreeName : suggestedName;
  const branch = inspection?.branch ?? (cwd ? (lastBranches.get(cwd) ?? null) : null);
  const folderBranches = useMemo(() => (cwd && inspection?.branch ? new Map(lastBranches).set(cwd, inspection.branch) : lastBranches), [lastBranches, cwd, inspection]);
  const checkoutBranch = checkoutBranchFor(d, useWorktree, gitBranches.current);
  /** A branch kept from before (a draft, the project's default) can since be checked out in another worktree. */
  const branchTaken = branchBlocked(checkoutBranch, gitBranches.checkedOutElsewhere);
  // A fresh clone has only its default branch here: the ones only on a remote are listed too, and checked out as new tracking branches.
  const onRemote = remoteOnlyBranches(gitBranches.branches, gitBranches.remoteBranches ?? []);
  const switchable = [...gitBranches.branches, ...onRemote.map((b) => b.name)];
  const branchOptions = d.branch && !switchable.includes(d.branch) ? [d.branch, ...switchable] : switchable;
  // With another provider, its own model, effort and mode are what the project saves.
  const asDefaults = toProjectDefaults(
    { ...d, workspace: useWorktree ? 'worktree' : d.workspace, ...(runWith ? { model: runWithModel, effort: providerEffortShown, permissionMode: runWithMode } : {}) },
    isProject ? project!.defaults : null,
  );
  // Only for a profile of the project's provider: another's models would mean nothing to the project's sessions.
  const projectProvider = profiles.find((p) => p.id === (projectProfile ?? defaultProfile))?.provider ?? 'claude';
  const modelUnknown = isProject && runWith !== null && chosenProvider === projectProvider && losesModel(providerModel, project!.defaults, sessionDefaults?.model, readiness?.models ?? []);
  const unsaved = isProject && !modelUnknown && chosenProvider === projectProvider && !sameDefaults(asDefaults, project!.defaults);
  const trayBranch = branchLabel({
    worktree: useWorktree && !noWorktree,
    baseRef: d.baseRef,
    remote: gitStatus?.pushRemote ?? null,
    baseBranch: gitStatus?.baseBranch ?? null,
    current: gitBranches.current ?? branch,
    checkoutBranch,
    isGitRepo: inspection?.isGitRepo ?? null,
  });

  // Filled in from an issue or pull request. A pull request is worked on in a new worktree or here (after
  // `gh pr checkout`, only without changes); a fork's that Seshboard can't push back turns push and Create PR off.
  const githubPr = fromGithub?.pr ?? null;
  const githubItem = fromGithub?.issue ?? githubPr;
  const prCurrentBlocked = githubPr ? currentCheckoutBlocked(gitStatus) : null;
  const prReadOnly = githubPr ? readOnlyFork(githubPr, useWorktree ? 'worktree' : 'current') : false;
  const githubNumber = githubItem?.number ?? (fromGithub ? Number(/(\d+)\D*$/.exec(fromGithub.request.ref)?.[1] ?? 0) : 0);
  /** What `session.create` gets for it: where it came from, and a pull request's worktree or checkout. */
  const githubStart = (worktree: boolean) =>
    githubItem
      ? {
          origin: { type: githubItem.type, repo: githubItem.repo, number: githubItem.number, readOnly: githubPr ? readOnlyFork(githubPr, worktree ? 'worktree' : 'current') : false },
          ...(githubPr
            ? worktree
              ? { worktreeFrom: { branch: prBranch(githubPr), pullRequest: githubPr.number, fork: githubPr.isCrossRepository } }
              : { checkoutPullRequest: { number: githubPr.number, repo: githubPr.repo } }
            : {}),
        }
      : undefined;

  const saveAsProjectDefault = async () => {
    if (!client || !cwd) return;
    await client.call('projects.setDefaults', { root: cwd, defaults: asDefaults });
    reloadProjects();
    setSavedNote(`Saved as ${project?.name ?? basename(cwd)}'s defaults`);
  };

  // The command palette's commands for this view: what they can do here, and their requests.
  const canQueue = !!cwd && (draftPrompt.trim() !== '' || draftContext.length > 0) && !!client;
  /** Why the message box and its buttons are off: nothing can start, wait in the queue or be scheduled yet. */
  const blockedReason = !client ? 'Connecting to the engine…' : missingProfile && !fromSchedule ? `${missingProfile}. Pick a profile` : providerBlocked ? providerBlocked : cloning ? (canClone(cloneJob.plan) || cloneJob.stage === 'running' ? null : (cloneJob.problem ?? (cloneJob.plan ? planLine(cloneJob.plan, null).text : 'Paste a GitHub repository first'))) : !cwd ? 'Choose a folder first' : inspection && !inspection.exists ? (inspection.isFile ? 'That is a file, not a folder' : 'That folder no longer exists') : null;
  const canCatchUp = !!cwd && inspection?.path === cwd && inspection.exists && !!gitStatus?.hasRemote && !!client;
  /** The palette's Update from remote: the git button runs its step. */
  const [catchUpRequest, setCatchUpRequest] = useState(0);
  useEffect(() => {
    usePaletteBus.setState({ newSessionInfo: { canWorktree, canSaveDefaults: unsaved, canQueue, queueBlocked: canQueue && blockedReason !== null, canCatchUp, root: cwd && !question ? cwd : null } });
  }, [canWorktree, unsaved, canQueue, blockedReason, canCatchUp, cwd, question]);
  useEffect(() => () => usePaletteBus.setState({ newSessionInfo: null }), []);
  const paletteRequest = usePaletteBus((s) => s.newSessionRequest);
  const seenRequest = useRef(usePaletteBus.getState().newSessionRequest?.nonce ?? 0);
  useEffect(() => {
    if (!paletteRequest || paletteRequest.nonce === seenRequest.current) return;
    seenRequest.current = paletteRequest.nonce;
    if (paletteRequest.kind === 'toggle-worktree' && canWorktree) update({ workspace: useWorktree ? 'current' : 'worktree' });
    else if (paletteRequest.kind === 'save-defaults' && unsaved) void saveAsProjectDefault();
    else if (paletteRequest.kind === 'add-to-queue' && canQueue) void parkInQueue(promptWithContext(draftPrompt, draftContext, cwd), draftAttachments, { typed: draftPrompt, context: draftContext }).catch(() => {});
    else if (paletteRequest.kind === 'schedule' && canQueue && !question) (fromSchedule ? setTimingOpen(true) : openSchedule());
    else if (paletteRequest.kind === 'catch-up' && canCatchUp) setCatchUpRequest((n) => n + 1);
    else if (paletteRequest.kind === 'add-project') setAddingProject(true);
  }, [paletteRequest]);

  const pickUp = useMemo(() => (cwd ? contextRows(rows, cwd, Date.now(), archiveAfterDays) : []), [rows, cwd, archiveAfterDays]);

  /** The prompt and its images with this folder and these choices, for the queue. */
  const laterDraft = (text: string, attachments: ImageAttachment[], parts?: SentParts): LaterDraft | null =>
    cwd
      ? {
          cwd,
          prompt: text,
          attachments,
          typed: parts?.typed ?? null,
          context: parts?.context ?? [],
          // Another provider's own model, effort and mode; no worktree or branch for it yet.
          model: (runWith ? runWithModel : d.model) || null,
          // Until the provider is ready its models aren't known, so no effort shows: the one picked stays.
          effort: (runWith ? (providerBlocked ? providerEffort : providerEffortShown) : d.effort) || null,
          permissionMode: runWith ? runWithMode : d.permissionMode,
          workspace: useWorktree && !noWorktree ? 'worktree' : 'current',
          baseRef: d.baseRef,
          branch: !noBranch && !useWorktree && d.branch ? d.branch : null,
          profileId: profileOverride,
        }
      : null;
  // A queued item open here keeps its edits, as a session keeps its unsent message: its prompt and choices are saved
  // to the item a moment after they change. Not before its folder is checked (until then a worktree reads as the
  // current checkout), and not while the box is empty.
  const queuedNow = useLater((s) => (fromLater ? (s.items.find((i) => i.id === fromLater.id) ?? null) : null));
  const queueLoaded = useLater((s) => s.loaded);
  useEffect(() => {
    if (!fromLater || !queuedNow || inspection?.path !== cwd) return;
    const draft = laterDraft(promptWithContext(draftPrompt, draftContext, cwd), draftAttachments, { typed: draftPrompt, context: draftContext });
    forgetUnsavedQueued();
    if (!draft || draft.prompt === '' || sameDraft(queuedNow, draft)) return;
    unsavedQueued.current = { id: fromLater.id, draft, timer: setTimeout(saveQueued, 600) };
  }, [fromLater, queuedNow, inspection, cwd, draftPrompt, draftAttachments, draftContext, d, useWorktree, profileOverride, runWith, runWithModel, providerEffort, providerEffortShown, runWithMode, providerBlocked]);
  // Started or removed somewhere else while open here: back to New session.
  useEffect(() => {
    if (fromLater && queueLoaded && !queuedNow) leaveQueued();
  }, [fromLater, queueLoaded, queuedNow]);

  /**
   * Adds the prompt to the queue (with what "Wait for…" says), and you stay in New session. One taken from the queue
   * goes back in its place, and the box goes back to New session's own prompt. Otherwise the caller empties the box
   * (the message box does it itself after its own button).
   */
  const queuePrompt = async (text: string, attachments: ImageAttachment[], parts?: SentParts) => {
    const draft = laterDraft(text, attachments, parts);
    if (!draft) throw new Error('Choose a folder first');
    const queuedFrom = fromLater && useLater.getState().items.some((i) => i.id === fromLater.id) ? fromLater : null;
    forgetUnsavedQueued();
    // Queued because of the focus limit: it waits for a free slot, not for its project.
    const waitFor = queueWait ?? (queuesAtLimit && !queuedFrom ? ({ kind: 'slot' } as const) : undefined);
    await addToQueue({ ...draft, autoStart: queueAutoOn && !queueAutoBlocked }, { waitFor, replacing: queuedFrom });
    if (fromLater || fromSchedule) leaveQueued();
    else useDrafts.getState().removeDraft(newDraftKey(cwd));
    setQueueWait(null);
    setQueueAuto(null);
    setStartAfterId(null);
    setParent(null);
  };
  /** Schedule… (or Save schedule): the prompt in the box with this folder and these choices, in the schedule dialog. */
  const openSchedule = () => {
    const draft = laterDraft(promptWithContext(draftPrompt, draftContext, cwd), draftAttachments, { typed: draftPrompt, context: draftContext });
    if (draft && draft.prompt.trim()) setScheduling(draft);
  };
  /**
   * Start when…: the prompt in the box with these choices, in a new trigger for this project (#180). With a pipeline
   * picked in Run as, the trigger starts that pipeline, with the prompt as its task (#185). Saved, the box is emptied,
   * as after Schedule….
   */
  const openTrigger = () => {
    const draft = laterDraft(promptWithContext(draftPrompt, draftContext, cwd), draftAttachments, { typed: draftPrompt, context: draftContext });
    if (!draft || !draft.prompt.trim()) return;
    openTriggerEditor({
      root: projectOf(draft.cwd),
      trigger: null,
      from: {
        prompt: draft.prompt,
        model: draft.model ?? null,
        effort: draft.effort ?? null,
        permissionMode: draft.permissionMode,
        workspace: draft.workspace,
        baseRef: draft.baseRef,
        profileId: draft.profileId ?? null,
        ...(runAs ? { start: 'pipeline' as const, pipelineId: runAs.id } : {}),
      },
      onSaved: () => {
        useDrafts.getState().removeDraft(newDraftKey(cwd));
        clearPrompt();
      },
    });
  };
  /**
   * Run pipeline › (#179): the prompt is the run's task, in this project. Started, the box is emptied, as after Start
   * session, and the run's row opens. The Start button says Starting… meanwhile (making the worktree takes a moment).
   */
  const pipelineRoot = cwd ? projectOf(cwd) : null;
  const allPipelines = usePipelines((s) => s.pipelines);
  const projectPipelines = useMemo(() => pipelinesFor(allPipelines, pipelineRoot), [allPipelines, pipelineRoot]);
  // Another project without the picked pipeline, or the pipeline deleted: back to one session. Before the pipelines
  // arrive there is nothing to check against.
  useEffect(() => {
    if (allPipelines.length) setRunAsId((id) => keptRunAs(id, projectPipelines));
  }, [allPipelines, projectPipelines]);
  /** The pipeline Start runs: only where one can run (a git repository, not a question, a queued item or a schedule). */
  const canPipeline = canWorktree && !fromLater;
  const runAs = canPipeline && !question && !fromSchedule ? (projectPipelines.find((p) => p.id === runAsId) ?? null) : null;
  /** What the message box's choices are for the run: the steps that don't set their own take them. */
  const runChoices = () => ({ model: d.model && d.model !== AUTO_MODEL ? d.model : null, effort: d.effort || null, permissionMode: d.permissionMode });
  /** Starts the run; a failure is thrown, so the message box keeps the text and says why. */
  const runPipelineWith = async (pipelineId: string, text: string, attachments: ImageAttachment[]): Promise<void | false> => {
    if (!pipelineRoot || !text.trim()) return false;
    const state = await startRun({ pipelineId, task: text, attachments, project: pipelineRoot, profileId, runOn: runWith, choices: runChoices() });
    rememberPipeline(pipelineRoot, pipelineId);
    setRunAsId(null);
    useDrafts.getState().removeDraft(newDraftKey(cwd));
    useSessions.getState().select(state.run.id);
  };
  /** Saved: the box is emptied (or, for a schedule that was open, back to New session's own prompt). */
  const onScheduled = () => {
    setScheduling(null);
    setScheduleFirst(false);
    if (fromSchedule) leaveQueued();
    else {
      useDrafts.getState().removeDraft(newDraftKey(cwd));
      clearPrompt();
    }
  };
  const canGoBack = useCanGoInHistory(-1);
  /** Leaves an open schedule: back to where Edit… was picked (Home, a project), else New session's own prompt. */
  const closeSchedule = () => {
    leaveQueued();
    setTimingOpen(false);
    if (canGoBack) goInHistory(-1);
  };
  /**
   * Save (and Save and run now) on an open schedule: the box's prompt and choices with the timing, kept on the schedule.
   * Nothing starts unless `runNow`. Unchanged, Save only closes. A failure is thrown, so the box keeps it and says why.
   */
  const saveOpenSchedule = async (runNow: boolean): Promise<void | false> => {
    if (!fromSchedule || !scheduleTiming) return false;
    const draft = laterDraft(promptWithContext(draftPrompt, draftContext, cwd), draftAttachments, { typed: draftPrompt, context: draftContext });
    if (!draft || !draft.prompt.trim()) return false;
    if (runNow || scheduleChanged(fromSchedule, draft, scheduleTiming)) {
      await saveEditedSchedule(scheduleEdit(fromSchedule, draft, scheduleTiming), { runNow });
    }
    // Save and run now opens the run's session itself.
    if (runNow) leaveQueued();
    else closeSchedule();
  };
  /** The focus note's, the gate's and the palette's Add to queue: queue it and empty the box. */
  const parkInQueue = async (text: string, attachments: ImageAttachment[], parts?: SentParts) => {
    const queued = fromLater;
    await queuePrompt(text, attachments, parts);
    if (!queued) clearPrompt();
  };

  /**
   * Starts the session, after the focus limit's gate (which may ask, or save the prompt for later instead).
   * `fromLink`: started by an `autostart` link, which never adds the folder to your projects.
   * `skipGate`: Start anyway in the focus note, which already is the answer to the question.
   * `worktree`: Start's menu can start in a new worktree for once, leaving the route (and the project's default) as it is.
   * Returns false when nothing started and the prompt should stay.
   */
  const create = async (text: string, attachments: ImageAttachment[], parts: SentParts | undefined, { fromLink = false, skipGate = false, worktree = useWorktree } = {}): Promise<void | false> => {
    // With the clone form open, Start waits for the clone. The engine asks once about what the repository brings,
    // whichever way its first session starts (TRUST_NEEDED, answered in `startNewSession`).
    let cloned: CloneResult | null = null;
    if (cloneForm && !fromLink) {
      try {
        cloned = await cloneJob.wait();
      } catch (error) {
        if (error instanceof CloneCancelled) return false;
        throw error;
      }
      if (!cloned.root) throw new Error('The clone has no folder here');
      onCloned(cloned);
    }
    const folder = cloned?.root ?? cwd;
    if (!client || !folder) throw new Error('Choose a folder first');
    // A fresh clone runs in the clone, on the branch it checked out; a clone that was there already as it is.
    const fresh = cloned !== null && (folder !== cwd || !cloned.reused);
    // The same path as the palette's New session: the focus limit's gate, worktree naming, then the session.
    const outcome = await startNewSession(
      {
        cwd: folder,
        prompt: text,
        attachments,
        // What the provider doesn't have yet stays out (its controls are off too).
        choices: fresh ? { ...d, branch: '', workspace: 'current' } : noBranch ? { ...d, branch: '' } : d,
        worktree: fresh || noWorktree ? false : worktree,
        worktreeName: effectiveName,
        currentBranch: gitBranches.current,
        checkedOutElsewhere: gitBranches.checkedOutElsewhere,
        profileId,
        fromLink,
        skipGate,
        // Not looked at yet counts too: Start can be quicker, and the engine refuses a folder that is gone.
        addProject: !cloned && options.addAsProject && !isProject && addAsProject && inspection?.exists !== false,
        saveForLater: () => parkInQueue(text, attachments, parts),
        autoEnabled: autoModel.enabled,
        github: fresh || noWorktree || noBranch ? undefined : githubStart(worktree),
        provider: runWith ? { model: runWithModel || null, effort: providerEffortShown || null, permissionMode: runWithMode } : null,
        ...(asOrchestrator ? { orchestrator: true } : {}),
        ...(parent ? { parentSessionId: parent.sessionId } : {}),
        // A link starts what it says, never at a higher price.
        ...(fastStart && !fromLink ? { fastMode: true } : {}),
      },
      {
        createSession: (params) => client.call('session.create', {
          ...params,
          ...(sharedTab && !fromLink && params.cwd === sharedTab.cwd ? { sharedTabDraft: sharedTab.id } : {}),
        }),
        gate: passFocusGate,
        trust: (needed) => trustRepository(client, needed),
        addProject: (path) => client.call('projects.add', { path }).then(reloadProjects),
        keep: useDrafts.getState().keepFirstPrompt,
        sidePanel: openSidePanelOnStart,
        open: (sessionId) => {
          // The next session is one session again, as after a pipeline's run.
          setOrchestrate(false);
          // Edited from the queue and started here: it leaves the queue, and items waiting on it follow this session.
          // New session's own prompt for the project stays.
          if (cloned) closeClone();
          if (fromLater) {
            forgetUnsavedQueued();
            void removeFromQueue(fromLater, true, sessionId).catch(() => {});
            leaveQueued();
          }
          // Started once from a schedule's box: the schedule stays as it was saved.
          else if (fromSchedule) leaveQueued();
          // The view goes away before the composer empties itself, so forget the prompt and its images here (and where
          // it moved to when the clone was picked while Start waited).
          else {
            useDrafts.getState().removeDraft(newDraftKey(cwd));
            if (cloned?.root) useDrafts.getState().removeDraft(newDraftKey(cloned.root));
          }
          if (!fresh && worktree && !nameTouched) setSuggestedName(randomWorktreeName());
          setFastStart(false);
          setParent(null);
          if (fromGithub) {
            setFromGithub(null);
            setNameTouched(false);
            setWorktreeName('');
          }
          select(sessionId);
        },
      },
    );
    if (outcome.kind === 'stopped') return false;
  };

  // An `autostart` link: start once the folder is checked, another provider has said which models it has, and the
  // options are the project's defaults (they settle a render after the folder changes), exactly as if the user had
  // pressed Enter. Its permission mode is the project's own default, or the default mode: never the one you last picked.
  const projectsLoaded = useProjects((s) => s.loaded);
  // Until then a project on another provider reads as Claude Code's.
  const profilesLoaded = useProfiles((s) => s.loaded);
  const settled = JSON.stringify(d) === JSON.stringify(firstChoices());
  useEffect(() => {
    if (pendingStart === null || !client || !cwd || !loaded || !projectsLoaded || !profilesLoaded || !settled || lookingFor || inspection?.path !== cwd || providerChecking) return;
    const text = pendingStart;
    setPendingStart(null);
    // A folder that is gone can't start, nor can a provider you aren't signed in to; the prompt stays filled in.
    if (!inspection.exists || providerBlocked) return;
    create(text, [], undefined, { fromLink: true }).catch((error: Error) => useLinks.getState().fail(`Couldn't start the session: ${error.message}`));
  }, [pendingStart, client, cwd, loaded, projectsLoaded, profilesLoaded, settled, lookingFor, inspection, providerChecking, providerBlocked]);

  // Saved as Auto while Auto is off: the default model, and the note under the box says so.
  const shownModel = effectiveModel(d.model, autoModel.enabled);
  const autoOff = d.model === AUTO_MODEL && !autoModel.enabled;
  /**
   * Another profile for this session. One of another provider (GitHub Copilot) keeps the prompt and attachments, takes
   * its own model and mode, and says what it turned off that was on (a worktree, a pipeline), with the way back.
   */
  const pickProfile = (id: string) => {
    setPendingStart(null);
    pinnedProfile.current = id;
    const to = profiles.find((p) => p.id === id)?.provider ?? 'claude';
    const supports = to === 'claude' ? [] : (catalog.find((p) => p.id === to)?.supports ?? []);
    setSwitched(
      switchNoticeFor(
        {
          profileOverride,
          provider: chosenProvider,
          worktree: useWorktree,
          checkoutBranch: d.branch ? checkoutBranch : null,
          runAsId: runAs?.id ?? null,
          later: fromLater !== null || startAfterId !== null,
          schedule: fromSchedule !== null || scheduleFirst,
        },
        to,
        supports,
      ),
    );
    setProfileOverride(id);
  };
  const switchedBack = switched ? (profiles.find((p) => p.id === (switched.back ?? projectProfile ?? defaultProfile))?.name ?? 'the profile before') : null;
  // Making the picked profile the project's own, from the hint under the box.
  const pickedProfile = profiles.find((p) => p.id === profileId);
  const linkProject = !question && !!cwd && offersProjectProfile({ isProject, profileId, projectProfile, defaultProfile });
  const useProfileForProject = async () => {
    if (!client || !cwd) return;
    await client.call('projects.setProfile', { root: cwd, profileId });
    reloadProjects();
    setProfileSavedFor(cwd);
    setSwitched(null);
  };

  // Only for a start that runs right away on a model that says it has fast mode: not Auto, which hasn't picked yet, a
  // pipeline, another provider, a quick question, or what goes on the Later list or a schedule to run unattended.
  const fastOffered = !runWith && !(runAs && !noPipeline) && !question && !fromLater && !fromSchedule && findModelOption(models, shownModel || 'default')?.supportsFastMode === true;
  useEffect(() => {
    if (!fastOffered) setFastStart(false);
  }, [fastOffered]);

  // The same chip row as in a session.
  const controls = (
    <ComposerChipRow
      // The profile picks who runs it too: one of another provider (GitHub Copilot) leaves only that provider's options.
      profile={{
        value: profileId,
        onChange: pickProfile,
        labelFor: (p) => `${p.name}${p.id === (projectProfile ?? defaultProfile) ? (projectProfile ? ' (project)' : ' (default)') : ''}`,
      }}
      model={
        runWith
          ? {
              value: runWithModel,
              label: runWithModel ? (readiness?.models.find((m) => m.value === runWithModel)?.displayName ?? runWithModel) : 'Default model',
              // Another model starts on its own effort.
              onChange: (model) => (pickForProvider(), setProviderModel(model), setProviderEffort('')),
              choices: [{ value: '', label: 'Default model', description: `What ${PROVIDER_NAMES[runWith]} picks` }, ...menuChoices(readiness?.models ?? [], runWithModel).map((m) => ({ value: m.value, label: m.displayName }))],
            }
          : {
              value: shownModel,
              label: modelLabel(models, shownModel),
              onChange: (model) => update({ model }),
              choices: modelChoices(models, autoModel, <AutoWand />),
            }
      }
      effort={
        runWith
          ? providerEffortModel
            ? { value: providerEffortShown, onChange: (effort) => (pickForProvider(), setProviderEffort(effort)), ...(providerEffortModel.efforts ? { levels: providerEffortModel.efforts } : {}), defaultDescription: 'The model’s own level' }
            : null
          : { value: d.effort, onChange: (effort) => update({ effort }) }
      }
      fast={fastOffered ? { face: fastModeFace({ fastMode: fastStart ? 'on' : 'off', contextTokens: null }), onToggle: setFastStart } : null}
      mode={runWith ? (runWithModes.length ? { value: runWithMode, onChange: (mode) => (pickForProvider(), setProviderMode(mode)), choices: runWithModes } : null) : { value: d.permissionMode, onChange: (permissionMode) => update({ permissionMode }) }}
      pipeline={runAs && !noPipeline ? boxChoiceUse(runAs) : null}
    />
  );

  const folderProblem = !cwd
    ? cloning
      ? cloneJob.plan
        ? `${agent} works in the clone of ${cloneJob.plan.repo.owner}/${cloneJob.plan.repo.name}.`
        : 'Paste a GitHub repository to clone.'
      : linkNoFolder
      ? `The link doesn't say which project. Pick where ${agent} should work.`
      : linkRepo
      ? linkRepo.state === 'looking'
        ? `Looking for a checkout of ${linkRepo.repo}…`
        : `None of your folders is a checkout of ${linkRepo.repo}. Pick where ${agent} should work.`
      : folders.length
      ? `Pick where ${agent} should work.`
      : `Pick where ${agent} should work. Folders you add as projects are listed here.`
    : !inspection
      ? inspectError
        ? `Couldn't check this folder: ${inspectError}`
        : 'Checking folder…'
      : !inspection.exists
        ? inspection.isFile ? 'That is a file, not a folder.' : 'This folder no longer exists.'
        : null;

  const projectName = cwd ? (project?.name ?? basename(cwd)) : null;
  /** Project tags are on, with a quick question to fall back to, and this is New session's own prompt (not a queued item). */
  const tagging = projectTagsOn && questionsDir !== null && !fromLater && !fromSchedule;
  // Back on New session (another tab, a restart), the kept prompt still holds the project's tag: it is a pill again.
  // Only a padded tag matches (`padTag`), so an `@name` typed by hand never picks the project.
  useEffect(() => {
    if (!tagging || taggedRoot !== null || !cwd || question || !projectName) return;
    if (tagIndex(draftPrompt, padTag(`@${projectName}`)) >= 0) setTaggedRoot(cwd);
  }, [tagging, taggedRoot, cwd, question, projectName, draftPrompt]);
  const tagList = (query: string) =>
    taggableProjects({ ordered, query, current: question ? null : cwd, nameOf: (root) => projects.get(root)?.name ?? basename(root), home }).map((root) => ({
      root,
      name: projects.get(root)?.name ?? basename(root),
      detail: lastBranches.get(root) ?? tildify(root, home),
    }));
  const savedPromptCount = useSavedPrompts(cwd && !question ? cwd : null).prompts.length;
  const clearButton = (attr: 'data-clear-link-prompt' | 'data-clear-draft') => (
    <Button variant="quiet" size="sm" onClick={clearPrompt} className="-my-1 shrink-0" {...{ [attr]: true }}>
      Clear
    </Button>
  );
  // One notice at a time, the most pressing first: a missing folder, a prompt from a link, a saved default.
  const notice =
    cwd && ((inspection && !inspection.exists) || (!inspection && inspectError)) ? (
      <span className="min-w-0 truncate text-error select-text" data-route-hint>
        {folderProblem}
      </span>
    ) : linkPrompt !== null ? (
      <Notice inline icon={<Link2 size={13} className="text-accent-ink" aria-hidden />} actions={clearButton('data-clear-link-prompt')} data-link-notice>
        {pendingStart !== null ? 'Starting a session with the prompt from an external link…' : linkNoticeText(linkPrompt, linkPromptFrom)}
      </Notice>
    ) : parent ? (
      <Notice
        inline
        icon={<CornerDownRight size={13} className="text-accent-ink" aria-hidden />}
        actions={
          <Button variant="quiet" size="sm" onClick={() => setParent(null)} className="-my-1 shrink-0" data-clear-parent>
            Remove
          </Button>
        }
        data-parent-notice
      >
        Goes under {parent.label} in the sidebar.
      </Notice>
    ) : fromLater ? (
      <Notice
        inline
        icon={<ListEnd size={13} className="text-accent-ink" aria-hidden />}
        actions={
          <Button variant="quiet" size="sm" onClick={leaveQueued} className="-my-1 shrink-0" data-close-queued>
            Close
          </Button>
        }
        data-later-notice
      >
        Queued prompt. Changes stay in the queue; starting it takes it off.
      </Notice>
    ) : autoOff ? (
      <Notice inline icon={<AutoWand />} data-auto-off-note>
        {AUTO_OFF_NOTE}
      </Notice>
    ) : savedNote ? (
      <span role="status" className="min-w-0 truncate text-accent-ink" data-saved-note>
        {savedNote}
      </span>
    ) : linkProject && pickedProfile ? (
      <span className="min-w-0 truncate" data-profile-hint>
        Changes here are for this session only.{' '}
        <button type="button" className="text-link hover:underline" onClick={() => void useProfileForProject()} data-use-profile-for-project>
          Use {pickedProfile.name} for {projectName} from now on
        </button>
      </span>
    ) : profileSavedFor === cwd && cwd ? (
      <span role="status" className="min-w-0 truncate" data-profile-hint>
        From {projectName}'s defaults.
      </span>
    ) : null;

  /**
   * At the focus limit, Start adds to the queue: not for a question, a pipeline (the limit doesn't stop those), what is
   * already queued or scheduled here, or a provider without the queue. Those still go through the gate.
   */
  /** The session starts as the project's orchestrator: not a question, and never from the queue or a schedule. */
  const asOrchestrator = orchestrate && !question && !fromLater && !fromSchedule;
  const queuesAtLimit = atLimit && !asOrchestrator && !question && !fromLater && !fromSchedule && !scheduleFirst && !(runAs && !noPipeline) && (!runWith || (runWithInfo?.supports.includes('later') ?? false));
  // What a session in the picked project starts with, for the context: its profile and defaults, before anything changes here.
  const shownDefaults = isProject && project ? firstChoices() : null;
  const defaultsProfile = profiles.find((p) => p.id === (projectProfile ?? defaultProfile));
  const defaults = shownDefaults
    ? defaultsLines({
        profile: defaultsProfile?.name ?? null,
        model: defaultsProfile?.provider && defaultsProfile.provider !== 'claude' ? shownDefaults.model || 'Default model' : modelLabel(models, effectiveModel(shownDefaults.model, autoModel.enabled)),
        mode: MODE_LABEL[shownDefaults.permissionMode],
        worktree: shownDefaults.workspace === 'worktree' && canWorktree,
        branch: inspection?.isGitRepo
          ? branchLabel({
              worktree: shownDefaults.workspace === 'worktree' && canWorktree,
              baseRef: shownDefaults.baseRef,
              remote: gitStatus?.pushRemote ?? null,
              baseBranch: gitStatus?.baseBranch ?? null,
              current: gitBranches.current ?? branch,
              checkoutBranch: shownDefaults.branch || gitBranches.current,
              isGitRepo: true,
            })
          : null,
      })
    : null;
  const sections = contextSections({ mode: layoutMode, sessions: pickUp.length, focusLimit: focus.limit, going: focus.sessions.length, hasDefaults: defaults !== null });

  // The picked project has a session going: say what a queued prompt would wait for, and let "Wait for…" change it.
  const busyHere = useMemo(() => (cwd ? busyInProject(rows, cwd) : []), [rows, cwd]);
  // A folder inside a project (a worktree, most often) with a session at work in it: starting there too is worth a thought.
  const busyFolder = useMemo(() => (cwd && !question && !useWorktree && inspection?.path === cwd && inspection.root !== cwd ? busyInFolder(rows, cwd).length : 0), [rows, cwd, question, useWorktree, inspection]);
  const queueItems = useLater((s) => s.items);
  const lastQueued = queueItems.filter((i) => i.id !== fromLater?.id).at(-1) ?? null;
  // At the focus limit, Start queues the prompt for a free slot; otherwise it waits for its project.
  const wait: QueueWaitFor = queueWait ?? (fromLater ? (queuedNow ?? fromLater).waitFor : queuesAtLimit ? { kind: 'slot' } : { kind: 'project' });
  const waitTitle = (id: string) => `“${promptLabel(rows.find((r) => r.id === id)?.title || 'Untitled session', 60)}”`;
  const queueStarted = useLater((s) => s.started);
  /** Start by itself: what was picked here, else the open item's, else off. */
  const queueAutoOn = queueAuto ?? (fromLater ? (queuedNow ?? fromLater).autoStart : false);
  const queueAutoBlocked = useMemo(() => (cwd ? autoStartBlock(wait, { cwd, sessions: rows.map(queueSession), started: queueStarted }) : null), [wait, cwd, rows, queueStarted]);
  const startsByItself = queueAutoOn && !queueAutoBlocked;
  /** What "Wait for" is set to, as the menu words it: the button shows it so the choice is visible without opening the menu. */
  const waitLabel =
    wait.kind === 'none'
      ? 'Nothing'
      : wait.kind === 'session'
        ? waitTitle(wait.sessionId)
        : wait.kind === 'item'
          ? 'The item above it'
          : wait.kind === 'slot'
            ? 'A free slot'
            : busyHere.length === 1
              ? waitTitle(busyHere[0]!.id)
              : 'Any session in this project';
  // Nothing is held until Add to queue, so say "if" before the prompt is in the queue.
  const lead = queuedNow ? 'In the queue,' : 'If you add it to the queue,';
  const waitText =
    wait.kind === 'none'
      ? `${lead} you start it yourself.`
      : wait.kind === 'slot'
        ? `${lead} it waits for a free slot, then ${startsByItself ? 'starts by itself' : 'waits for you to start it'}.`
        : `${lead} it waits for ${waitLabel.startsWith('“') ? waitLabel : waitLabel.toLowerCase()} to finish, then ${startsByItself ? 'starts by itself' : 'waits for you to start it'}.`;
  // Shown while the project has a session working, once Wait for names a session or the item above, or at the focus limit.
  const queueLine = cwd && projectName && (busyHere.length > 0 || wait.kind === 'session' || wait.kind === 'item' || wait.kind === 'slot') && (
    <div className="flex min-w-0 shrink-0 items-center gap-1.5 px-2 text-meta text-muted" data-queue-busy-line>
      {startsByItself ? <Play size={11} fill="currentColor" className="shrink-0 text-link" aria-hidden /> : <Clock size={12} className="shrink-0 text-faint" aria-hidden />}
      <span className="min-w-0 truncate">
        {busyHere.length > 0 && `${projectName} has ${busyHere.length === 1 ? 'a session' : `${busyHere.length} sessions`} working. `}
        {waitText}
      </span>
      <button
        type="button"
        onClick={(e) => waitMenu.openBelow(e.currentTarget)}
        aria-haspopup="menu"
        className="flex min-w-0 max-w-56 shrink-0 items-center gap-0.5 rounded px-1 font-medium text-link hover:underline"
        data-queue-wait-for
        data-wait-label={waitLabel}
      >
        <span className="truncate">Wait for: {waitLabel}</span>
        <ChevronDown size={11} aria-hidden className="shrink-0" />
      </button>
      <Checkbox
        checked={startsByItself}
        disabledReason={queueAutoBlocked}
        onChange={(next) => {
          setQueueAuto(next);
          // A queued item open here takes the change at once, like Wait for.
          if (queuedNow) void setAutoStart(queuedNow, next).catch(() => {});
        }}
        className="ml-1 shrink-0 items-center text-meta text-text"
        dataAttrs={{ 'data-queue-autostart-box': true }}
      >
        Start by itself
      </Checkbox>
      {waitMenu.at && (
        <Menu
          x={waitMenu.at.x}
          y={waitMenu.at.y}
          width={260}
          label="Wait for"
          entries={waitForEntries({
            current: wait,
            busy: busyHere,
            above: lastQueued,
            // A queued item open here takes the change at once, like its other edits.
            onPick: (next) => {
              setQueueWait(next);
              if (queuedNow) void setWaitFor(queuedNow, next).catch(() => {});
            },
          })}
          onClose={waitMenu.close}
        />
      )}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col" data-drop-zone>
      <ViewHeader title={fromSchedule ? 'Edit schedule' : 'New session'}>
        {cwd && !question && inspection?.path === cwd && inspection.exists && (
          <div className="no-drag ml-auto flex shrink-0 items-center gap-2">
            {/* Your copy may be behind the remote: catch up before Claude starts from it. */}
            {gitStatus && <CatchUpButton cwd={cwd} status={gitStatus} target={useWorktree ? null : checkoutBranch} onStatus={setGitStatus} request={catchUpRequest} />}
            {/* To look around the whole project before (or instead of) asking Claude. */}
            <OpenInButton path={cwd} shortcut={false} />
          </div>
        )}
      </ViewHeader>

      {/* The view is a container, so the sidebar and side panels count. Stacked, it scrolls; in columns, each column does. */}
      <div ref={viewRef} className="@container/new-session flex min-h-0 flex-1 flex-col overflow-y-auto @min-[860px]/new-session:overflow-hidden">
        <div className={NEW_SESSION_GRID} data-new-session-view data-new-session-layout={layoutMode} data-folder-project={isProject || undefined} data-choices-loaded={loaded || undefined}>
          <aside aria-label="Projects" className="flex min-w-0 flex-col gap-2.5 @min-[860px]/new-session:row-span-2 @min-[860px]/new-session:min-h-0 @min-[1200px]/new-session:row-span-1 @min-[1200px]/new-session:justify-center-safe" data-new-session-projects>
            {/* With a paired computer: where Claude runs. */}
            <RunOnSwitch fill />
            {cloneForm ? (
              <ClonePanel
                url={cloneForm.url}
                name={cloneForm.name}
                job={cloneJob}
                onUrl={(url) => useClone.getState().editForm({ url })}
                onName={(name) => useClone.getState().editForm({ name })}
                onStart={startClone}
                onClose={closeClone}
                closeLabel={clonedRoot ? 'Done' : 'Pick a project instead'}
              />
            ) : (
              <FolderPicker
                layout={layoutMode}
                value={question ? null : cwd}
                question={questionsDir ? { selected: question, onSelect: () => changeFolder(questionsDir) } : null}
                folders={ordered}
                home={home}
                branches={folderBranches}
                statusOf={statusOf}
                onChange={changeFolder}
                onAdd={(folder) => void addFolder(folder)}
                onAddProject={() => setAddingProject(true)}
                onChooseOther={() => void chooseFolder()}
                onPicked={() => requestAnimationFrame(() => viewRef.current?.querySelector<HTMLElement>('[data-composer]')?.focus())}
                shortcuts={view === 'new'}
                openRequest={pickerRequest}
                onClone={cloneEnabled ? (url, start) => useClone.getState().cloneInNewSession(url ?? '', { start }) : undefined}
              />
            )}
          </aside>

          {addingProject && <AddProjectDialog onClose={() => setAddingProject(false)} onDone={(root) => root && changeFolder(root)} />}

          <main className="flex min-w-0 flex-col gap-3.5 @min-[860px]/new-session:min-h-0 @min-[1200px]/new-session:justify-center-safe [@media(max-height:680px)]:@min-[860px]/new-session:overflow-y-auto">
            {/* When stacked the projects come first and say what this is: the heading is for screen readers there. */}
            <div className="sr-only shrink-0 @min-[860px]/new-session:not-sr-only" data-new-session-heading>
              {/* The header names the view: here, where it runs. */}
              <p className="truncate text-ui text-muted">{projectName && !question ? `in ${projectName}, on ${thisComputerName()}` : `on ${thisComputerName()}`}</p>
            </div>

            {/* At the focus limit: one line. What is going is in the context, and Start adds to the queue. */}
            {!fromSchedule && <FocusLine focus={focus} now={now} queues={queuesAtLimit} expandable={layoutMode === 'stack'} />}
            {sharedTab && (
              <Notice tone={sharedTab.mode === 'control' ? 'accent' : 'info'} data-tab-draft
                onDismiss={() => void client?.call('companion.cancelTabDraft', { id: sharedTab.id }).catch((error: Error) => useLinks.getState().fail(error.message))}>
                Starting this session shares {sharedTab.origin} with {sharedTab.mode === 'control' ? 'full control' : 'read-only access'}. Dismiss to start without it. Queued prompts do not get access.
              </Notice>
            )}

            {/* Edit… on a schedule: what is open, and when it runs. Save keeps both; nothing starts. */}
            {fromSchedule && scheduleTiming && (
              <Notice
                tone="accent"
                icon={<CalendarClock size={14} aria-hidden />}
                className="shrink-0"
                actions={
                  <>
                    <Button size="sm" onClick={() => setTimingOpen(true)} data-schedule-edit-timing>
                      Change timing…
                    </Button>
                    <Button size="sm" variant="quiet" kbd="Esc" onClick={closeSchedule} data-schedule-edit-cancel>
                      Cancel
                    </Button>
                  </>
                }
                data-schedule-editing={fromSchedule.id}
              >
                <span className="grid min-w-0 gap-px">
                  <span className="truncate">
                    Editing schedule · <span className="font-semibold">{scheduleTiming.name}</span>
                  </span>
                  <span className="truncate text-meta text-muted" data-schedule-edit-when>
                    {describeRule(scheduleTiming.rule)}
                    {fromSchedule.paused ? ' · Paused' : ''}
                  </span>
                </span>
              </Notice>
            )}

          {restored && (
            <DraftBanner
              text={newSessionDraftBanner(projectName, restored, Date.now())}
              onDiscard={() => {
                if (draftKey !== undefined) useDrafts.getState().removeDraft(draftKey);
                clearPrompt();
              }}
            />
          )}

          {fromGithub && (fromGithub.request.link || fromGithub.error) && (
            <div className="grid shrink-0 gap-2" data-from-link-banner={fromGithub.request.link ? true : undefined}>
              {fromGithub.request.link && (
                <Notice tone="info" icon={<GitBranch size={14} aria-hidden />}>
                  {linkBanner(fromGithub.request.type, githubNumber, fromGithub.request.link.from)}
                </Notice>
              )}
              {fromGithub.request.link?.autostart && (
                <Notice tone="caution" icon={<TriangleAlert size={14} aria-hidden />} data-from-link-no-autostart>
                  {NO_AUTOSTART}
                </Notice>
              )}
              {fromGithub.error && (
                <Notice tone="error" data-github-start-error>
                  {fromGithub.error}
                </Notice>
              )}
            </div>
          )}

          {!fromLater && <PromptChips root={cwd && !question ? cwd : null} draftKey={draftKey} spaced={tagging || (projectTagsIntro && !fromSchedule)} />}

          {projectTagsIntro && !fromLater && !fromSchedule && <ProjectTagsIntro />}
          {/* Project tags on: what @ and # add here, and, before a project is picked, what a message without one is. */}
          {tagging && (
            <p className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-1 text-meta text-muted" data-project-tag-hint>
              {tagHints(!question).map((hint) => (
                <span key={hint.text} className="flex items-center gap-1.5" data-project-tag-question={hint.sign ? undefined : true}>
                  {hint.sign && <span className="rounded bg-text/8 px-1 font-mono text-ui text-text">{hint.sign}</span>}
                  {hint.text}
                </span>
              ))}
            </p>
          )}

          {/* The message box with its route strip on top: the strip's bottom edge is the card's top border, so the
              card's top corners are square. With a folder picked, the strip and the card take its project's colour. */}
          <div className="flex min-h-0 flex-col [&_[data-composer-card]]:rounded-t-none" data-project-color={projectColor ?? undefined}>
            <div
              className="flex min-h-10 min-w-0 shrink-0 items-center gap-1 rounded-t-[18px] border border-b-0 border-border bg-border/25 px-1.5 py-1 transition-colors"
              style={projectColor ? { borderColor: projectColor } : undefined}
              data-route-tray
            >
              {/* Where and branch depend on the folder: until there is one, say why instead of showing empty controls. */}
              {!cwd ? (
                <>
                  <span className="min-w-0 flex-1 px-1.5 py-0.5 text-ui text-muted" data-route-placeholder data-route-hint>
                    {folderProblem}
                  </span>
                  {/* No checkout of the link's repository: clone it, with the link's prompt kept for Start. */}
                  {linkRepo?.state === 'missing' && cloneEnabled && !cloneForm && (
                    <Button size="sm" onClick={() => useClone.getState().cloneInNewSession(`https://github.com/${linkRepo.repo}`, { start: true })} className="shrink-0" data-link-clone>
                      Clone {linkRepo.repo}
                    </Button>
                  )}
                </>
              ) : question ? (
                // No project and no git: nothing to choose about where Claude works.
                <>
                  <button
                    type="button"
                    onClick={() => setPickerRequest((n) => n + 1)}
                    aria-label={`${QUESTION_LABEL}. Pick a project instead`}
                    data-tooltip="Pick a project instead"
                    data-route-project
                    data-route-question
                    className="flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-ui font-semibold text-text hover:bg-border/50"
                  >
                    <ProjectIcon project={project} root={cwd} size={16} />
                    <span className="truncate">{QUESTION_LABEL}</span>
                  </button>
                  <span aria-hidden className="text-faint">
                    /
                  </span>
                  <span className="min-w-0 truncate px-1.5 text-ui text-muted" data-tooltip={cwd} data-route-question-note>
                    No project or git. {agent} works in a scratch folder.
                  </span>
                </>
              ) : (
                <>
                  {/* With project tags on, the project is a pill with its × inside: back to no project, a quick question. */}
                  <span
                    className={`flex h-7 min-w-0 shrink items-center rounded-md ${tagging && questionsDir ? (projectColor ? '' : 'bg-text/8') : ''}`}
                    style={tagging && questionsDir && projectColor ? { backgroundColor: `color-mix(in srgb, ${projectColor} 18%, transparent)` } : undefined}
                    data-route-project-pill={tagging && questionsDir ? true : undefined}
                  >
                    {tagging && questionsDir ? (
                      // A tag, not a menu: the project changes with @ or the list, and the × drops it.
                      <span className="flex h-7 min-w-0 shrink items-center gap-1.5 pr-1 pl-1.5 text-ui font-semibold text-text" data-tooltip={cwd} data-route-project>
                        <ProjectIcon project={project} root={cwd} size={16} />
                        <span className="truncate">{projectName}</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPickerRequest((n) => n + 1)}
                        aria-label={`Project: ${projectName}. Change project`}
                        data-tooltip={cwd}
                        data-route-project
                        className="flex h-7 min-w-0 shrink items-center gap-1.5 rounded-md px-1.5 text-ui font-semibold text-text hover:bg-border/50"
                      >
                        <ProjectIcon project={project} root={cwd} size={16} />
                        <span className="truncate">{projectName}</span>
                      </button>
                    )}
                    {tagging && questionsDir && (
                      <button
                        type="button"
                        onClick={() => changeFolder(questionsDir)}
                        aria-label="Ask without a project"
                        data-tooltip="Ask without a project"
                        data-project-tag-clear
                        className="mr-1 grid size-5 shrink-0 place-items-center rounded text-muted hover:bg-border/60 hover:text-text"
                      >
                        <X size={12} strokeWidth={2.25} aria-hidden />
                      </button>
                    )}
                  </span>
                  <span aria-hidden className="text-faint">
                    /
                  </span>
                  <ChoiceMenu
                    name="workspace"
                    // The branch beside it truncates instead: "Current checkout" stays readable.
                    fixed
                    value={useWorktree && !noWorktree ? 'worktree' : 'current'}
                    onChange={(workspace) => update({ workspace })}
                    // Worktrees and branches are Claude Code's options: another provider works in the folder as it is.
                    disabled={noWorktree}
                    title={runWith && noWorktree ? notWithYet(runWith) : routeHint({ worktree: useWorktree, isGitRepo: canWorktree, branch: githubPr ? prBranch(githubPr) : (checkoutBranch ?? branch), name: effectiveName })}
                    heading={githubPr ? `Work on #${githubPr.number} in` : 'Where'}
                    chevron
                    width={githubPr ? 340 : 300}
                    choices={
                      githubPr
                        ? [
                            { value: 'current', label: 'Current checkout', description: prCurrentBlocked ?? `Checks out ${githubPr.headRefName} here first`, disabled: prCurrentBlocked !== null },
                            { value: 'worktree', label: 'New worktree from the pull request', description: canWorktree ? `Branch ${prBranch(githubPr)}, at the pull request's latest commit` : 'Needs a git repository', disabled: !canWorktree },
                          ]
                        : [
                            { value: 'current', label: 'Current checkout', description: 'Edits land in your working copy' },
                            { value: 'worktree', label: 'New worktree', description: canWorktree ? 'Isolated copy, branched from the one you pick' : 'Needs a git repository', disabled: !canWorktree },
                          ]
                    }
                    extra={
                      (useWorktree || prReadOnly) && (
                        <>
                        {prReadOnly && githubPr && (
                          <p className="mx-3 mt-1 mb-1 flex items-start gap-1.5 text-meta text-caution" data-github-fork-caution>
                            <TriangleAlert size={12} className="mt-0.5 shrink-0" aria-hidden />
                            {forkCaution(githubPr.number)}
                          </p>
                        )}
                        {useWorktree && (
                        <label
                          className="mx-3 mt-1 mb-1 flex h-6 items-center rounded-md border border-border bg-bg px-2 font-mono text-meta focus-within:border-accent-ink"
                          data-tooltip={`Branch ${githubPr ? prBranch(githubPr) : `worktree-${effectiveName}`} in .claude/worktrees/${effectiveName}`}
                        >
                          {!githubPr && <span className="text-faint">worktree-</span>}
                          <input
                            data-worktree-name
                            aria-label="Worktree name"
                            className="w-full min-w-0 bg-transparent text-text outline-none placeholder:text-faint"
                            value={nameTouched ? worktreeName : ''}
                            placeholder={suggestedName}
                            spellCheck={false}
                            onChange={(e) => {
                              setNameTouched(e.target.value !== '');
                              setWorktreeName(e.target.value.replace(/[^A-Za-z0-9._-]/g, '-'));
                            }}
                          />
                        </label>
                        )}
                        </>
                      )
                    }
                    actions={
                      isProject
                        ? [{ label: 'Save as project default', hint: modelUnknown ? 'Pick a model first' : unsaved ? undefined : 'Saved', disabled: !unsaved, data: { 'data-save-project-defaults': true }, onSelect: () => void saveAsProjectDefault() }]
                        : undefined
                    }
                  >
                    {useWorktree && !noWorktree ? <FolderGit2 size={14} className="shrink-0" aria-hidden /> : <Folder size={14} className="shrink-0" aria-hidden />}
                    <span>{useWorktree && !noWorktree ? 'New worktree' : 'Current checkout'}</span>
                  </ChoiceMenu>

                  {githubPr ? (
                    <span className="flex min-w-0 items-center gap-1.5 px-2 font-mono text-ui text-muted" data-tooltip={useWorktree ? `The pull request's branch, at its latest commit` : `gh pr checkout ${githubPr.number} switches this folder to it`}>
                      <GitBranch size={14} className="shrink-0" aria-hidden />
                      <span className="truncate" data-route-branch>
                        {useWorktree ? prBranch(githubPr) : githubPr.headRefName}
                      </span>
                    </span>
                  ) : useWorktree && !noWorktree ? (
                    <ChoiceMenu
                      name="base"
                      disabled={noWorktree}
                      value={d.baseRef}
                      onChange={(baseRef) => update({ baseRef })}
                      title={runWith && noWorktree ? notWithYet(runWith) : 'The branch the new worktree starts from'}
                      heading="Branch from"
                      chevron
                      mono
                      search="Search branches"
                      width={300}
                      choices={baseChoices({
                        remote: gitStatus?.pushRemote ?? null,
                        baseBranch: gitStatus?.baseBranch ?? null,
                        current: gitBranches.current,
                        branches: gitBranches.branches,
                        remoteBranches: gitBranches.remoteBranches ?? [],
                        selected: d.baseRef,
                      })}
                    >
                      <GitBranch size={14} className="shrink-0" aria-hidden />
                      <span className="truncate" data-route-branch>
                        {trayBranch}
                      </span>
                    </ChoiceMenu>
                  ) : gitBranches.branches.length > 0 ? (
                    <ChoiceMenu
                      name="branch"
                      disabled={noBranch}
                      value={checkoutBranch ?? gitBranches.current ?? ''}
                      onChange={(b) => update({ branch: b === gitBranches.current ? '' : b })}
                      title={runWith && noBranch ? notWithYet(runWith) : 'Check out a branch before the session starts. Git keeps uncommitted changes, or refuses when they conflict.'}
                      heading="Branch"
                      chevron
                      mono
                      search="Search branches"
                      width={300}
                      choices={[
                        ...(gitBranches.current ? [] : [{ value: '', label: 'Stay on the current checkout' }]),
                        ...filterBranches(branchOptions, gitBranches.current, '').map((b) => ({ value: b, label: b, note: branchNote(b, gitBranches.current, gitStatus?.behindUpstream ?? null) ?? onRemote.find((r) => r.name === b)?.remote, ...(gitBranches.checkedOutElsewhere?.includes(b) ? { disabled: true, description: ELSEWHERE_NOTE } : {}) })),
                      ]}
                    >
                      <GitBranch size={14} className="shrink-0" aria-hidden />
                      <span className="truncate" data-route-branch>
                        {trayBranch}
                      </span>
                    </ChoiceMenu>
                  ) : (
                    <span className="flex min-w-0 items-center gap-1.5 px-2 text-ui text-muted">
                      <GitBranch size={14} className="shrink-0" aria-hidden />
                      <span className="truncate" data-route-branch>
                        {trayBranch}
                      </span>
                    </span>
                  )}

                  <span className="flex-1" />
                  {/* The quick way to the most common route change; the menu has the details (base, name). */}
                  <label
                    className={`flex shrink-0 items-center gap-2 px-1.5 text-ui ${canWorktree && !noWorktree ? 'cursor-pointer text-muted' : 'text-faint'}`}
                    data-tooltip={runWith && noWorktree ? notWithYet(runWith) : canWorktree ? 'Work in an isolated copy of the repository' : 'Needs a git repository'}
                  >
                    Worktree
                    <Switch checked={useWorktree && !noWorktree} disabled={!canWorktree || noWorktree} onChange={(on) => update({ workspace: on ? 'worktree' : 'current' })} dataAttrs={{ 'data-worktree-switch': true }} />
                  </label>
                </>
              )}
            </div>

            {/* A queued item gets a box of its own: opening or leaving one never touches New session's prompt. */}
            <Composer
              key={fromLater ? `queued:${fromLater.id}` : fromSchedule ? `schedule:${fromSchedule.id}` : 'new'}
              draftKey={draftKey}
              carryOver
              // Claude Code's word: colour it in the box (the one-turn option is on a running session's chip only).
              ultrathink={!runWith}
              savedPrompts={{ root: cwd && !question ? cwd : null, projectName: projectName ?? 'This project' }}
              links={{ sessionId: null, root: cwd }}
              // ↑ brings back the first message of a session you started earlier.
              // Not while editing a queued or scheduled prompt: that box holds one message already.
              history={fromLater || fromSchedule ? undefined : promptHistory}
              projectTags={
                tagging
                  ? {
                      list: tagList,
                      onPick: (root) => {
                        setTaggedRoot(root);
                        changeFolder(root);
                      },
                      // Taking the tag out of the text goes back to no project.
                      current:
                        taggedRoot === cwd && cwd && !question && questionsDir
                          ? {
                              token: `@${projectName}`,
                              root: cwd,
                              onRemove: () => {
                                setTaggedRoot(null);
                                changeFolder(questionsDir);
                              },
                            }
                          : undefined,
                    }
                  : undefined
              }
              github={{ root: cwd && !question ? cwd : null }}
              onDraftLoaded={onDraftLoaded}
              restored={restored !== null}
              onTextChange={onPromptChange}
              onAttachmentsChange={setDraftAttachments}
              cwd={cwd}
              // Another provider's own slash commands: Claude Code's would mean nothing to it.
              commands={runWith ? (readiness?.commands ?? []) : commands}
              placeholder={question ? 'Ask Claude anything' : runWith ? askWhat(runWith) : savedPromptCount > 0 ? 'What should Claude work on? Type / for saved prompts.' : 'What should Claude work on?'}
              large
              frameColor={projectColor}
              autoFocus
              focusRequest={focusRequest}
              submitRequest={submitRequest}
              preset={preset}
              localContext
              onContextChange={setDraftContext}
              controls={controls}
              // Claude Code's plan usage for the profile; another provider's, its premium requests. Codex's windows go
              // without their cost here: its extra chips need the room, and the session's footer shows it.
              info={runWith && !planUsage ? <ProviderUsage profileId={profileId} provider={runWith} form="footer" /> : <UsageBand profileId={profileId} footer cost={!runWith} />}
              usage={usageLines.length ? { text: usageLines.map((line) => `${line.label} ${Math.round(line.percent)}%`).join(' · '), onOpen: () => openUsage(profileId) } : null}
              above={
                <>
                  {missingProfile && (
                    <Notice
                      tone="caution"
                      className="mt-1.5"
                      actions={
                        <>
                          {canMatchProfile(profileOverride) && (
                            <Button size="sm" onClick={openSyncProfiles} data-missing-profile-match>
                              Match…
                            </Button>
                          )}
                          <Button size="sm" onClick={() => pickProfile(profileId)} data-missing-profile-use>
                            Use {profiles.find((p) => p.id === profileId)?.name ?? 'the default'}
                          </Button>
                        </>
                      }
                      data-missing-profile-notice
                    >
                      {missingProfile}.
                    </Notice>
                  )}
                  {signInTo && <BlockedError reason={signInTo} className="mt-1.5" />}
                  <div role="status" aria-live="polite" className="empty:hidden">
                    {switched && switchedBack && (
                      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md bg-accent/10 px-2 py-1 text-meta text-text" data-provider-switch-notice>
                        <Info size={12} className="shrink-0 text-accent-ink" aria-hidden />
                        <span className="min-w-0 flex-1">{switched.text}</span>
                        <button
                          type="button"
                          className="shrink-0 text-link hover:underline"
                          onClick={() => {
                            pinnedProfile.current = switched.back;
                            setProfileOverride(switched.back);
                            setSwitched(null);
                          }}
                          data-provider-switch-back
                        >
                          Back to {switchedBack}
                        </button>
                      </div>
                    )}
                  </div>
                </>
              }
              onCycleMode={() => update({ permissionMode: nextMode(d.permissionMode) })}
              disabledReason={blockedReason}
              onSubmit={(text, attachments, requested, parts) => {
                // Editing a schedule, Enter saves it: nothing starts.
                if (fromSchedule) return saveOpenSchedule(false);
                // Scheduling, Enter opens the dialog rather than starting a session; the text stays in the box.
                if (scheduleFirst && !question && !fromLater && !runAs && !asOrchestrator) {
                  openSchedule();
                  return false;
                }
                // A pipeline picked in Run as: Enter runs it, with the text as its task.
                if (runAs && !noPipeline) return runPipelineWith(runAs.id, text, attachments);
                // At the focus limit, Enter does what Start now says (Start anyway comes through as `requested`). With only
                // images there is nothing to queue, so the gate asks.
                if (queuesAtLimit && requested !== true && canQueue) return queuePrompt(text, attachments, parts);
                return create(text, attachments, parts, { skipGate: requested === true });
              }}
              // The queue starts Claude Code sessions: not with another provider yet.
              onEscape={
                fromSchedule
                  ? () => {
                      closeSchedule();
                      return true;
                    }
                  : undefined
              }
              secondary={fromSchedule || (runWith && !runWithInfo?.supports.includes('later')) ? undefined : { shortcut: 'new-session.queue', onSubmit: (text, attachments, parts) => queuePrompt(text, attachments, parts) }}
              submitControl={(box) => (
                <>
                  {!question && !fromSchedule && !fromLater && (
                    // One session, an orchestrator (with any agent), or a pipeline where one can run. With another
                    // provider the pipelines stay listed, off, so they say why rather than going missing.
                    <RunAsChip
                      pipelines={canPipeline ? projectPipelines : []}
                      value={noPipeline ? null : runAs}
                      onChange={(id) => (setPendingStart(null), setRunAsId(id))}
                      root={pipelineRoot}
                      openRequest={runAsMenu}
                      disabled={box.sending}
                      orchestrator={{ on: asOrchestrator, onChange: (on) => (setPendingStart(null), setOrchestrate(on)) }}
                      {...(runWith && noPipeline ? { noPipelines: notWithYet(runWith) } : {})}
                    />
                  )}
                  <StartButton
                    state={startButtonState({
                      ...box,
                      startBlocked,
                      branchBlocked: branchTaken ?? (githubPr && !useWorktree ? prCurrentBlocked : null),
                      canWorktree,
                      worktree: useWorktree,
                      question,
                      // Opened with Start after this one…: queueing is what it is for.
                      queueFirst: startAfterId !== null && wait.kind === 'session' && wait.sessionId === startAfterId,
                      canSchedule: true,
                      canTrigger: !fromLater,
                      atFocusLimit: queuesAtLimit ? focus.mode : null,
                      canPipeline,
                      runAs,
                      orchestrator: asOrchestrator,
                      scheduleFirst: scheduleFirst && !fromLater,
                      editingSchedule: fromSchedule !== null,
                      provider: runWith ? { reason: notWithYet(runWith), supports: runWithInfo?.supports ?? [] } : null,
                    })}
                    onAction={(action) =>
                      action === 'save-schedule'
                        ? box.submit()
                        : action === 'save-run'
                          ? box.submitWith(() => saveOpenSchedule(true))
                          : action === 'queue'
                        ? box.submitSecondary()
                        : action === 'schedule'
                          ? openSchedule()
                          : action === 'trigger'
                            ? openTrigger()
                            : action === 'start-worktree'
                              ? box.submitWith((text, attachments, parts) => create(text, attachments, parts, { worktree: true }))
                              : action === 'start-anyway'
                                ? setSubmitRequest((n) => n + 1)
                              : action === 'start-one'
                                ? (setRunAsId(null), box.submitWith((text, attachments, parts) => create(text, attachments, parts)))
                                : action === 'pipeline' && runAs
                                  ? box.submitWith((text, attachments) => runPipelineWith(runAs.id, text, attachments))
                                  : box.submit()
                    }
                    data={{ 'data-composer-submit': true }}
                  />
                </>
              )}
            />
          </div>

          {/* What Start will run: a pipeline's steps, once there is a task. */}
          {runAs && draftPrompt.trim() !== '' && <RunAsSteps name={runAs.name} steps={runAsSteps(runAs, modelWord(shownModel === AUTO_MODEL ? null : shownModel || null))} onChange={() => setRunAsMenu((n) => n + 1)} />}

          {notice && (
            <div className="flex min-h-5 shrink-0 items-center px-2 text-meta text-muted" data-tray-footer>
              <span className="flex min-w-0 items-center">{notice}</span>
            </div>
          )}

          {/* Its own line, so it is read whole: what starting from an issue or pull request does, and doesn't. */}
          {githubItem && (
            <p className="flex shrink-0 items-center justify-center gap-1.5 px-2 text-center text-meta text-muted" data-github-start-note>
              <ShieldCheck size={13} className="shrink-0" aria-hidden />
              {startNote(githubItem.type)}
            </p>
          )}

          {busyFolder > 0 && (
            <div className="flex min-w-0 shrink-0 items-center gap-1.5 px-2 text-meta text-text" data-folder-busy-note>
              <TriangleAlert size={12} className="shrink-0 text-caution" aria-hidden />
              {busyFolder === 1 ? 'Another session is' : `${busyFolder} other sessions are`} working in this folder. They can overwrite each other’s work.
            </div>
          )}

          {queueLine}

          {cwd && options.addAsProject && !isProject && inspection?.exists && (
            <Checkbox checked={addAsProject} onChange={setAddAsProject} className="w-fit shrink-0 px-2 text-meta text-muted" dataAttrs={{ 'data-add-as-project': true }}>
              Add {basename(cwd)} to your projects
            </Checkbox>
          )}

          </main>

          <NewSessionContext projectName={projectName} root={cwd} sections={sections} rows={pickUp} focus={focus} now={now} defaults={defaults}>
            {cwd && projectName && <QueuedInProject cwd={cwd} projectName={projectName} now={now} />}
          </NewSessionContext>
        </div>
      </div>
      {scheduling && <ScheduleDialog draft={scheduling} schedule={null} onClose={() => setScheduling(null)} onSaved={onScheduled} />}
      {timingOpen && fromSchedule && scheduleTiming && cwd && (
        <ScheduleDialog
          draft={laterDraft(promptWithContext(draftPrompt, draftContext, cwd), draftAttachments, { typed: draftPrompt, context: draftContext }) ?? fromSchedule.draft}
          schedule={{ ...fromSchedule, ...scheduleTiming }}
          onClose={() => setTimingOpen(false)}
          onApply={(timing) => {
            setScheduleTiming(timing);
            setTimingOpen(false);
          }}
        />
      )}
    </div>
  );
}
