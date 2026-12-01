import type { Trigger, TriggerSave, TriggerVersion, TriggerVersionBy } from '@seshboard/protocol/client';
import { diffFields, fieldsOf, type DescribeContext, type FieldChange, type FieldKey, type TriggerFields } from './triggersDuplicate.ts';

// Undo and history for triggers, without React or the stores: what an Undo saves, what a version of a trigger says about
// itself (when, who, what changed) and what Restore this version would change.

// --- What a saved version holds, as fields ----------------------------------------------------------------------------

/** What a version leaves out is what the engine fills in on every save (the defaults of the trigger's schema). */
const DEFAULT_LABELS = { on: false, working: 'seshboard: working', needsInput: 'seshboard: needs input', prOpen: 'seshboard: pr open', reviewed: 'seshboard: reviewed', failed: 'seshboard: failed' } as const;
const DEFAULT_DRAFT: Trigger['draft'] = { profileId: null, model: null, effort: null, permissionMode: 'default', workspace: 'worktree', baseRef: 'fresh' };

/** A saved source with the defaults of its schema filled in. */
function sourceOfSave(source: TriggerSave['source']): Trigger['source'] {
  if (source.kind === 'ci') return { kind: 'ci', branch: source.branch ?? null, workflows: source.workflows ?? [] };
  if (source.kind === 'issues') return { kind: 'issues', label: source.label ?? null, assignee: source.assignee ?? null, collaboratorsOnly: source.collaboratorsOnly ?? true };
  return { kind: 'reviews', label: source.label ?? null, reviewer: source.reviewer === undefined ? '@me' : source.reviewer, collaboratorsOnly: source.collaboratorsOnly ?? true };
}

/** A saved trigger (`TriggerSave`, with its defaults left out) as the fields the diff compares. */
export function fieldsOfSave(save: TriggerSave): TriggerFields {
  const start = save.start ?? { kind: 'session' as const };
  return {
    name: save.name,
    prompt: save.prompt,
    source: sourceOfSave(save.source),
    start: start.kind === 'session' ? start : { kind: 'pipeline', pipelineId: start.pipelineId, unattended: start.unattended ?? false, autoPush: start.autoPush ?? false },
    draft: { ...DEFAULT_DRAFT, ...save.draft },
    paused: save.paused ?? false,
    priority: save.priority ?? 'normal',
    maxAtOnce: save.maxAtOnce ?? 3,
    waiting: save.waiting ?? 'list',
    maxWaiting: save.maxWaiting ?? 10,
    intervalMinutes: save.intervalMinutes ?? 5,
    stateLabels: { ...DEFAULT_LABELS, ...save.stateLabels },
    assignOnPickUp: save.assignOnPickUp ?? false,
    doneWhenFinished: save.doneWhenFinished ?? false,
  };
}

/** The words of a diff when only the field names matter: which fields differ, never their values. */
const LABELS_ONLY: DescribeContext = { profileName: (id) => id ?? '', pipelineName: () => null, modelName: (model) => model, login: null };

/** The names of the fields that differ between two triggers, in the diff's order. */
export const changedLabels = (before: TriggerFields, after: TriggerFields): string[] => diffFields(before, after, LABELS_ONLY).map((c) => c.label);

// --- Undo --------------------------------------------------------------------------------------------------------------

/**
 * What an Undo saves to put a trigger back as it was: the fields it had, with the switch as it is now (an Undo never
 * pauses or resumes anything). `copyLink`: the copy link as it was too, for a sync, which changes it.
 */
export function undoSaveOf(before: Trigger, now: Pick<Trigger, 'paused'>, options: { copyLink?: boolean } = {}): TriggerSave {
  return { id: before.id, projectRoot: before.projectRoot, ...fieldsOf(before), paused: now.paused, ...(options.copyLink ? { copiedFrom: before.copiedFrom } : {}) };
}

/** Whether a save changed anything a person can see (the fields, not the checks): a save that did not has nothing to undo. */
export const savedSomething = (before: Trigger, after: Trigger): boolean => changedLabels(fieldsOf(before), fieldsOf(after)).length > 0;

// --- A version's line --------------------------------------------------------------------------------------------------

const BY: Record<TriggerVersionBy, string> = { you: 'You', agent: 'An agent', sync: 'Sync', import: 'Import', restore: 'Restore' };

/** Who made a version: "You", "An agent", "Sync", "Import" or "Restore". */
export const byLabel = (by: TriggerVersionBy): string => BY[by] ?? by;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** When, in the user's time: "Today 14:32", "Yesterday 09:10", "12 Nov 09:10" (with the year for another year). */
export function whenLine(at: number, now: number): string {
  const date = new Date(at);
  const today = new Date(now);
  const clock = `${two(date.getHours())}:${two(date.getMinutes())}`;
  if (sameDay(date, today)) return `Today ${clock}`;
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (sameDay(date, yesterday)) return `Yesterday ${clock}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]}${date.getFullYear() === today.getFullYear() ? '' : ` ${date.getFullYear()}`} ${clock}`;
}

/** What changed, in a short line: "Changed prompt and priority", "Changed name, prompt and 2 more". */
export function changedLine(labels: readonly string[]): string {
  if (labels.length === 0) return 'Nothing it does changed';
  const lower = labels.map((l) => l.toLowerCase());
  if (lower.length === 1) return `Changed ${lower[0]}`;
  if (lower.length === 2) return `Changed ${lower[0]} and ${lower[1]}`;
  if (lower.length === 3) return `Changed ${lower[0]}, ${lower[1]} and ${lower[2]}`;
  return `Changed ${lower[0]}, ${lower[1]} and ${lower.length - 2} more`;
}

/** A version for the list: who, when, and what changed against the version before it (the oldest one kept has none to compare with). */
export interface VersionRow {
  version: TriggerVersion;
  by: string;
  when: string;
  line: string;
}

/** The rows of a trigger's history, newest first as the engine lists them; each compares with the next one down. */
export function versionRows(versions: readonly TriggerVersion[], now: number): VersionRow[] {
  return versions.map((version, i) => {
    const older = versions[i + 1];
    return {
      version,
      by: byLabel(version.by),
      when: whenLine(version.at, now),
      line: older ? changedLine(changedLabels(fieldsOfSave(older.trigger), fieldsOfSave(version.trigger))) : 'Earliest version kept',
    };
  });
}

// --- Restore -----------------------------------------------------------------------------------------------------------

/**
 * What Restore this version would change in the trigger as it is now. The switch stays as it is (a restore never
 * resumes a trigger), so it is not listed.
 */
export function restoreChanges(current: Trigger, version: TriggerVersion, ctx: DescribeContext): FieldChange[] {
  return diffFields(fieldsOf(current), fieldsOfSave(version.trigger), ctx).filter((c) => c.key !== ('paused' satisfies FieldKey));
}

/** The version to open the dialog on: the newest one that differs from the trigger as it is now, else the newest. */
export function firstToShow(current: Trigger, versions: readonly TriggerVersion[]): TriggerVersion | null {
  return versions.find((v) => restoreChanges(current, v, LABELS_ONLY).length > 0) ?? versions[0] ?? null;
}

/** The toast after a restore. */
export const restoredLine = (name: string, version: Pick<TriggerVersion, 'at'>, now: number): string => `Restored ${name} to the version from ${whenLine(version.at, now).toLowerCase()}`;
