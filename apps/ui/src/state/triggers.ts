import {
  ACTIVE_HOURS_PROBLEM,
  DEFAULT_STATE_LABELS,
  describeHours,
  formatNext,
  hoursChangeAt,
  inActiveHours,
  type ActiveHours,
  defaultTriggerName,
  effectiveMaxAtOnce,
  eventRef,
  hasStateLabels,
  stateLabelKeys,
  TRIGGER_LIMITS,
  triggerProblem,
  triggerSessionTitle,
  type Effort,
  type PermissionMode,
  type TriggerAfterPause,
  type PipelineRunStatus,
  type ProjectDefaults,
  type StateLabels,
  type Trigger,
  type TriggerEvent,
  type TriggerSave,
  type TriggerSettings,
  type TriggerSource,
  type TriggerStart,
  type WorktreeBase,
} from '@seshboard/protocol/client';

// Event triggers (#180) in the window: the editor's form and its rules, and the words the Triggers tab and Upcoming
// show. Without React or the stores, so they are tested on their own.

/** Which issues an issues trigger picks up: those with a label, those assigned to you (or someone), or both. */
export type WhichIssues = 'label' | 'assignee' | 'both';
export const WHICH_ISSUES: ReadonlyArray<{ value: WhichIssues; label: string }> = [
  { value: 'label', label: 'With a label' },
  { value: 'assignee', label: 'Assigned to me' },
  { value: 'both', label: 'Both' },
];

/** Which pull requests a reviews trigger picks up: those that ask you (or someone) for a review, with a label, or both. */
export const WHICH_REVIEWS: ReadonlyArray<{ value: WhichIssues; label: string }> = [
  { value: 'assignee', label: 'Asked of me' },
  { value: 'label', label: 'With a label' },
  { value: 'both', label: 'Both' },
];

/** The sources the editor shows; phase 2's are there, but can't be picked yet. */
export const TRIGGER_SOURCES = [
  { kind: 'ci', title: 'CI fails on a branch', detail: 'A failed workflow run', soon: false },
  { kind: 'issues', title: 'Issues for you', detail: 'Matches a label, you, or both', soon: false },
  { kind: 'reviews', title: 'Reviews for you', detail: 'A pull request asks for your review', soon: false },
  { kind: 'changes', title: 'Changes requested', detail: 'On a pull request a session opened', soon: true },
  { kind: 'command', title: 'A command', detail: 'Each new JSON line it prints', soon: true },
] as const;

/** The limits a new trigger starts with; Limits stays folded while both are at these. */
export const LIMIT_DEFAULTS = { atOnce: 3, waiting: 10 } as const;

/** What a new trigger starts with before Triggers settings say otherwise (the engine's defaults). */
export const NEW_TRIGGER_DEFAULTS: TriggerSettings['newTriggers'] = { waiting: 'none', maxWaiting: LIMIT_DEFAULTS.waiting, intervalMinutes: 5, profileId: null, model: null, workspace: 'worktree', stateLabels: false, doneWhenFinished: false };

/**
 * What happens to events that don't fit under a trigger's limit, as the three choices say it (the editor's Waiting list,
 * Triggers settings' New triggers): `none` looks again at the next check, `list` keeps a waiting list of up to N, `skip`
 * (a list of 0) only starts what fits right now.
 */
export type WaitingChoice = 'none' | 'list' | 'skip';
export const WAITING_CHOICES: ReadonlyArray<{ value: WaitingChoice; label: string }> = [
  { value: 'none', label: 'No waiting list: look again at the next check' },
  { value: 'list', label: 'Keep a waiting list' },
  { value: 'skip', label: "Skip what doesn't fit" },
];

export const waitingChoice = (waiting: 'list' | 'none', maxWaiting: number): WaitingChoice => (waiting === 'none' ? 'none' : maxWaiting === 0 ? 'skip' : 'list');

/** The fields a choice sets; a list of up to 0 is the skip choice, so Keep a waiting list needs at least 1. */
export function waitingFields(choice: WaitingChoice, maxWaiting: number): { waiting: 'list' | 'none'; maxWaiting: number } {
  if (choice === 'none') return { waiting: 'none', maxWaiting };
  if (choice === 'skip') return { waiting: 'list', maxWaiting: 0 };
  return { waiting: 'list', maxWaiting: maxWaiting > 0 ? maxWaiting : LIMIT_DEFAULTS.waiting };
}

/** Which trigger goes first when something is short (the cap over all triggers, starts per day, the usage guard). */
export type TriggerPriority = Trigger['priority'];
export const PRIORITIES: ReadonlyArray<{ value: TriggerPriority; label: string }> = [
  { value: 'high', label: 'High' },
  { value: 'normal', label: 'Normal' },
  { value: 'low', label: 'Low' },
];
export const PRIORITY_NAME: Record<TriggerPriority, string> = { high: 'High', normal: 'Normal', low: 'Low' };
/** A trigger's priority; Normal for one from an engine that doesn't send it yet. */
export const priorityOf = (trigger: Partial<Pick<Trigger, 'priority'>>): TriggerPriority => trigger.priority ?? 'normal';
/** 0 for High, 1 for Normal, 2 for Low: what sorts first. */
export const priorityRank = (priority: string): number => PRIORITIES.findIndex((p) => p.value === priority);

