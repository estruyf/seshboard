import { createPatch } from 'diff';
import { branchOfBase, copiedFieldsHash, describeHours, isBranchBase, stateLabelKeys, type CopiedFields, type WorktreeBase, type StateLabels, type Trigger, type TriggerFitProfile, type TriggerFitProposal, type TriggerRepoInfo, type TriggerSave, type TriggerSource, type TriggerStart } from '@seshboard/protocol/client';
import { MODE_LABEL } from '../lib/modes.ts';
import { parseUnifiedDiff, type UnifiedRow } from '../lib/unifiedDiff.ts';
import { AFTER_PAUSE_CHOICES, sharedRepoWarning, waitingChoice, WAITING_CHOICES } from './triggers.ts';

// Duplicate to…, Sync from… and Fit with AI, without React or the stores: what a trigger becomes in another project,
// what doesn't exist there, the diff between two triggers, what Sync ticks by default, and the copies of a trigger.

/** What of a trigger travels between projects: everything but where it is, its checks and its history. */
export type TriggerFields = Pick<Trigger, 'name' | 'prompt' | 'source' | 'start' | 'draft' | 'paused' | 'priority' | 'afterPause' | 'activeHours' | 'maxAtOnce' | 'waiting' | 'maxWaiting' | 'intervalMinutes' | 'stateLabels' | 'assignOnPickUp' | 'doneWhenFinished'>;

export const fieldsOf = (t: TriggerFields): TriggerFields => ({
  name: t.name,
  prompt: t.prompt,
  source: t.source,
  start: t.start,
  draft: t.draft,
  paused: t.paused,
  priority: t.priority,
  // A trigger stored before the choice existed is on the default.
  afterPause: t.afterPause ?? 'default',
  // A trigger stored before its own hours existed has none.
  activeHours: t.activeHours ?? null,
  maxAtOnce: t.maxAtOnce,
  waiting: t.waiting,
  maxWaiting: t.maxWaiting,
  intervalMinutes: t.intervalMinutes,
  stateLabels: t.stateLabels,
  assignOnPickUp: t.assignOnPickUp,
  doneWhenFinished: t.doneWhenFinished,
});

/** `triggers.save` for a trigger in `projectRoot` (`id`: changes that one), with where it came from. */
export function toSave(fields: TriggerFields, projectRoot: string, copiedFrom: NonNullable<Trigger['copiedFrom']>, id?: string): TriggerSave {
  const f = fieldsOf(fields);
  return { ...(id ? { id } : {}), projectRoot, ...f, copiedFrom };
}

/** Where a copy came from, as it is saved: the original, when, and the fingerprint of what it took from it. */
export const copiedFromOf = (original: Pick<Trigger, 'id' | 'updatedAt'> & CopiedFields, now: number): NonNullable<Trigger['copiedFrom']> => ({ triggerId: original.id, at: copyStamp(now, original), fieldsHash: copiedFieldsHash(original) });

/**
 * What a trigger becomes in another project before any fitting: the same fields, a new folder, and where it came from.
 * No id, so saving makes a new trigger.
 */
export function copyToProject(trigger: Trigger, targetRoot: string, now: number): TriggerSave {
  return toSave(trigger, targetRoot, copiedFromOf(trigger, now));
}

// --- What doesn't exist in the target ---------------------------------------------------------------------------------

/** Something the trigger uses that the target project doesn't have. */
export interface FitCheck {
  /** `label`, `branch`, `base`, `pipeline` or `workflow:<name>`. */
  id: string;
  kind: 'label' | 'workflow' | 'branch' | 'base' | 'pipeline';
  /** "The label `seshboard` doesn't exist in hunkdory". */
  message: string;
  /** What it is now (a label, a workflow, a branch, a pipeline id). */
  value: string;
  /** What the target has instead: the picker's options. A pipeline's value `''` is "a session instead". */
  choices: Array<{ value: string; label: string }>;
  /** What is picked until you pick another: the trigger as it is, or for a pipeline the same-named one, or a session. */
  initial: string;
  /** `initial` was chosen for you (a pipeline's same-named one, or a session): it still needs a look. */
  autoPicked: boolean;
  /** GitHub's list couldn't be read, so nothing is known to pick from: the check only says so. */
  unread?: boolean;
}

/** Why the target's repository can't be read, in words; null when it can. */
export const repoProblem = (info: TriggerRepoInfo | null): string | null => (info === null ? 'Seshboard could not read the repository.' : (info.problem ?? (info.repo ? null : 'The project has no GitHub remote.')));

const lower = (s: string) => s.trim().toLowerCase();

/** The branch a worktree base names, without a remote's name (`origin/dev` is `dev`); null for `fresh` and `head`. */
export function baseBranch(base: WorktreeBase): string | null {
  if (!isBranchBase(base)) return null;
  const remote = /^refs\/remotes\/[^/]+\/(.+)$/.exec(base);
  return remote ? remote[1]! : base.slice('refs/heads/'.length);
}

