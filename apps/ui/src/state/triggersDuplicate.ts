import { stateLabelKeys, type StateLabels, type Trigger, type TriggerFitProfile, type TriggerFitProposal, type TriggerRepoInfo, type TriggerSave, type TriggerSource, type TriggerStart } from '@seshboard/protocol/client';
import { waitingChoice, WAITING_CHOICES } from './triggers.ts';

// Duplicate to…, Sync from… and Fit with AI, without React or the stores: what a trigger becomes in another project,
// what doesn't exist there, the diff between two triggers, what Sync ticks by default, and the copies of a trigger.

/** What of a trigger travels between projects: everything but where it is, its checks and its history. */
export type TriggerFields = Pick<Trigger, 'name' | 'prompt' | 'source' | 'start' | 'draft' | 'paused' | 'priority' | 'maxAtOnce' | 'waiting' | 'maxWaiting' | 'intervalMinutes' | 'stateLabels' | 'assignOnPickUp' | 'doneWhenFinished'>;

export const fieldsOf = (t: TriggerFields): TriggerFields => ({
  name: t.name,
  prompt: t.prompt,
  source: t.source,
  start: t.start,
  draft: t.draft,
  paused: t.paused,
  priority: t.priority,
  maxAtOnce: t.maxAtOnce,
  waiting: t.waiting,
  maxWaiting: t.maxWaiting,
  intervalMinutes: t.intervalMinutes,
  stateLabels: t.stateLabels,
  assignOnPickUp: t.assignOnPickUp,
  doneWhenFinished: t.doneWhenFinished,
});

/** `triggers.save` for a trigger in `projectRoot` (`id`: changes that one), with where it came from. */
export function toSave(fields: TriggerFields, projectRoot: string, copiedFrom: { triggerId: string; at: number }, id?: string): TriggerSave {
  const f = fieldsOf(fields);
  return { ...(id ? { id } : {}), projectRoot, ...f, copiedFrom };
}

/**
 * What a trigger becomes in another project before any fitting: the same fields, a new folder, and where it came from.
 * No id, so saving makes a new trigger.
 */
export function copyToProject(trigger: Trigger, targetRoot: string, now: number): TriggerSave {
  return toSave(trigger, targetRoot, { triggerId: trigger.id, at: copyStamp(now, trigger) });
}

// --- What doesn't exist in the target ---------------------------------------------------------------------------------

/** Something the trigger uses that the target project doesn't have. */
export interface FitCheck {
  /** `label`, `branch`, `pipeline` or `workflow:<name>`. */
  id: string;
  kind: 'label' | 'workflow' | 'branch' | 'pipeline';
  /** "The label `seshboard` doesn't exist in hunkdory". */
  message: string;
  /** What it is now (a label, a workflow, a branch, a pipeline id). */
  value: string;
  /** What the target has instead: the picker's options. A pipeline's value `''` is "a session instead". */
  choices: Array<{ value: string; label: string }>;
  /** What is picked until you pick another: the trigger as it is, or for a pipeline the same-named one, or a session. */
  initial: string;
}

/** Why the target's repository can't be read, in words; null when it can. */
export const repoProblem = (info: TriggerRepoInfo | null): string | null => (info === null ? 'Seshboard could not read the repository.' : (info.problem ?? (info.repo ? null : 'The project has no GitHub remote.')));

const lower = (s: string) => s.trim().toLowerCase();

/**
 * What the trigger uses that the target doesn't have: a label, a workflow, a branch, a pipeline, each with the choices
 * that do exist there. GitHub's answers are only checked when the target's repo info has none missing (a repository gh
 * can't read says why instead). A branch is only a hint: Seshboard knows the default branch, not all of them.
 */