/** What the editor holds while you change it. */
export interface TriggerForm {
  id: string | null;
  projectRoot: string;
  name: string;
  /** The name follows the source until you type one. */
  nameTouched: boolean;
  kind: TriggerKind;
  branch: string;
  /** Empty: every workflow. */
  workflows: string[];
  /** Which issues (or pull requests) it picks up. */
  which: WhichIssues;
  label: string;
  /** `@me`, or a login: who the issues are assigned to, or whose review a pull request asks for. */
  assignee: string;
  collaboratorsOnly: boolean;
  stateLabels: StateLabels;
  assignOnPickUp: boolean;
  prompt: string;
  /** What each event starts: a session, or a run of `pipelineId` with the event as its task (#185). */
  start: 'session' | 'pipeline';
  /** The pipeline picked; kept while you switch to a session, so switching back finds it. */
  pipelineId: string | null;
  /** A pipeline's runs go on without stopping for you: plans approved, steps that wait started, questions decided. */
  unattended: boolean;
  /** A pipeline's Push opens the pull request without waiting for you. */
  autoPush: boolean;
  /** What it started moves to Done once it finished cleanly, instead of waiting in To review. */
  doneWhenFinished: boolean;
  profileId: string | null;
  model: string | null;
  effort: Effort | null;
  permissionMode: PermissionMode;
  workspace: 'current' | 'worktree';
  baseRef: WorktreeBase;
  maxAtOnce: number;
  /** What happens to events that don't fit under `maxAtOnce`: they wait (up to `maxWaiting`, 0 skips them), or are found again at the next check. */
  waiting: 'list' | 'none';
  maxWaiting: number;
  priority: TriggerPriority;
  /** What happens with what came in while it was off: Triggers settings' choice (`default`), or its own. */
  afterPause: TriggerAfterPause;
  /** Its own window of the week; null: Triggers settings' active hours, or any time. */
  activeHours: ActiveHours | null;
  intervalMinutes: number;
  paused: boolean;
  /** Watch only: a dry run that records what it would start and starts nothing. */
  watchOnly: boolean;
}

/** The editor's After a pause, time off or quiet hours, in its order: the default first, which a new trigger starts on. */
export const AFTER_PAUSE_CHOICES: ReadonlyArray<{ value: TriggerAfterPause; label: string; detail: string }> = [
  { value: 'default', label: 'Use the default', detail: '' },
  { value: 'start', label: 'Start what came in', detail: 'Oldest first, within its limits, whatever the turn-on asks. Each item is looked at again before it starts.' },
  { value: 'skip', label: 'Skip it', detail: 'What came in is marked as seen, whatever the turn-on asks. Only what comes in after starts.' },
];

/** The sources a trigger can be saved with. */
export type TriggerKind = TriggerSource['kind'];

/** The prompts a new trigger starts with, per source. */
export const DEFAULT_PROMPTS = {
  ci: 'CI failed on {{event.branch}} in {{event.workflow}} ({{event.url}}). Find the cause and fix it. Run the failing test locally if you can. Don’t push.',
  issues: 'Work on {{event.title}} ({{event.url}}). Read the issue first, ask me if something is unclear, then open a pull request that closes it.',
  reviews:
    'Review the pull request {{event.title}} ({{event.url}}). Read its description and its changes against {{event.base}}, and run the tests if you can. Write the review here: what must change, with the file and line, and what can stay. On a re-review, check that the earlier comments were addressed. Don’t push, and don’t post on GitHub.',
} as const satisfies Record<TriggerKind, string>;

/** The tasks a pipeline gets, per source: its steps say how (plan, build, check), and its Push step opens the pull request. */
export const DEFAULT_TASKS = {
  ci: 'CI failed on {{event.branch}} in {{event.workflow}} ({{event.url}}). Find the cause and fix it.',
  issues: 'Work on {{event.title}} ({{event.url}}).',
  reviews: 'Review the pull request {{event.title}} ({{event.url}}).',
} as const satisfies Record<TriggerKind, string>;

/** The prompt a new trigger starts with for a source and what it starts. */
export const defaultPrompt = (kind: TriggerKind, start: 'session' | 'pipeline') => (start === 'pipeline' ? DEFAULT_TASKS[kind] : DEFAULT_PROMPTS[kind]);

/** Which pipeline a trigger starts, of the project's: the one picked, while the project can still run it. */
export const formPipeline = <P extends { id: string }>(form: Pick<TriggerForm, 'start' | 'pipelineId'>, pipelines: readonly P[]): P | null => (form.start === 'pipeline' ? (pipelines.find((p) => p.id === form.pipelineId) ?? null) : null);