/** Where a new worktree starts, in words: "the default branch", "the project's current branch", "dev". */
export function baseWords(base: WorktreeBase): string {
  if (base === 'fresh') return 'the default branch';
  if (base === 'head') return "the project's current branch";
  return isBranchBase(base) ? branchOfBase(base) : String(base);
}

/**
 * What the trigger uses that the target doesn't have: a label, a workflow, a branch, the branch new worktrees start
 * from, a pipeline, each with the choices that do exist there. GitHub's answers are only checked when the target's repo
 * info has none missing (a repository gh can't read says why instead). A branch is only a hint: Seshboard knows the
 * default branch, not all of them.
 */
export function checkAgainstTarget(
  fields: Pick<TriggerFields, 'source' | 'start'> & { draft?: Pick<TriggerFields['draft'], 'workspace' | 'baseRef'> },
  info: TriggerRepoInfo | null,
  targetName: string,
  pipelines: { target: ReadonlyArray<{ id: string; name: string }>; nameOf(id: string): string | null },
): FitCheck[] {
  const checks: FitCheck[] = [];
  const { source, start } = fields;
  if (info && !repoProblem(info)) {
    // An engine from before these fields read every list in full, as far as it said: no field means read and complete.
    const labelsRead = info.labelsRead ?? true;
    const labelsComplete = info.labelsComplete ?? true;
    const workflowsRead = info.workflowsRead ?? true;
    const workflowsComplete = info.workflowsComplete ?? true;
    const label = source.kind === 'ci' ? null : source.label;
    if (label && !labelsRead) {
      checks.push({ id: 'label', kind: 'label', message: `Couldn't check the labels in ${targetName}. Check that ${label} exists there.`, value: label, choices: [], initial: label, autoPicked: false, unread: true });
    } else if (label && !info.labels.some((l) => lower(l) === lower(label))) {
      checks.push({
        id: 'label',
        kind: 'label',
        // A list cut at its limit may not hold it: that is no proof it doesn't exist.
        message: labelsComplete ? `The label ${label} doesn't exist in ${targetName}.` : `Couldn't check the label ${label} in ${targetName}: it has more labels than Seshboard reads.`,
        value: label,
        choices: info.labels.map((l) => ({ value: l, label: l })),
        initial: label,
        autoPicked: false,
      });
    }
    if (source.kind === 'ci') {
      if (!workflowsRead && source.workflows.length > 0) {
        checks.push({ id: 'workflows', kind: 'workflow', message: `Couldn't check the workflows in ${targetName}. Check that ${source.workflows.join(', ')} ${source.workflows.length === 1 ? 'exists' : 'exist'} there.`, value: source.workflows.join(', '), choices: [], initial: source.workflows.join(', '), autoPicked: false, unread: true });
      }
      for (const workflow of workflowsRead ? source.workflows : []) {
        if (info.workflows.some((w) => lower(w) === lower(workflow))) continue;
        checks.push({
          id: `workflow:${workflow}`,
          kind: 'workflow',
          message: workflowsComplete ? `No workflow called ${workflow} in ${targetName}.` : `Couldn't check the workflow ${workflow} in ${targetName}: it has more workflows than Seshboard reads.`,
          value: workflow,
          choices: info.workflows.map((w) => ({ value: w, label: w })),
          initial: workflow,
          autoPicked: false,
        });
      }
      if (source.branch && info.defaultBranch && source.branch !== info.defaultBranch) {
        checks.push({
          id: 'branch',
          kind: 'branch',
          message: `${targetName}'s default branch is ${info.defaultBranch}. Check that ${source.branch} exists there.`,
          value: source.branch,
          choices: [{ value: info.defaultBranch, label: `${info.defaultBranch} (default branch)` }],
          initial: source.branch,
          autoPicked: false,
        });
      }
    }
    // A session in a new worktree that starts from a named branch: the same hint, with the default branch to fall back to.
    const base = fields.draft && start.kind === 'session' && fields.draft.workspace === 'worktree' ? fields.draft.baseRef : null;
    const branch = base ? baseBranch(base) : null;
    if (base && branch && info.defaultBranch && branch !== info.defaultBranch) {
      checks.push({
        id: 'base',
        kind: 'base',
        message: `New worktrees start from ${branch}. ${targetName}'s default branch is ${info.defaultBranch}: check that ${branch} exists there.`,
        value: base,
        choices: [{ value: 'fresh', label: `${info.defaultBranch} (default branch)` }],
        initial: base,
        autoPicked: false,
      });
    }
  }
  if (start.kind === 'pipeline' && !pipelines.target.some((p) => p.id === start.pipelineId)) {
    const name = pipelines.nameOf(start.pipelineId);
    const sameName = name ? pipelines.target.find((p) => lower(p.name) === lower(name)) : undefined;
    checks.push({
      id: 'pipeline',
      kind: 'pipeline',
      message: `${targetName} can't run ${name ? `the pipeline ${name}` : 'this pipeline'}.`,
      value: start.pipelineId,
      choices: [...pipelines.target.map((p) => ({ value: p.id, label: p.name })), { value: '', label: 'Start a session instead' }],
      initial: sameName?.id ?? '',
      autoPicked: true,
    });
  }
  return checks;
}