export function checkAgainstTarget(
  fields: Pick<TriggerFields, 'source' | 'start'>,
  info: TriggerRepoInfo | null,
  targetName: string,
  pipelines: { target: ReadonlyArray<{ id: string; name: string }>; nameOf(id: string): string | null },
): FitCheck[] {
  const checks: FitCheck[] = [];
  const { source, start } = fields;
  if (info && !repoProblem(info)) {
    const label = source.kind === 'ci' ? null : source.label;
    if (label && !info.labels.some((l) => lower(l) === lower(label))) {
      checks.push({
        id: 'label',
        kind: 'label',
        message: `The label ${label} doesn't exist in ${targetName}.`,
        value: label,
        choices: info.labels.map((l) => ({ value: l, label: l })),
        initial: label,
      });
    }
    if (source.kind === 'ci') {
      for (const workflow of source.workflows) {
        if (info.workflows.some((w) => lower(w) === lower(workflow))) continue;
        checks.push({
          id: `workflow:${workflow}`,
          kind: 'workflow',
          message: `No workflow called ${workflow} in ${targetName}.`,
          value: workflow,
          choices: info.workflows.map((w) => ({ value: w, label: w })),
          initial: workflow,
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
        });
      }
    }
  }
  if (start.kind === 'pipeline' && !pipelines.target.some((p) => p.id === start.pipelineId)) {
    const name = pipelines.nameOf(start.pipelineId);
    const sameName = name ? pipelines.target.find((p) => lower(p.name) === lower(name)) : undefined;
    checks.push({
      id: 'pipeline',
      kind: 'pipeline',
      message: sameName ? `${targetName} has its own ${name}. It runs that one.` : `${targetName} has no pipeline ${name ? `called ${name}` : 'like this one'}.`,
      value: start.pipelineId,
      choices: [...pipelines.target.map((p) => ({ value: p.id, label: p.name })), { value: '', label: 'Start a session instead' }],
      initial: sameName?.id ?? '',
    });
  }
  return checks;
}

/** What each check is set to until you pick: `{ label: 'seshboard', pipeline: '' }`. */
export const initialPicks = (checks: readonly FitCheck[]): Record<string, string> => Object.fromEntries(checks.map((c) => [c.id, c.initial]));

/** Whether a check is still as the trigger has it (nothing picked from what exists there). */
export const isUnresolved = (check: FitCheck, picks: Record<string, string>): boolean => (picks[check.id] ?? check.initial) === check.value;

/** The fields with each pick made: a label, workflows, a branch, a pipeline or a session in its place. */
export function applyPicks(fields: TriggerFields, checks: readonly FitCheck[], picks: Record<string, string>): TriggerFields {
  let { source, start } = fields;
  for (const check of checks) {
    const pick = picks[check.id] ?? check.initial;
    if (check.kind === 'label' && source.kind !== 'ci') source = { ...source, label: pick };
    else if (check.kind === 'branch' && source.kind === 'ci') source = { ...source, branch: pick };
    else if (check.kind === 'workflow' && source.kind === 'ci') {
      const name = check.id.slice('workflow:'.length);
      source = { ...source, workflows: [...new Set(source.workflows.map((w) => (w === name ? pick : w)))] };
    } else if (check.kind === 'pipeline') {
      start = pick === '' ? { kind: 'session' } : start.kind === 'pipeline' ? { ...start, pipelineId: pick } : start;
    }
  }
  return { ...fields, source, start };
}

// --- The diff between two triggers ------------------------------------------------------------------------------------

/** The fields the diff tells apart, in the order it lists them. */
export const FIELD_KEYS = ['name', 'prompt', 'source', 'start', 'account', 'model', 'effort', 'mode', 'workspace', 'baseRef', 'assignOnPickUp', 'doneWhenFinished', 'stateLabels', 'paused', 'priority', 'maxAtOnce', 'waiting', 'maxWaiting', 'intervalMinutes'] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];

/** What Sync from… leaves alone unless you tick it: the copy's own name, switch, priority, limits and state labels. */
export const UNTICKED_BY_DEFAULT: readonly FieldKey[] = ['name', 'paused', 'priority', 'maxAtOnce', 'waiting', 'maxWaiting', 'intervalMinutes', 'stateLabels'];