/** A mode a trigger may run in: never bypass permissions. */
const safeMode = (mode: PermissionMode | null | undefined): PermissionMode => (mode && mode !== 'bypassPermissions' ? mode : 'default');

/**
 * A new trigger's form: the issues source, the project's defaults (its own, else its profile's) for what sessions run
 * with, and a worktree when the project sets nothing, so more than one can run. `from` is New session's prompt and
 * choices (Start ▾ › Start when…).
 */
export function newTriggerForm(
  projectRoot: string,
  defaults: ProjectDefaults | null | undefined,
  from: Partial<Pick<TriggerForm, 'prompt' | 'profileId' | 'model' | 'effort' | 'permissionMode' | 'workspace' | 'baseRef' | 'start' | 'pipelineId'>> = {},
  fresh: TriggerSettings['newTriggers'] = NEW_TRIGGER_DEFAULTS,
): TriggerForm {
  const start = from.start ?? 'session';
  return {
    id: null,
    projectRoot,
    name: defaultTriggerName({ kind: 'issues', label: 'seshboard', assignee: '@me', collaboratorsOnly: true }),
    nameTouched: false,
    kind: 'issues',
    branch: '',
    workflows: [],
    which: 'both',
    label: 'seshboard',
    assignee: '@me',
    collaboratorsOnly: true,
    // Off, so What happens on GitHub? starts folded: the trigger changes nothing on the issue until you say so.
    stateLabels: { on: fresh.stateLabels, ...DEFAULT_STATE_LABELS },
    assignOnPickUp: false,
    prompt: from.prompt?.trim() || defaultPrompt('issues', start),
    start,
    pipelineId: from.pipelineId ?? null,
    unattended: false,
    autoPush: false,
    doneWhenFinished: fresh.doneWhenFinished,
    profileId: from.profileId ?? fresh.profileId,
    model: from.model ?? fresh.model ?? defaults?.model ?? null,
    effort: from.effort ?? defaults?.effort ?? null,
    permissionMode: safeMode(from.permissionMode ?? defaults?.permissionMode),
    // Triggers settings' workspace wins once it is changed from the worktree; until then the project's own default does.
    workspace: from.workspace ?? (fresh.workspace !== 'worktree' ? fresh.workspace : (defaults?.workspace ?? 'worktree')),
    baseRef: from.baseRef ?? defaults?.baseRef ?? 'fresh',
    maxAtOnce: LIMIT_DEFAULTS.atOnce,
    waiting: fresh.waiting,
    maxWaiting: fresh.maxWaiting,
    priority: 'normal',
    afterPause: 'default',
    activeHours: null,
    intervalMinutes: fresh.intervalMinutes,
    paused: false,
    watchOnly: false,
  };
}

/** A stored trigger as the editor's form (Edit…). */
export function triggerForm(trigger: Trigger): TriggerForm {
  const source = trigger.source;
  const issues = source.kind === 'issues' ? source : null;
  const reviews = source.kind === 'reviews' ? source : null;
  // A reviews trigger keeps its reviewer where an issues trigger keeps its assignee.
  const who = issues?.assignee ?? reviews?.reviewer ?? null;
  const label = issues?.label ?? reviews?.label ?? null;
  return {
    id: trigger.id,
    projectRoot: trigger.projectRoot,
    name: trigger.name,
    nameTouched: true,
    kind: source.kind,
    branch: source.kind === 'ci' ? (source.branch ?? '') : '',
    workflows: source.kind === 'ci' ? source.workflows : [],
    which: label && who ? 'both' : who ? 'assignee' : 'label',
    label: label ?? 'seshboard',
    assignee: who ?? '@me',
    collaboratorsOnly: issues?.collaboratorsOnly ?? reviews?.collaboratorsOnly ?? true,
    stateLabels: trigger.stateLabels,
    assignOnPickUp: trigger.assignOnPickUp,
    prompt: trigger.prompt,
    start: trigger.start?.kind ?? 'session',
    pipelineId: trigger.start?.kind === 'pipeline' ? trigger.start.pipelineId : null,
    unattended: trigger.start?.kind === 'pipeline' && trigger.start.unattended,
    autoPush: trigger.start?.kind === 'pipeline' && trigger.start.autoPush,
    doneWhenFinished: trigger.doneWhenFinished ?? false,
    profileId: trigger.draft.profileId,
    model: trigger.draft.model,
    effort: trigger.draft.effort,
    permissionMode: trigger.draft.permissionMode,
    workspace: trigger.draft.workspace,
    baseRef: trigger.draft.baseRef,
    maxAtOnce: trigger.maxAtOnce,
    waiting: trigger.waiting ?? 'list',
    maxWaiting: trigger.maxWaiting,
    priority: priorityOf(trigger),
    afterPause: trigger.afterPause ?? 'default',
    activeHours: trigger.activeHours ?? null,
    intervalMinutes: trigger.intervalMinutes,
    paused: trigger.paused,
    watchOnly: trigger.watchOnly ?? false,
  };
}