/** What each check is set to until you pick: `{ label: 'seshboard', pipeline: '' }`. */
export const initialPicks = (checks: readonly FitCheck[]): Record<string, string> => Object.fromEntries(checks.map((c) => [c.id, c.initial]));

/** Whether a check needs a look: nothing is picked from what exists there, or what is picked is what Seshboard chose for you. */
export const needsLook = (check: FitCheck, picks: Record<string, string>): boolean => isUnresolved(check, picks) || (check.autoPicked && (picks[check.id] ?? check.initial) === check.initial);

/** Whether a check is still as the trigger has it (nothing picked from what exists there). */
export const isUnresolved = (check: FitCheck, picks: Record<string, string>): boolean => (picks[check.id] ?? check.initial) === check.value;

/**
 * The fields with each pick made: a label, workflows, a branch, a pipeline or a session in its place. With `only`, just
 * the checks it names (the picks you made), so what you didn't pick is left as it is.
 */
export function applyPicks(fields: TriggerFields, checks: readonly FitCheck[], picks: Record<string, string>, only?: ReadonlySet<string>): TriggerFields {
  let { source, start, draft } = fields;
  for (const check of checks) {
    // Nothing to pick from where the list couldn't be read: the trigger stays as it is.
    if ((only && !only.has(check.id)) || check.unread) continue;
    const pick = picks[check.id] ?? check.initial;
    if (check.kind === 'label' && source.kind !== 'ci') source = { ...source, label: pick };
    else if (check.kind === 'branch' && source.kind === 'ci') source = { ...source, branch: pick };
    else if (check.kind === 'workflow' && source.kind === 'ci') {
      const name = check.id.slice('workflow:'.length);
      // Fit with AI may have renamed the list: a pick you made still goes in.
      const workflows = source.workflows.includes(name) ? source.workflows.map((w) => (w === name ? pick : w)) : only ? [...source.workflows, pick] : source.workflows;
      source = { ...source, workflows: [...new Set(workflows)] };
    } else if (check.kind === 'pipeline') {
      start = pick === '' ? { kind: 'session' } : start.kind === 'pipeline' ? { ...start, pipelineId: pick } : start;
    } else if (check.kind === 'base') draft = { ...draft, baseRef: pick as WorktreeBase };
  }
  return { ...fields, source, start, draft };
}

/**
 * What the copy gets from the original, the picks and Fit with AI. `base` is the original with every pick made (the
 * defaults and yours): what Fit with AI was sent, and what its rewrite is compared against, so a change it makes to a
 * pick made before it ran shows as a diff row (unticked, like every AI change; ticking it takes Fit's value). `incoming`
 * is its rewrite over the base, with the picks made after it ran (`afterFit`) applied again on top: only those win over
 * its answer, and the diff row shows them.
 */
export function fittedFields(original: TriggerFields, checks: readonly FitCheck[], picks: Record<string, string>, afterFit: Record<string, string>, proposal: TriggerFitProposal | null): { base: TriggerFields; incoming: TriggerFields; aiKeys: FieldKey[] } {
  const base = applyPicks(fieldsOf(original), checks, picks);
  const incoming = applyPicks(overlayProposal(base, proposal), checks, { ...picks, ...afterFit }, new Set(Object.keys(afterFit)));
  // What still differs from the picks came from Fit with AI.
  const aiKeys = FIT_KEYS.filter((key) => stable(FIELDS[key].get(base)) !== stable(FIELDS[key].get(incoming)));
  return { base, incoming, aiKeys };
}

// --- The diff between two triggers ------------------------------------------------------------------------------------

/** The fields the diff tells apart, in the order it lists them. */
export const FIELD_KEYS = ['name', 'prompt', 'source', 'start', 'account', 'model', 'effort', 'mode', 'workspace', 'baseRef', 'assignOnPickUp', 'doneWhenFinished', 'stateLabels', 'paused', 'priority', 'afterPause', 'activeHours', 'maxAtOnce', 'waiting', 'maxWaiting', 'intervalMinutes'] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];

/**
 * What Sync from… leaves alone unless you tick it: the copy's own name, switch, priority, choice after a pause, hours, limits
 * and state labels.
 */
export const UNTICKED_BY_DEFAULT: readonly FieldKey[] = ['name', 'paused', 'priority', 'afterPause', 'activeHours', 'maxAtOnce', 'waiting', 'maxWaiting', 'intervalMinutes', 'stateLabels'];

/** Whether Sync from… ticks a field that differs, before you change it. */
export const defaultTicked = (key: FieldKey): boolean => !UNTICKED_BY_DEFAULT.includes(key);

/**
 * Whether a change is ticked, in Duplicate to… and Sync from… alike: what you ticked, else unticked for anything Fit with
 * AI wrote (nobody has read it yet), else Sync's default.
 */
