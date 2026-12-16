import { DEFAULT_STATE_LABELS, TRIGGER_DEFAULTS, type Trigger, type TriggerSave, type TriggerVersion, type TriggerVersionBy } from '@seshboard/protocol/client';
import { diffFields, fieldsOf, type DescribeContext, type FieldChange, type FieldKey, type TriggerFields } from './triggersDuplicate.ts';

// Undo and history for triggers, without React or the stores: what an Undo saves, what a version of a trigger says about
// itself (when, who, what changed) and what Restore this version would change.

// --- What a saved version holds, as fields ----------------------------------------------------------------------------

/** What a version leaves out is what the engine fills in on every save: the defaults of the trigger's schema, from the protocol. */
const DEFAULT_LABELS = { on: false, ...DEFAULT_STATE_LABELS };
const DEFAULT_DRAFT: Trigger['draft'] = { ...TRIGGER_DEFAULTS.draft };
const SOURCE = TRIGGER_DEFAULTS.source;

/** A saved source with the defaults of its schema filled in. */
function sourceOfSave(source: TriggerSave['source']): Trigger['source'] {
  if (source.kind === 'ci') return { kind: 'ci', branch: source.branch ?? SOURCE.branch, workflows: source.workflows ?? [...SOURCE.workflows] };
  if (source.kind === 'issues') return { kind: 'issues', label: source.label ?? SOURCE.label, assignee: source.assignee ?? SOURCE.assignee, collaboratorsOnly: source.collaboratorsOnly ?? SOURCE.collaboratorsOnly };
  return { kind: 'reviews', label: source.label ?? SOURCE.label, reviewer: source.reviewer === undefined ? SOURCE.reviewer : source.reviewer, collaboratorsOnly: source.collaboratorsOnly ?? SOURCE.collaboratorsOnly };
}

/**
 * What a version never holds: the switch and the priority change with no version, and a restore leaves them as they
 * are. A version read as fields has their defaults, so they are never compared.
 */
export const NOT_IN_A_VERSION: readonly FieldKey[] = ['paused', 'priority'];

/** A saved trigger (`TriggerSave`, with its defaults left out) as the fields the diff compares; see `NOT_IN_A_VERSION`. */
export function fieldsOfSave(save: TriggerSave): TriggerFields {
  const start = save.start ?? { kind: 'session' as const };
  return {
    name: save.name,
    prompt: save.prompt,
    source: sourceOfSave(save.source),
    start: start.kind === 'session' ? start : { kind: 'pipeline', pipelineId: start.pipelineId, unattended: start.unattended ?? false, autoPush: start.autoPush ?? false },
    draft: { ...DEFAULT_DRAFT, ...save.draft },
    paused: save.paused ?? false,
    priority: save.priority ?? TRIGGER_DEFAULTS.priority,
    afterPause: save.afterPause ?? TRIGGER_DEFAULTS.afterPause,
    activeHours: save.activeHours ?? null,
    maxAtOnce: save.maxAtOnce ?? TRIGGER_DEFAULTS.maxAtOnce,
    waiting: save.waiting ?? TRIGGER_DEFAULTS.waiting,
    maxWaiting: save.maxWaiting ?? TRIGGER_DEFAULTS.maxWaiting,
    intervalMinutes: save.intervalMinutes ?? TRIGGER_DEFAULTS.intervalMinutes,
    stateLabels: { ...DEFAULT_LABELS, ...save.stateLabels },
    assignOnPickUp: save.assignOnPickUp ?? false,
    doneWhenFinished: save.doneWhenFinished ?? false,
  };
}

/** The words of a diff when only the field names matter: which fields differ, never their values. */
const LABELS_ONLY: DescribeContext = { profileName: (id) => id ?? '', pipelineName: () => null, modelName: (model) => model, login: null };

/** The names of the fields that differ between two triggers, in the diff's order. */
export const changedLabels = (before: TriggerFields, after: TriggerFields): string[] => diffFields(before, after, LABELS_ONLY).map((c) => c.label);

/** Whether two triggers differ in anything but their switch (a pause or resume is not an edit). */
export const differsBeyondSwitch = (a: Trigger, b: Trigger): boolean => diffFields(fieldsOf(a), fieldsOf(b), LABELS_ONLY).some((c) => c.key !== ('paused' satisfies FieldKey));

// --- Undo --------------------------------------------------------------------------------------------------------------

/** What an Undo says when the trigger is not as the save left it: an agent, a sync or a second save changed it since. */
export const UNDO_CHANGED_LINE = 'It changed since. Use History… to go back.';
export const UNDO_GONE_LINE = 'It was deleted.';
/** What an Undo says when the trigger is paused and was not before the change: the Undo never resumes or pauses it. */
export const UNDO_PAUSED_LINE = 'It stays paused.';

/**
 * What an Undo saves to put a trigger back as it was: the fields it had, with the switch as it is now in `live` (an Undo
 * never pauses or resumes anything: the engine reads `paused: false` on a paused trigger as a resume). `copyLink`: the
 * copy link as it was too, for a sync, which changes it.
 */