/**
 * The form for a whole trigger an agent drafted (or Open in editor): its fields, as `id` says (null: a new trigger). A new
 * trigger always starts with Triggers settings' waiting list, whatever the draft says; a changed one keeps its own.
 */
export function formFromDraft(draft: Trigger, id: string | null, fresh: TriggerSettings['newTriggers'] = NEW_TRIGGER_DEFAULTS): TriggerForm {
  const form = { ...triggerForm(draft), id };
  return id === null ? { ...form, waiting: fresh.waiting, maxWaiting: fresh.maxWaiting } : form;
}

/** The source a form describes. */
export function formSource(form: TriggerForm): TriggerSource {
  if (form.kind === 'ci') return { kind: 'ci', branch: form.branch.trim() || null, workflows: form.workflows };
  if (form.kind === 'reviews')
    return {
      kind: 'reviews',
      label: form.which === 'assignee' ? null : form.label.trim() || null,
      reviewer: form.which === 'label' ? null : form.assignee.trim() || null,
      collaboratorsOnly: form.collaboratorsOnly,
    };
  return {
    kind: 'issues',
    label: form.which === 'assignee' ? null : form.label.trim() || null,
    assignee: form.which === 'label' ? null : form.assignee.trim() || null,
    collaboratorsOnly: form.collaboratorsOnly,
  };
}

/**
 * Changes a form; the name follows the source while you haven't typed one, the folder holds `maxAtOnce` at 1, and the
 * source's prompt replaces the other source's while it is still the one a new trigger starts with.
 */
export function updateForm(form: TriggerForm, patch: Partial<TriggerForm>, defaultBranch: string | null = null): TriggerForm {
  const next = { ...form, ...patch };
  // A new trigger's filter (the seshboard label and you) fits issues; a review is asked of you, so it starts there.
  if (next.kind === 'reviews' && form.kind !== 'reviews' && !form.id && form.which === 'both' && form.label === 'seshboard' && patch.which === undefined) next.which = 'assignee';
  // The prompt follows the source and what it starts while it is still the one a new trigger starts with.
  if ((next.kind !== form.kind || next.start !== form.start) && form.prompt === defaultPrompt(form.kind, form.start)) next.prompt = defaultPrompt(next.kind, next.start);
  if (!next.nameTouched) next.name = defaultTriggerName(formSource(next), defaultBranch);
  // Sessions in the project's folder run one at a time; a pipeline run makes its own worktree.
  const inFolder = (f: TriggerForm) => f.start === 'session' && f.workspace === 'current';
  if (inFolder(next)) next.maxAtOnce = 1;
  else if (inFolder(form) && next.maxAtOnce === 1) next.maxAtOnce = LIMIT_DEFAULTS.atOnce;
  return next;
}

/** Why the form can't be saved, in words for the editor; null when it is fine. */
export function formProblem(form: TriggerForm): string | null {
  const filtered = form.kind === 'issues' || form.kind === 'reviews';
  if (filtered && (form.which === 'label' || form.which === 'both') && !form.label.trim()) return 'Type the label to look for.';
  if (form.kind === 'issues' && form.which !== 'label' && !form.assignee.trim()) return 'Pick who the issues are assigned to.';
  if (form.kind === 'reviews' && form.which !== 'label' && !form.assignee.trim()) return 'Pick whose review the pull requests ask for.';
  if (stateLabelsUnnamed(form)) return 'Give every state label a name.';
  return triggerProblem({ name: form.name, prompt: form.prompt, source: formSource(form), draft: { permissionMode: form.permissionMode }, start: formStart(form), activeHours: form.activeHours });
}

/** Whether state labels are on with one of the source's labels left without a name. */
const stateLabelsUnnamed = (form: Pick<TriggerForm, 'kind' | 'stateLabels'>) => hasStateLabels(form.kind) && form.stateLabels.on && stateLabelKeys(form.kind).some((key) => !form.stateLabels[key].trim());

/** What the trigger starts, as saved: a session, or the pipeline picked (empty until one is, which `formProblem` says). */
export const formStart = (form: Pick<TriggerForm, 'start' | 'pipelineId' | 'unattended' | 'autoPush'>): TriggerStart =>
  form.start === 'pipeline' ? { kind: 'pipeline', pipelineId: form.pipelineId ?? '', unattended: form.unattended, autoPush: form.autoPush } : { kind: 'session' };