export const isTicked = (key: FieldKey, fromAi: boolean, ticks: Partial<Record<FieldKey, boolean>>): boolean => ticks[key] ?? (!fromAi && defaultTicked(key));

/** Words for a value: names for ids (profiles, pipelines) come from the stores. */
export interface DescribeContext {
  profileName(id: string | null): string;
  pipelineName(id: string): string | null;
  modelName(model: string): string;
  login: string | null;
}

interface FieldDef {
  label: string;
  /** Shown as a block (a prompt), not on one line. */
  long?: boolean;
  /** The value, as plain data to compare. */
  get(f: TriggerFields): unknown;
  /** The same field set from another trigger's. */
  set(into: TriggerFields, from: TriggerFields): TriggerFields;
  describe(f: TriggerFields, ctx: DescribeContext): string;
}

const draftField = <K extends keyof Trigger['draft']>(key: K) => ({
  get: (f: TriggerFields) => f.draft[key],
  set: (into: TriggerFields, from: TriggerFields): TriggerFields => ({ ...into, draft: { ...into.draft, [key]: from.draft[key] } }),
});
const topField = <K extends keyof TriggerFields>(key: K) => ({
  get: (f: TriggerFields) => f[key],
  set: (into: TriggerFields, from: TriggerFields): TriggerFields => ({ ...into, [key]: from[key] }),
});

/** What a source watches, in a line, with every part the diff compares: "Issues labelled seshboard, assigned to @mara-k, only from collaborators". */
export function describeSource(source: TriggerSource, login: string | null = null): string {
  const who = (name: string | null) => (name === '@me' ? (login ? `@${login}` : 'you') : name ? `@${name}` : null);
  if (source.kind === 'ci') return `${source.workflows.length ? source.workflows.join(', ') : 'Any workflow'} on ${source.branch ?? 'the default branch'}`;
  const parts =
    source.kind === 'issues'
      ? [source.label ? `labelled ${source.label}` : null, source.assignee ? `assigned to ${who(source.assignee)}` : null]
      : [source.label ? `labelled ${source.label}` : null, source.reviewer ? (source.reviewer === '@me' ? 'asking for your review' : `asking ${who(source.reviewer)} for a review`) : null];
  return `${source.kind === 'issues' ? 'Issues' : 'Pull requests'} ${[...parts, source.collaboratorsOnly ? 'only from collaborators' : 'from anyone'].filter(Boolean).join(', ')}`;
}

/** What a trigger starts, in a line: "A session", "Runs Fix CI without stopping". */
export function describeStart(start: TriggerStart, pipelineName: (id: string) => string | null): string {
  if (start.kind === 'session') return 'A session';
  return `Runs ${pipelineName(start.pipelineId) ?? 'a deleted pipeline'}${start.unattended ? ' without stopping' : ''}${start.autoPush ? ', opens the pull request' : ''}`;
}

const stateLabelsLine = (labels: StateLabels, kind: TriggerSource['kind']): string => (labels.on ? `On: ${stateLabelKeys(kind).map((key) => labels[key]).join(', ')}` : 'Off');

const FIELDS: Record<FieldKey, FieldDef> = {
  name: { label: 'Name', ...topField('name'), describe: (f) => f.name },
  prompt: { label: 'Prompt', long: true, ...topField('prompt'), describe: (f) => f.prompt },
  source: { label: 'Watches', ...topField('source'), describe: (f, c) => describeSource(f.source, c.login) },
  start: { label: 'Starts', ...topField('start'), describe: (f, c) => describeStart(f.start, c.pipelineName) },
  account: { label: 'Account', ...draftField('profileId'), describe: (f, c) => c.profileName(f.draft.profileId) },
  model: { label: 'Model', ...draftField('model'), describe: (f, c) => (f.draft.model ? c.modelName(f.draft.model) : 'Default model') },
  effort: { label: 'Effort', ...draftField('effort'), describe: (f) => f.draft.effort ?? 'Default effort' },
  mode: { label: 'Mode', ...draftField('permissionMode'), describe: (f) => MODE_LABEL[f.draft.permissionMode] },
  workspace: { label: 'Workspace', ...draftField('workspace'), describe: (f) => (f.draft.workspace === 'worktree' ? 'New worktree' : 'Project folder') },
  baseRef: { label: 'Worktree base', ...draftField('baseRef'), describe: (f) => baseWords(f.draft.baseRef) },
  assignOnPickUp: { label: 'Assign to me', ...topField('assignOnPickUp'), describe: (f) => (f.assignOnPickUp ? 'On' : 'Off') },
  doneWhenFinished: { label: 'Done when finished', ...topField('doneWhenFinished'), describe: (f) => (f.doneWhenFinished ? 'On' : 'Off') },
  // Only what shows counts: names that are not used (labels off, or those of the other source) are no difference.
  stateLabels: {
    label: 'State labels',
    get: (f) => (f.stateLabels.on ? Object.fromEntries(stateLabelKeys(f.source.kind).map((key) => [key, f.stateLabels[key]])) : { on: false }),
    set: (into, from) => ({ ...into, stateLabels: from.stateLabels }),
    describe: (f) => stateLabelsLine(f.stateLabels, f.source.kind) },
  paused: { label: 'Switch', ...topField('paused'), describe: (f) => (f.paused ? 'Paused' : 'On') },
  priority: { label: 'Priority', ...topField('priority'), describe: (f) => f.priority[0]!.toUpperCase() + f.priority.slice(1) },
  afterPause: { label: 'After a pause', ...topField('afterPause'), describe: (f) => AFTER_PAUSE_CHOICES.find((c) => c.value === f.afterPause)?.label ?? f.afterPause },
  activeHours: { label: 'Active hours', ...topField('activeHours'), describe: (f) => (f.activeHours ? describeHours(f.activeHours) : 'Any time') },
  maxAtOnce: { label: 'At once', ...topField('maxAtOnce'), describe: (f) => String(f.maxAtOnce) },
  waiting: { label: 'Waiting list', ...topField('waiting'), describe: (f) => WAITING_CHOICES.find((c) => c.value === waitingChoice(f.waiting, f.maxWaiting))?.label ?? f.waiting },
  maxWaiting: { label: 'Most waiting', ...topField('maxWaiting'), describe: (f) => String(f.maxWaiting) },
  intervalMinutes: { label: 'Check every', ...topField('intervalMinutes'), describe: (f) => (f.intervalMinutes === 1 ? '1 minute' : `${f.intervalMinutes} minutes`) },
};