/** Whether Sync from… ticks a field that differs, before you change it. */
export const defaultTicked = (key: FieldKey): boolean => !UNTICKED_BY_DEFAULT.includes(key);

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

/** What a source watches, in a line: "Issues labelled seshboard, assigned to @mara-k". */
export function describeSource(source: TriggerSource, login: string | null = null): string {
  const who = (name: string | null) => (name === '@me' ? (login ? `@${login}` : 'you') : name ? `@${name}` : null);
  if (source.kind === 'ci') return `${source.workflows.length ? source.workflows.join(', ') : 'Any workflow'} on ${source.branch ?? 'the default branch'}`;
  const parts =
    source.kind === 'issues'
      ? [source.label ? `labelled ${source.label}` : null, source.assignee ? `assigned to ${who(source.assignee)}` : null]
      : [source.label ? `labelled ${source.label}` : null, source.reviewer ? (source.reviewer === '@me' ? 'asking for your review' : `asking ${who(source.reviewer)} for a review`) : null];
  return `${source.kind === 'issues' ? 'Issues' : 'Pull requests'} ${parts.filter(Boolean).join(', ')}`;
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
  mode: { label: 'Mode', ...draftField('permissionMode'), describe: (f) => f.draft.permissionMode },
  workspace: { label: 'Workspace', ...draftField('workspace'), describe: (f) => (f.draft.workspace === 'worktree' ? 'New worktree' : 'Project folder') },
  baseRef: { label: 'Worktree base', ...draftField('baseRef'), describe: (f) => (typeof f.draft.baseRef === 'string' ? f.draft.baseRef : JSON.stringify(f.draft.baseRef)) },
  assignOnPickUp: { label: 'Assign to me', ...topField('assignOnPickUp'), describe: (f) => (f.assignOnPickUp ? 'On' : 'Off') },
  doneWhenFinished: { label: 'Done when finished', ...topField('doneWhenFinished'), describe: (f) => (f.doneWhenFinished ? 'On' : 'Off') },
  stateLabels: { label: 'State labels', ...topField('stateLabels'), describe: (f) => stateLabelsLine(f.stateLabels, f.source.kind) },
  paused: { label: 'Switch', ...topField('paused'), describe: (f) => (f.paused ? 'Paused' : 'On') },
  priority: { label: 'Priority', ...topField('priority'), describe: (f) => f.priority[0]!.toUpperCase() + f.priority.slice(1) },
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
 * (`accepted`), starting paused when the target's repository has a problem. The target's problem is in `pausedBecause`.
 */
export function buildDuplicate(
  original: Trigger,
  targetRoot: string,
  now: number,
  options: { checks: readonly FitCheck[]; picks: Record<string, string>; proposal: TriggerFitProposal | null; accepted: ReadonlySet<FieldKey>; info: TriggerRepoInfo | null },
): { save: TriggerSave; fields: TriggerFields; pausedBecause: string | null } {
  const base = applyPicks(fieldsOf(original), options.checks, options.picks);
  const proposed = overlayProposal(base, options.proposal);
  const fields = takeFields(base, proposed, FIT_KEYS.filter((key) => options.accepted.has(key)));
  const problem = repoProblem(options.info);
  const final = { ...fields, paused: fields.paused || problem !== null };
  return { save: toSave(final, targetRoot, { triggerId: original.id, at: copyStamp(now, original) }), fields: final, pausedBecause: problem };
}

// --- Sync from… -------------------------------------------------------------------------------------------------------

/**
 * What Sync from… offers for a copy: the original's fields (with the picks made, and the AI's rewrites when it ran)
 * against the copy's own, and which of the differing ones are ticked. `ticks` holds what you changed from the default.
 */
export function syncPlan(
  copy: Trigger,
  original: Trigger,
  options: { checks: readonly FitCheck[]; picks: Record<string, string>; proposal: TriggerFitProposal | null; ticks: Partial<Record<FieldKey, boolean>> },
  ctx: DescribeContext,
): { incoming: TriggerFields; changes: Array<FieldChange & { ticked: boolean; fromAi: boolean }> } {
  const base = applyPicks(fieldsOf(original), options.checks, options.picks);
  const incoming = overlayProposal(base, options.proposal);
  const aiKeys = new Set(proposalKeys(base, options.proposal));
  const changes = diffFields(copy, incoming, ctx).map((c) => ({ ...c, ticked: options.ticks[c.key] ?? defaultTicked(c.key), fromAi: aiKeys.has(c.key) }));
  return { incoming, changes };
}

/** What Sync from… saves: the copy with the ticked fields taken from the original, and a new date it was synced. */
export function buildSync(copy: Trigger, original: Trigger, incoming: TriggerFields, ticked: Iterable<FieldKey>, now: number): TriggerSave {
  return toSave(takeFields(fieldsOf(copy), incoming, ticked), copy.projectRoot, { triggerId: original.id, at: copyStamp(now, original) }, copy.id);
}

// --- Copies -----------------------------------------------------------------------------------------------------------

/**
 * When a copy counts as made or synced: now, but never before the original's last change (the engine stamps that with its
 * own clock), so a copy made from the original as it is now is not behind it.
 */
export const copyStamp = (now: number, original: Pick<Trigger, 'updatedAt'>): number => Math.max(now, original.updatedAt);

/** A copy whose original changed after the copy was made or last synced. */
export const isBehind = (copy: Pick<Trigger, 'copiedFrom'>, original: Pick<Trigger, 'updatedAt'>): boolean => !!copy.copiedFrom && original.updatedAt > copy.copiedFrom.at;

/** The copies of a trigger, and which of them are behind. */
export function copiesOf(original: Pick<Trigger, 'id' | 'updatedAt'>, all: readonly Trigger[]): { copies: Trigger[]; behind: Trigger[] } {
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
 * any more falls back to the default profile, then to the first. A model belongs to its profile: another profile starts
 * on its default. `explicit` is empty while nothing is set anywhere, so the engine uses its own small default.
 */
export function fitSelection(
  profiles: readonly TriggerFitProfile[],
  saved: { profileId: string | null; model: string | null },
  override: FitOverride,
  defaultProfileId: string,
): { profile: TriggerFitProfile | null; model: string | null; explicit: { profileId?: string; model?: string | null } } {
  const wanted = override.profileId ?? saved.profileId;
  const profile = profiles.find((p) => p.profileId === wanted) ?? profiles.find((p) => p.profileId === defaultProfileId) ?? profiles[0] ?? null;
  const sameProfile = override.profileId === undefined && profile?.profileId === saved.profileId;
  const model = override.model !== undefined ? override.model : sameProfile ? saved.model : null;
  const nothingSet = override.profileId === undefined && override.model === undefined && saved.profileId === null && saved.model === null;
  return { profile, model: model ?? profile?.defaultModel ?? null, explicit: nothingSet || !profile ? {} : { profileId: profile.profileId, model } };
}

/**
 * What the checks are set to when a copy is synced: where the copy already has something that exists in its project (the
 * label or branch it was fitted to, a pipeline it runs), that stays picked, so syncing doesn't undo the fitting.
 */
export function syncPicks(checks: readonly FitCheck[], copy: Pick<TriggerFields, 'source' | 'start'>): Record<string, string> {
  const picks = initialPicks(checks);
  for (const check of checks) {
    const has = (value: string | null | undefined): value is string => !!value && check.choices.some((c) => c.value === value);
    if (check.kind === 'label' && copy.source.kind !== 'ci' && has(copy.source.label)) picks[check.id] = copy.source.label;
    else if (check.kind === 'branch' && copy.source.kind === 'ci' && has(copy.source.branch)) picks[check.id] = copy.source.branch;
    else if (check.kind === 'pipeline' && copy.start.kind === 'pipeline' && has(copy.start.pipelineId)) picks[check.id] = copy.start.pipelineId;
  }
  return picks;
}