/** What `triggers.save` gets from a form. */
export function formToSave(form: TriggerForm): TriggerSave {
  const issues = form.kind === 'issues';
  return {
    ...(form.id ? { id: form.id } : {}),
    projectRoot: form.projectRoot,
    name: form.name.trim(),
    source: formSource(form),
    prompt: form.prompt.trim(),
    start: formStart(form),
    draft: { profileId: form.profileId, model: form.model, effort: form.effort, permissionMode: safeMode(form.permissionMode) as Exclude<PermissionMode, 'bypassPermissions'>, workspace: form.workspace, baseRef: form.baseRef },
    maxAtOnce: form.start === 'session' && form.workspace === 'current' ? 1 : clamp(form.maxAtOnce, TRIGGER_LIMITS.atOnce),
    waiting: form.waiting,
    maxWaiting: clamp(form.maxWaiting, TRIGGER_LIMITS.waiting),
    priority: form.priority,
    afterPause: form.afterPause,
    activeHours: form.activeHours,
    intervalMinutes: clamp(form.intervalMinutes, TRIGGER_LIMITS.interval),
    // State labels are for issues and reviews; Assign to me for a label alone, since with an assignee every issue has one.
    stateLabels: hasStateLabels(form.kind) ? form.stateLabels : { ...form.stateLabels, on: false },
    assignOnPickUp: issues && form.which === 'label' && form.assignOnPickUp,
    doneWhenFinished: form.doneWhenFinished,
    paused: form.paused,
    watchOnly: form.watchOnly,
  };
}

const clamp = (n: number, limit: { min: number; max: number }) => Math.min(limit.max, Math.max(limit.min, Math.round(n)));

/**
 * The warning a label-only trigger gets on a repository more people work on: everyone's labelled issues would start
 * here. Null with an assignee in the filter, or when the repository has one collaborator (or gh can't tell).
 */
export function sharedRepoWarning(form: Pick<TriggerForm, 'kind' | 'which' | 'label'>, repo: string | null, collaborators: number | null): string | null {
  if (form.kind !== 'issues' || form.which !== 'label' || !repo || collaborators === null || collaborators <= 1) return null;
  return `${repo} has ${collaborators} collaborators. Everyone's ${form.label.trim() || 'labelled'} issues will start here. Pick Both, or turn on state labels in 3.`;
}

/** A part of the summary sentence: plain text, or a value the editor shows in bold. */
export interface SummaryPart {
  text: string;
  bold?: boolean;
}

/**
 * The sentence at the top of the editor: what starts the trigger, what it starts, and how many at once. Parts, so the
 * values can be bold without parsing. `kind` null (nothing picked yet) asks for a source; an issues filter without its
 * label or assignee asks for one.
 */
export function triggerSummary(
  form: Pick<TriggerForm, 'branch' | 'workflows' | 'which' | 'label' | 'assignee' | 'start' | 'workspace' | 'maxAtOnce'> & { kind: TriggerForm['kind'] | null },
  ctx: { defaultBranch?: string | null; login?: string | null; pipelineName?: string | null } = {},
): SummaryPart[] {
  const plain = (text: string): SummaryPart => ({ text });
  const bold = (text: string): SummaryPart => ({ text, bold: true });
  if (form.kind === null) return [plain('Pick what starts it.')];
  let when: SummaryPart[];
  if (form.kind === 'ci') {
    const branch = form.branch.trim() || ctx.defaultBranch;
    const last = form.workflows.length - 1;
    const workflows = form.workflows.length ? form.workflows.flatMap((w, i) => [...(i === 0 ? [] : [plain(i === last ? ' or ' : ', ')]), bold(w)]) : [plain('a workflow')];
    when = [plain('When '), ...workflows, plain(' fails on '), branch ? bold(branch) : plain('the default branch')];
  } else if (form.kind === 'reviews') {
    const label = form.which === 'assignee' ? null : form.label.trim();
    const who = form.which === 'label' ? null : form.assignee.trim();
    if (label === '' || who === '') return [plain('Add a label, or pick Asked of me.')];
    const reviewer = who === '@me' ? (ctx.login ? `@${ctx.login}` : 'you') : `@${who}`;
    when =
      label && who
        ? [plain('When a pull request with the '), bold(label), plain(' label asks '), bold(reviewer), plain(' for a review')]
        : label
          ? [plain('When a pull request gets the '), bold(label), plain(' label')]
          : [plain('When a pull request asks '), bold(reviewer), plain(' for a review')];
  } else {
    const label = form.which === 'assignee' ? null : form.label.trim();
    const who = form.which === 'label' ? null : form.assignee.trim();
    if (label === '' || who === '') return [plain('Add a label, or pick Assigned to me.')];
    const assignee = who === '@me' ? (ctx.login ? `@${ctx.login}` : 'you') : `@${who}`;
    when = label && who ? [plain('When an issue with the '), bold(label), plain(' label is assigned to '), bold(assignee)] : label ? [plain('When an issue gets the '), bold(label), plain(' label')] : [plain('When an issue is assigned to '), bold(assignee)];
  }
  const pipeline = form.start === 'pipeline';
  const then = pipeline ? (ctx.pipelineName ? [plain(', run '), bold(ctx.pipelineName), plain('.')] : [plain(', run a pipeline.')]) : [plain(', start a '), bold('session'), plain(form.workspace === 'current' ? " in the project's folder." : ' in a new worktree.')];
  // Sessions in the project's folder run one at a time, whatever the stepper held.
  const atOnce = !pipeline && form.workspace === 'current' ? 1 : form.maxAtOnce;
  const limit = atOnce === 1 ? [plain(' One at a time.')] : [plain(' Up to '), bold(String(atOnce)), plain(' at once.')];
  return [...when, ...then, ...limit];
}