/** Plain data with sorted keys, to compare two values whatever order their keys came in. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

/** One field that differs: what it is now, and what the other one has. */
export interface FieldChange {
  key: FieldKey;
  label: string;
  long: boolean;
  current: string;
  incoming: string;
}

/** The fields where `incoming` differs from `current`, in the diff's order, with both values in words. */
export function diffFields(current: TriggerFields, incoming: TriggerFields, ctx: DescribeContext): FieldChange[] {
  return FIELD_KEYS.filter((key) => stable(FIELDS[key].get(current)) !== stable(FIELDS[key].get(incoming))).map((key) => ({
    key,
    label: FIELDS[key].label,
    long: !!FIELDS[key].long,
    current: FIELDS[key].describe(current, ctx),
    incoming: FIELDS[key].describe(incoming, ctx),
  }));
}

/** `into` with the given fields taken from `from`. */
export function takeFields(into: TriggerFields, from: TriggerFields, keys: Iterable<FieldKey>): TriggerFields {
  let result = into;
  for (const key of keys) result = FIELDS[key].set(result, from);
  return result;
}

// --- Fit with AI ------------------------------------------------------------------------------------------------------

/** The fields Fit with AI rewrites, as the diff's keys. */
export const FIT_KEYS: readonly FieldKey[] = ['name', 'prompt', 'source', 'start'];

/** `fields` with what the proposal rewrites (it leaves out what it kept). */
export function overlayProposal(fields: TriggerFields, proposal: TriggerFitProposal | null): TriggerFields {
  if (!proposal) return fields;
  return {
    ...fields,
    ...(proposal.name !== undefined ? { name: proposal.name } : {}),
    ...(proposal.prompt !== undefined ? { prompt: proposal.prompt } : {}),
    ...(proposal.source !== undefined ? { source: proposal.source } : {}),
    ...(proposal.start !== undefined ? { start: proposal.start } : {}),
  };
}

/** Which fields the proposal changes against `base`, as keys. */
export const proposalKeys = (base: TriggerFields, proposal: TriggerFitProposal | null): FieldKey[] => FIT_KEYS.filter((key) => stable(FIELDS[key].get(base)) !== stable(FIELDS[key].get(overlayProposal(base, proposal))));

/** "1.2k" for a count of tokens. */
export const tokensLine = (input: number, output: number): string => {
  const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));
  return `${short(input)} tokens in, ${short(output)} out`;
};

// --- Duplicate to… ----------------------------------------------------------------------------------------------------

/**
 * What a duplicate saves in one target: the original's fields with the picks made, then the AI's changes that are ticked
 * (`accepted`). It is always saved paused: you check what it does, then resume it. `pausedBecause` is the target's
 * repository problem, when it has one.
 */
export function buildDuplicate(
  original: Trigger,
  targetRoot: string,
  now: number,
  options: { checks: readonly FitCheck[]; picks: Record<string, string>; afterFit?: Record<string, string>; proposal: TriggerFitProposal | null; accepted: ReadonlySet<FieldKey>; info: TriggerRepoInfo | null },
): { save: TriggerSave; fields: TriggerFields; pausedBecause: string | null } {
  const { base, incoming } = fittedFields(original, options.checks, options.picks, options.afterFit ?? {}, options.proposal);
  const fields = { ...takeFields(base, incoming, FIT_KEYS.filter((key) => options.accepted.has(key))), paused: true };
  return { save: toSave(fields, targetRoot, copiedFromOf(original, now)), fields, pausedBecause: repoProblem(options.info) };
}