export function undoSaveOf(before: Trigger, live: Pick<Trigger, 'paused'>, options: { copyLink?: boolean } = {}): TriggerSave {
  return { id: before.id, projectRoot: before.projectRoot, ...fieldsOf(before), paused: live.paused, ...(options.copyLink ? { copiedFrom: before.copiedFrom } : {}) };
}

/** What an Undo does, decided when it is clicked from the trigger as it is then (`live`, undefined once it is deleted). */
export type UndoPlan = { kind: 'gone' } | { kind: 'changed' } | { kind: 'save'; save: TriggerSave; staysPaused: boolean; expectedUpdatedAt: number };

/**
 * `before` is the trigger before the change, `saved` what the change left, `live` what it is now. Nothing is put back
 * over edits made since (the switch aside): the person goes to History… instead. `expectedUpdatedAt` is the time of the
 * trigger it checked: the save sends it, so the engine refuses it (CONFLICT) when another save came in between.
 */
export function undoPlan(before: Trigger, saved: Trigger, live: Trigger | undefined, options: { copyLink?: boolean } = {}): UndoPlan {
  if (!live) return { kind: 'gone' };
  if (differsBeyondSwitch(saved, live)) return { kind: 'changed' };
  return { kind: 'save', save: undoSaveOf(before, live, options), staysPaused: live.paused && !before.paused, expectedUpdatedAt: live.updatedAt };
}

/**
 * What Undo of Priority › does, decided when it is clicked from the trigger as it is then: put the old priority back,
 * or nothing when it is deleted, or when its priority is no longer the one this change set (changed again since).
 */
export function priorityUndoPlan(live: Pick<Trigger, 'priority'> | undefined, set: Trigger['priority']): 'gone' | 'changed' | 'put-back' {
  if (!live) return 'gone';
  return (live.priority ?? 'normal') === set ? 'put-back' : 'changed';
}

/** Whether a save changed anything a person can see (the fields, not the checks): a save that did not has nothing to undo. */
export const savedSomething = (before: Trigger, after: Trigger): boolean => changedLabels(fieldsOf(before), fieldsOf(after)).length > 0;

/**
 * The copies Undo after Duplicate to… may delete: still there, unchanged since they were saved and still paused. The
 * others (resumed, edited, synced) stay; one that is gone already is in neither list.
 */
export function splitCopies(saved: readonly Trigger[], live: readonly Trigger[]): { remove: Trigger[]; keep: Trigger[] } {
  const remove: Trigger[] = [];
  const keep: Trigger[] = [];
  for (const copy of saved) {
    const now = live.find((t) => t.id === copy.id);
    if (!now) continue;
    (now.paused && !differsBeyondSwitch(copy, now) ? remove : keep).push(now);
  }
  return { remove, keep };
}

/** The line after such an Undo, when some copies stay: "1 copy changed since and stays." */
export const copiesStayLine = (n: number): string => `${n === 1 ? '1 copy changed' : `${n} copies changed`} since and ${n === 1 ? 'stays' : 'stay'}.`;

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

/** `whenLine` inside a sentence: "today 14:02", "yesterday 09:10", but "12 Nov 09:10" keeps its month's capital. */
export const whenInSentence = (when: string): string => when.replace(/^(Today|Yesterday)\b/, (word) => word.toLowerCase());

/** One line for a picked version, which a screen reader reads when the pick moves: "Version from today 14:02, by you. Changed prompt and priority." */
export const versionSummary = (row: Pick<VersionRow, 'when' | 'by' | 'line'>): string => `Version from ${whenInSentence(row.when)}, by ${row.by.toLowerCase()}. ${row.line}.`;

// --- Restore -----------------------------------------------------------------------------------------------------------

/**
 * What Restore this version would change in the trigger as it is now. The switch and the priority stay as they are (a
 * version doesn't hold them, and a restore never resumes a trigger), so they are not listed.
 */
export function restoreChanges(current: Trigger, version: TriggerVersion, ctx: DescribeContext): FieldChange[] {
  return diffFields(fieldsOf(current), fieldsOfSave(version.trigger), ctx).filter((c) => !NOT_IN_A_VERSION.includes(c.key));
}

/** The version to open the dialog on: the newest one that differs from the trigger as it is now, else the newest. */
export function firstToShow(current: Trigger, versions: readonly TriggerVersion[]): TriggerVersion | null {
  return versions.find((v) => restoreChanges(current, v, LABELS_ONLY).length > 0) ?? versions[0] ?? null;
}

/** What Clear history asks before it removes a trigger's versions. */
export function clearHistoryQuestion(name: string, count: number): { title: string; body: string } {
  const what = count === 1 ? 'Its 1 earlier version is removed.' : `Its ${count} earlier versions are removed.`;
  return { title: `Clear the history of ${name}?`, body: `${what} Backups made before still hold them, but importing one doesn't bring them back.` };
}

/** The toast after a restore. */
export const restoredLine = (name: string, version: Pick<TriggerVersion, 'at'>, now: number): string => `Restored ${name} to the version from ${whenInSentence(whenLine(version.at, now))}`;