/** The editor's sections, in order: issues and reviews triggers can do something on GitHub, CI's can't. */
export type TriggerSection = 'when' | 'which' | 'github' | 'start' | 'hours' | 'limits';
export const triggerSections = (kind: TriggerForm['kind']): TriggerSection[] => (hasStateLabels(kind) ? ['when', 'which', 'github', 'start', 'hours', 'limits'] : ['when', 'which', 'start', 'hours', 'limits']);

/** A section's number, by its place: CI's are 1 to 5. */
export const sectionNumber = (kind: TriggerForm['kind'], section: TriggerSection) => triggerSections(kind).indexOf(section) + 1;

/** Which section the form's problem (`formProblem`) is in, or `name` for the title; null when there is none. */
export function problemSection(form: TriggerForm): TriggerSection | 'name' | null {
  const problem = formProblem(form);
  if (!problem) return null;
  if (problem === ACTIVE_HOURS_PROBLEM) return 'hours';
  const issues = form.kind === 'issues';
  const filtered = issues || form.kind === 'reviews';
  if (filtered && ((form.which !== 'assignee' && !form.label.trim()) || (form.which !== 'label' && !form.assignee.trim()))) return 'which';
  if (stateLabelsUnnamed(form)) return 'github';
  // The rest are what it starts (the pipeline, the mode, the prompt), checked before the name.
  const startProblem = (form.start === 'pipeline' && !form.pipelineId) || (form.start === 'session' && form.permissionMode === 'bypassPermissions') || !form.prompt.trim();
  return startProblem || form.name.trim() ? 'start' : 'name';
}

/** Whether a section may show as one line: GitHub with nothing to do on the issue or pull request, When may it run? on Any time, Limits at their defaults (After a pause on Use the default too). */
export function foldable(form: TriggerForm, section: TriggerSection): boolean {
  if (section === 'github') return hasStateLabels(form.kind) && !form.stateLabels.on && !(form.kind === 'issues' && form.which === 'label' && form.assignOnPickUp);
  if (section === 'hours') return form.activeHours === null;
  if (section === 'limits') return formToSave(form).maxAtOnce === LIMIT_DEFAULTS.atOnce && form.waiting === 'none' && form.priority === 'normal' && form.afterPause === 'default';
  return false;
}

/** The sections folded when the editor opens. */
export const initialFolds = (form: TriggerForm): ReadonlySet<TriggerSection> => new Set(triggerSections(form.kind).filter((s) => foldable(form, s)));

/**
 * The folds that stay as the form changes: a section opens for good once it holds more than its one line says, or has
 * the form's problem. One the source doesn't show (GitHub for CI) keeps its fold for when it comes back.
 */
export function keptFolds(folded: ReadonlySet<TriggerSection>, form: TriggerForm, problem: TriggerSection | 'name' | null): ReadonlySet<TriggerSection> {
  const shown = triggerSections(form.kind);
  const kept = [...folded].filter((s) => s !== problem && (foldable(form, s) || !shown.includes(s)));
  return kept.length === folded.size ? folded : new Set(kept);
}

/**
 * A folded Limits' line: "3 sessions at once, no waiting list", with "high priority" when it isn't Normal, and its own
 * choice after a pause when it has one.
 */
export function limitsLine(form: Pick<TriggerForm, 'start' | 'workspace' | 'maxAtOnce' | 'waiting' | 'maxWaiting'> & { priority?: TriggerPriority; afterPause?: TriggerAfterPause }): string {
  const pipeline = form.start === 'pipeline';
  const atOnce = !pipeline && form.workspace === 'current' ? 1 : form.maxAtOnce;
  const unit = pipeline ? (atOnce === 1 ? 'run' : 'runs') : atOnce === 1 ? 'session' : 'sessions';
  const rest = form.waiting === 'none' ? 'no waiting list' : form.maxWaiting === 0 ? "skips what doesn't fit" : `up to ${form.maxWaiting} ${form.maxWaiting === 1 ? 'event' : 'events'} waiting`;
  const after = form.afterPause === 'skip' ? ', skips what came in after a pause' : form.afterPause === 'start' ? ', starts what came in after a pause' : '';
  return `${atOnce} ${unit} at once, ${rest}${form.priority && form.priority !== 'normal' ? `, ${PRIORITY_NAME[form.priority].toLowerCase()} priority` : ''}${after}`;
}