/**
 * The ticked projects that are still in the list: one removed, or whose folder is gone, is dropped. The same array when
 * nothing left, so a React state update can skip it.
 */
export function stillListed(selected: string[], listed: readonly string[]): string[] {
  const roots = new Set(listed);
  return selected.every((root) => roots.has(root)) ? selected : selected.filter((root) => roots.has(root));
}

/** What a duplicate's toast says: where the copies went (they start paused), and what failed and why. */
export function duplicatedLine(originalName: string, done: ReadonlyArray<{ name: string; pausedBecause: string | null }>, failed: ReadonlyArray<{ name: string; reason: string }>): string {
  const parts: string[] = [];
  if (done.length > 0) {
    parts.push(`Duplicated ${originalName} to ${done.map((d) => d.name).join(', ')}. ${done.length === 1 ? 'It starts' : 'They start'} paused: check ${done.length === 1 ? 'it' : 'them'}, then resume.`);
    for (const d of done) if (d.pausedBecause) parts.push(`${d.name}: ${d.pausedBecause.replace(/\.$/, '')}.`);
  }
  if (failed.length > 0) parts.push(`${failed.map((f) => f.name).join(', ')} failed: ${failed.map((f) => f.reason).join('; ')}.`);
  return parts.join(' ');
}

/** What a card says about a copy that waits for you: never resumed, not paused by a problem. Null for any other trigger. */
export const copyPausedLine = (t: Pick<Trigger, 'copiedFrom' | 'paused' | 'pausedReason' | 'lastCheckedAt'>): string | null => (t.copiedFrom && t.paused && !t.pausedReason && t.lastCheckedAt === null ? 'Paused. Check it, then resume.' : null);

/**
 * The lines the dialog shows for what a copy will do, so nothing that runs is hidden: its switch, what it starts, where
 * a session works (and the branch a new worktree starts from), and the mode.
 */
export function willDo(fields: Pick<TriggerFields, 'paused' | 'start' | 'draft'>, pipelineName: (id: string) => string | null): Array<{ key: 'switch' | 'starts' | 'workspace' | 'mode'; label: string; value: string }> {
  // A pipeline's steps say where they work.
  const session = fields.start.kind === 'session';
  return [
    { key: 'switch', label: 'Switch', value: fields.paused ? 'Paused. Check it, then resume.' : 'On' },
    { key: 'starts', label: 'Starts', value: describeStart(fields.start, pipelineName) },
    ...(session ? [{ key: 'workspace' as const, label: 'Works in', value: fields.draft.workspace === 'worktree' ? `A new worktree from ${baseWords(fields.draft.baseRef)}` : 'The project folder' }] : []),
    { key: 'mode', label: 'Mode', value: MODE_LABEL[fields.draft.permissionMode] },
  ];
}

/** The editor's warning for a target with several collaborators when the copy watches a label alone; null otherwise. */
export function targetWarning(source: TriggerSource, info: TriggerRepoInfo | null): string | null {
  if (!info || source.kind === 'ci') return null;
  const who = source.kind === 'issues' ? source.assignee : source.reviewer;
  return sharedRepoWarning({ kind: source.kind, which: source.label && who ? 'both' : who ? 'assignee' : 'label', label: source.label ?? '' }, info.repo, info.collaborators);
}

/**
 * A target that is a clone of the original's own GitHub repository: both triggers would watch the same repository.
 * Null when the repositories differ, or either is unknown.
 */
export function sameRepoWarning(source: Pick<TriggerSource, 'kind'>, originRepo: string | null, targetRepo: string | null, targetName: string): string | null {
  if (!originRepo || !targetRepo || originRepo.toLowerCase() !== targetRepo.toLowerCase()) return null;
  const what = source.kind === 'ci' ? 'failed runs' : source.kind === 'reviews' ? 'review requests' : 'issues';
  return `${targetName} is a clone of ${originRepo} too. Both would pick up the same ${what}.`;
}

// --- Sync from… -------------------------------------------------------------------------------------------------------

/**
 * What Sync from… offers for a copy: the original's fields (with the picks made, and the AI's rewrites when it ran)
 * against the copy's own, and which of the differing ones are ticked. `ticks` holds what you changed from the default.
 */
export function syncPlan(
  copy: Trigger,
  original: Trigger,
  options: { checks: readonly FitCheck[]; picks: Record<string, string>; afterFit?: Record<string, string>; proposal: TriggerFitProposal | null; ticks: Partial<Record<FieldKey, boolean>> },
  ctx: DescribeContext,
): { incoming: TriggerFields; changes: Array<FieldChange & { ticked: boolean; fromAi: boolean }> } {
  const fitted = fittedFields(original, options.checks, options.picks, options.afterFit ?? {}, options.proposal);
  const aiKeys = new Set(fitted.aiKeys);
  // Sync never changes the copy's switch: resuming goes through Resume, which asks what to do with what came in.
  const changes = diffFields(copy, fitted.incoming, ctx)
    .filter((c) => c.key !== 'paused')
    .map((c) => ({ ...c, ticked: isTicked(c.key, aiKeys.has(c.key), options.ticks), fromAi: aiKeys.has(c.key) }));
  return { incoming: fitted.incoming, changes };
}

/**
 * What Sync from… saves: the copy with the ticked fields taken from the original, and where it stands with the original
 * now. `pause`: the copy waits for you again (it took a prompt Fit with AI wrote, or its project has a problem).
 */
export function buildSync(copy: Trigger, original: Trigger, incoming: TriggerFields, ticked: Iterable<FieldKey>, now: number, options: { pause?: boolean } = {}): TriggerSave {
  const fields = takeFields(fieldsOf(copy), incoming, ticked);
  return toSave(options.pause ? { ...fields, paused: true } : fields, copy.projectRoot, copiedFromOf(original, now), copy.id);
}

/** The fields a sync takes that Fit with AI wrote: any of them needs a look before the copy runs, so the copy is paused. */
export const takenFromAi = (changes: ReadonlyArray<{ key: FieldKey; ticked: boolean; fromAi: boolean }>): FieldKey[] => changes.filter((c) => c.ticked && c.fromAi).map((c) => c.key);

const AI_FIELD_WORDS: Partial<Record<FieldKey, string>> = { name: 'the name', prompt: 'the prompt', source: 'what it watches', start: 'what it starts' };

/** "Fit with AI wrote the prompt and what it watches. The copy is paused. Check it, then resume." Null when it took none. */
export function aiTakenLine(keys: readonly FieldKey[]): string | null {
  if (keys.length === 0) return null;
  const words = keys.map((key) => AI_FIELD_WORDS[key] ?? FIELDS[key].label.toLowerCase());
  const list = words.length === 1 ? words[0]! : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
  return `Fit with AI wrote ${list}. The copy is paused. Check it, then resume.`;
}

// --- Copies -----------------------------------------------------------------------------------------------------------

/**
 * When a copy counts as made or synced: now, but never before the original's last change (the engine stamps that with its
 * own clock), so a copy made from the original as it is now is not behind it.
 */
export const copyStamp = (now: number, original: Pick<Trigger, 'updatedAt'>): number => Math.max(now, original.updatedAt);

/**
 * A copy whose original changed in what a copy follows since it was made or last synced: the original's fingerprint
 * (`copiedFieldsHash`) differs from the one the copy kept. A pause, a rename or a new priority is no change. A copy from
 * before the fingerprint was kept is behind when its original was saved after `at`.
 */
export const isBehind = (copy: Pick<Trigger, 'copiedFrom'>, original: Pick<Trigger, 'updatedAt'> & CopiedFields): boolean => {
  if (!copy.copiedFrom) return false;
  return copy.copiedFrom.fieldsHash ? copiedFieldsHash(original) !== copy.copiedFrom.fieldsHash : original.updatedAt > copy.copiedFrom.at;
};

/** The copies of a trigger, and which of them are behind. */
export function copiesOf(original: Pick<Trigger, 'id' | 'updatedAt'> & CopiedFields, all: readonly Trigger[]): { copies: Trigger[]; behind: Trigger[] } {
  const copies = all.filter((t) => t.copiedFrom?.triggerId === original.id);
  return { copies, behind: copies.filter((c) => isBehind(c, original)) };
}

/** Where a copy came from: its original, or that it is gone. `none` for a trigger that is no copy. */
export type Origin = { state: 'none' } | { state: 'gone' } | { state: 'live'; original: Trigger; behind: boolean };

export function originOf(trigger: Pick<Trigger, 'copiedFrom'>, all: readonly Trigger[]): Origin {
  if (!trigger.copiedFrom) return { state: 'none' };
  const original = all.find((t) => t.id === trigger.copiedFrom!.triggerId);
  return original ? { state: 'live', original, behind: isBehind(trigger, original) } : { state: 'gone' };
}

/** What a row and a card say about copies: "3 copies", "2 are behind", "Copy of Fix CI", "Its original is deleted". */
export interface CopyPart {
  text: string;
  tone?: 'warn';
  /** For a `data-` hook. */
  hook: 'copies' | 'behind' | 'copy-of' | 'original-gone' | 'original-changed';
}

export function copyParts(trigger: Trigger, all: readonly Trigger[], projectName: (root: string) => string): CopyPart[] {
  const parts: CopyPart[] = [];
  const { copies, behind } = copiesOf(trigger, all);
  if (copies.length > 0) {
    parts.push({ text: copies.length === 1 ? '1 copy' : `${copies.length} copies`, hook: 'copies' });
    if (behind.length > 0) parts.push({ text: behind.length === 1 ? '1 is behind' : `${behind.length} are behind`, tone: 'warn', hook: 'behind' });
  }
  const origin = originOf(trigger, all);
  if (origin.state === 'live') {
    parts.push({ text: `Copy of ${origin.original.name} in ${projectName(origin.original.projectRoot)}`, hook: 'copy-of' });
    if (origin.behind) parts.push({ text: 'Original changed', tone: 'warn', hook: 'original-changed' });
  } else if (origin.state === 'gone') parts.push({ text: 'Its original was deleted', hook: 'original-gone' });
  return parts;
}