/** Whether a trigger's own hours let it run now, and when that changes: "Active now, quiet from today 18:00". */
export function hoursStatus(hours: ActiveHours, now: number): string {
  const change = hoursChangeAt(hours, now);
  const when = change === null ? null : formatNext(change, now).replace(/^(Today|Tomorrow)/, (word) => word.toLowerCase());
  // A window has a day, so one that never changes is open all the time.
  if (inActiveHours(hours, now)) return when ? `Active now, quiet from ${when}.` : 'Active now, all the time.';
  return `Quiet now, active from ${when}.`;
}

/** A folded When may it run?: Triggers settings' hours, which a trigger without its own follows, or any time. */
export const hoursLine = (settings: ActiveHours | null): string => (settings ? `Same as Triggers settings: ${describeHours(settings)}` : 'Any time');

/** The footer's line: what the first check does. */
export const firstCheckLine = (kind: TriggerKind) =>
  kind === 'ci'
    ? 'Failures from before now are marked as seen.'
    : kind === 'reviews'
      ? 'Reviews asked for now are marked as seen. Only new requests start a session.'
      : 'Issues that match now are marked as seen. Only new ones start a session.';

/** "checked 2m ago", "checked now", "not checked yet". */
export function checkedLine(at: number | null, now: number): string {
  if (at === null) return 'not checked yet';
  const diff = Math.max(0, now - at);
  if (diff < 60_000) return 'checked now';
  if (diff < 3_600_000) return `checked ${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `checked ${Math.floor(diff / 3_600_000)}h ago`;
  return `checked ${Math.floor(diff / 86_400_000)}d ago`;
}

/**
 * What Check now found, for its toast: new events, nothing new, or why the check didn't work. `ok` when it worked.
 * `found` is null when the engine didn't count (one from before the count, still running after the window reloaded).
 */
export function checkedNowLine(trigger: Pick<Trigger, 'name' | 'source' | 'paused' | 'pausedReason' | 'failures' | 'lastError' | 'blockedUntil'>, found: number | null, now: number): { text: string; ok: boolean } {
  if (trigger.paused) return { text: `${trigger.name}: ${pausedLine(trigger)}`, ok: false };
  if (trigger.blockedUntil !== null && trigger.blockedUntil > now) {
    return { text: `GitHub asked to slow down. ${trigger.name} checks again after ${new Date(trigger.blockedUntil).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}.`, ok: false };
  }
  if (trigger.failures > 0) return { text: `Couldn't check ${trigger.name}: ${trigger.lastError ?? 'unknown reason'}.`, ok: false };
  if (found === null) return { text: `Checked ${trigger.name}.`, ok: true };
  if (found === 0) return { text: `Checked ${trigger.name}. Nothing new.`, ok: true };
  const what = trigger.source.kind === 'ci' ? (found === 1 ? 'failed run' : 'failed runs') : trigger.source.kind === 'reviews' ? (found === 1 ? 'review' : 'reviews') : found === 1 ? 'issue' : 'issues';
  return { text: `Checked ${trigger.name}. ${found} new ${what}.`, ok: true };
}

/** Where the work on a started event is, from its session or pipeline run: working, waiting for you, or finished. */
export type EventSessionState = 'working' | 'needs-you' | 'finished';

/**
 * Where a pipeline run is, as an event's state: a step works (or it waits for a slot, or for the next start), it waits
 * for you (a stop, a step to confirm, Push), or it ended. A run that is gone counts as finished.
 */
export function runEventState(status: PipelineRunStatus | null): EventSessionState {
  if (status === 'running' || status === 'paused') return 'working';
  if (status === 'waiting') return 'needs-you';
  return 'finished';
}

/** The events a card shows, newest first, waiting ones before the rest. */
export function cardEvents(events: readonly TriggerEvent[]): TriggerEvent[] {
  const rank = (e: TriggerEvent) => (e.status === 'started' || e.status === 'queued' ? 0 : e.status === 'waiting' ? 1 : 2);
  return [...events].sort((a, b) => rank(a) - rank(b) || (a.status === 'waiting' && b.status === 'waiting' ? a.createdAt - b.createdAt : b.createdAt - a.createdAt));
}

/** How many of a trigger's sessions are busy, how many events wait, and how many failed to start. */
export function triggerCounts(trigger: Pick<Trigger, 'maxAtOnce' | 'draft'>, events: readonly TriggerEvent[], busy: (event: TriggerEvent) => boolean) {
  return {
    busy: events.filter(busy).length,
    max: effectiveMaxAtOnce(trigger),
    waiting: events.filter((e) => e.status === 'waiting').length,
    skipped: events.filter((e) => e.status === 'skipped').length,
    failed: events.filter((e) => e.status === 'failed').length,
  };
}

/** The pill after a trigger's name: "2 of 3 busy", "1 failed to start", "1 waiting", "Paused", or nothing. */
export function statusPill(trigger: Pick<Trigger, 'paused'> & { watchOnly?: boolean }, counts: { busy: number; max: number; waiting: number; failed?: number }): { text: string; tone: 'working' | 'muted' | 'caution' } | null {
  if (trigger.paused) return { text: 'Paused', tone: 'caution' };
  if (trigger.watchOnly) return { text: 'Watch only', tone: 'muted' };
  if (counts.busy > 0) return { text: `${counts.busy} of ${counts.max} busy`, tone: 'working' };
  if (counts.failed) return { text: `${counts.failed} failed to start`, tone: 'caution' };
  if (counts.waiting > 0) return { text: `${counts.waiting} waiting`, tone: 'muted' };
  return null;
}

/** Why a trigger is paused, as its card says it. */
export function pausedLine(trigger: Pick<Trigger, 'paused' | 'pausedReason' | 'failures'>): string | null {
  if (!trigger.paused) return null;
  if (!trigger.pausedReason) return 'Paused by you.';
  const reason = trigger.pausedReason.replace(/\.$/, '');
  return trigger.failures >= 5 ? `Paused after ${trigger.failures} failed checks: ${reason}.` : /^imported/i.test(reason) ? `${reason}.` : `Paused: ${reason}.`;
}

/**
 * Why a waiting event waits when a limit over all triggers holds it ("waits: 6 at once across all triggers", "waits: day
 * limit reached", "waits: usage above 80%", "waits: outside active hours"); null when it only waits for its own trigger's slot.
 */
export const waitReason = (event: Pick<TriggerEvent, 'status' | 'reason'>): string | null => (event.status === 'waiting' && event.reason?.startsWith('waits:') ? event.reason.trim() : null);

/** The second line of an event row: what it is, and where it stands. */
export function eventDetail(event: TriggerEvent, now: number, extra: { position?: number; of?: number } = {}): string {
  const at = clock(event.startedAt ?? event.createdAt, now);
  const what = event.kind === 'ci' ? [eventRef(event), event.fields.commit ? `commit ${event.fields.commit}` : null, at] : [event.kind === 'pr' ? 'review' : 'issue'];
  switch (event.status) {
    case 'waiting':
      return [...what.slice(0, event.kind === 'ci' ? 2 : 1), waitReason(event) ?? 'waiting for a slot', extra.position ? `${extra.position} of ${extra.of}` : null].filter(Boolean).join(' · ');
    case 'queued':
      return [...what, `in the queue: ${event.reason ?? 'a limit holds it'}`].filter(Boolean).join(' · ');
    case 'skipped':
      return `skipped: ${event.reason ?? 'no reason'}`;
    case 'replaced':
      return `replaced: ${event.reason ?? 'a newer failure took its place'}`;
    case 'watched':
      return `would start · ${at}`;
    case 'failed':
      // "couldn't start, tries again at the next check (1 of 3): …" or "couldn't start after 3 tries: …".
      return event.reason ?? "couldn't start";
    case 'started':
      return event.kind === 'ci' ? what.filter(Boolean).join(' · ') : event.kind === 'pr' ? `review · started ${at}` : `issue · picked up ${at}`;
  }
}

/** "#214 Archive keeps the scroll position", or "Fix test on main" for a run: the title its session gets. */
export const eventTitle = (event: TriggerEvent): string => triggerSessionTitle(event);

/** For screen readers: "Issue 214, Archive keeps the scroll position, waiting for a slot, 1 of 10". */
export function speakEvent(event: TriggerEvent, state: EventSessionState | null, extra: { position?: number; of?: number } = {}): string {
  const what =
    event.kind === 'issue'
      ? `Issue ${event.fields.number ?? ''}, ${event.title}`
      : event.kind === 'pr'
        ? `Review of pull request ${event.fields.number ?? ''}, ${event.title}`
        : `${event.fields.workflow || 'CI'} failed on ${event.fields.branch || 'the branch'}, run ${event.fields.number || event.fields.run || ''}`;
  const where =
    event.status === 'waiting'
      ? `${waitReason(event)?.replace(/^waits: /, 'waiting, ') ?? 'waiting for a slot'}${extra.position ? `, ${extra.position} of ${extra.of}` : ''}`
      : event.status === 'started'
        ? state === 'working'
          ? 'working'
          : state === 'needs-you'
            ? 'needs you'
            : 'finished'
        : event.status === 'queued'
          ? 'in the queue'
          : event.status === 'watched'
            ? 'would start'
          : `${event.status}, ${event.reason ?? ''}`.replace(/, $/, '');
  return `${what}, ${where}`;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** "14:02" today, "yesterday", else the day. */
export function clock(at: number, now: number): string {
  const d = new Date(at);
  const n = new Date(now);
  const days = Math.round((Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86_400_000);
  if (days === 0) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (days === 1) return 'yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** "Any workflow" or "CI, Lint", for a CI trigger's meta line. */
export const workflowsLine = (workflows: readonly string[]) => (workflows.length ? workflows.join(', ') : 'Any workflow');