// --- The profile and model Fit with AI runs on -------------------------------------------------------------------------

/** What the dialogs changed for this one run: left out means Triggers settings' choice stands. */
export interface FitOverride {
  profileId?: string;
  /** `null`: the profile's own default model. */
  model?: string | null;
}

/**
 * The profile and model the pickers show, and what `triggers.fit` gets. A saved profile that can't answer a question
 * any more falls back to `defaultProfileId` (the built-in profile: what the engine runs when nothing is set), then to the
 * first. With nothing set, the model shown is that profile's own default, as `fitProfiles` reports it. A model belongs to its profile: another profile starts
 * on its default. `explicit` is empty while nothing is set anywhere, so the engine uses its own small default.
 */
export function fitSelection(
  profiles: readonly TriggerFitProfile[],
  saved: { profileId: string | null; model: string | null },
  override: FitOverride,
  defaultProfileId: string,
): { profile: TriggerFitProfile | null; model: string | null; explicit: { profileId?: string; model?: string | null } } {
  const wanted = override.profileId ?? saved.profileId;
  // A profile listed as unavailable (a provider that can't turn its tools off) is never picked.
  const usable = profiles.filter((p) => !p.unavailable);
  const profile = usable.find((p) => p.profileId === wanted) ?? usable.find((p) => p.profileId === defaultProfileId) ?? usable[0] ?? null;
  // The saved model belongs to the saved profile, "Default profile" (null) included; another profile starts on its own default.
  const sameProfile = override.profileId === undefined && (saved.profileId === null || profile?.profileId === saved.profileId);
  const model = override.model !== undefined ? override.model : sameProfile ? saved.model : null;
  const nothingSet = override.profileId === undefined && override.model === undefined && saved.profileId === null && saved.model === null;
  return { profile, model: model ?? profile?.defaultModel ?? null, explicit: nothingSet || !profile ? {} : { profileId: profile.profileId, model } };
}

/**
 * What the checks are set to when a copy is synced: where the copy already has something that exists in its project (the
 * label or branch it was fitted to, the branch its worktrees start from, a pipeline it runs), that stays picked, so
 * syncing doesn't undo the fitting.
 */
export function syncPicks(checks: readonly FitCheck[], copy: Pick<TriggerFields, 'source' | 'start'> & { draft?: Pick<TriggerFields['draft'], 'baseRef'> }, original: Pick<TriggerFields, 'source'>): Record<string, string> {
  const picks = initialPicks(checks);
  for (const check of checks) {
    const has = (value: string | null | undefined): value is string => !!value && check.choices.some((c) => c.value === value);
    if (check.kind === 'label' && copy.source.kind !== 'ci' && has(copy.source.label)) picks[check.id] = copy.source.label;
    else if (check.kind === 'branch' && copy.source.kind === 'ci' && has(copy.source.branch)) picks[check.id] = copy.source.branch;
    else if (check.kind === 'pipeline' && copy.start.kind === 'pipeline' && has(copy.start.pipelineId)) picks[check.id] = copy.start.pipelineId;
    else if (check.kind === 'base' && has(copy.draft?.baseRef)) picks[check.id] = copy.draft!.baseRef;
    else if (check.kind === 'workflow' && copy.source.kind === 'ci') {
      // The workflow at the same place in the copy's list is the one it was fitted to; else the first of its own that exists there.
      const at = original.source.kind === 'ci' ? original.source.workflows.indexOf(check.value) : -1;
      const same = at >= 0 ? copy.source.workflows[at] : undefined;
      // Two missing workflows may share one pick: the list has no doubles.
      const pick = has(same) ? same : copy.source.workflows.find((w) => has(w));
      if (pick) picks[check.id] = pick;
    }
  }
  return picks;
}

// --- Reading a prompt change ------------------------------------------------------------------------------------------

/** A prompt split after each sentence, so a change in one sentence of a paragraph shows as a change of one line. */
const bySentence = (text: string): string => `${text.replace(/([.!?])[ \t]+/g, '$1\n').replace(/\s+$/, '')}\n`;

/**
 * A prompt change as rows (`parseUnifiedDiff`'s): sentence by sentence (and line by line), removed text and added text,
 * with two sentences of context around each. Hunk headers are left out; where sentences are left out between two
 * changes, a "…" row says so.
 */
export function promptDiffRows(before: string, after: string): Array<Exclude<UnifiedRow, { kind: 'hunk' }>> {
  const patch = createPatch('prompt', bySentence(before), bySentence(after), '', '', { context: 2 });
  let hunks = 0;
  return parseUnifiedDiff(patch).flatMap((row): Array<Exclude<UnifiedRow, { kind: 'hunk' }>> => (row.kind !== 'hunk' ? [row] : hunks++ > 0 ? [{ kind: 'note', text: '…' }] : []));
}
