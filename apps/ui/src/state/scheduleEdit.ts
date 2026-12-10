import { formatNext, nextRuns, type LaterDraft, type Schedule, type ScheduleMissed, type ScheduleRule, type ScheduleSave } from '@seshboard/protocol/client';

// Edit… on a schedule opens New session in edit mode: Save keeps the box's prompt and choices, and the timing, on the
// schedule, without starting anything. Pure, so the tests don't need the view.

/** When and how often a schedule runs, with its name: what the timing dialog changes while the box is open. */
export interface ScheduleTiming {
  name: string;
  rule: ScheduleRule;
  missed: ScheduleMissed;
}

export const timingOf = (schedule: Pick<Schedule, 'name' | 'rule' | 'missed'>): ScheduleTiming => ({ name: schedule.name, rule: schedule.rule, missed: schedule.missed });

const sameImages = (a: readonly { data: string }[], b: readonly { data: string }[]) => a.length === b.length && a.every((image, i) => image.data === b[i]!.data);

/**
 * The box holds what the schedule runs: the same folder, prompt, images and choices. A draft saved without `typed`
 * (an agent's) reads as its prompt, so opening and saving it unchanged is no change.
 */
export function sameScheduleDraft(saved: Schedule['draft'], draft: LaterDraft): boolean {
  return (
    saved.cwd === draft.cwd &&
    saved.prompt.trim() === draft.prompt.trim() &&
    (saved.typed ?? saved.prompt) === (draft.typed ?? draft.prompt) &&
    JSON.stringify(saved.context) === JSON.stringify(draft.context ?? []) &&
    sameImages(saved.attachments, draft.attachments ?? []) &&
    (saved.model ?? null) === (draft.model ?? null) &&
    (saved.effort ?? null) === (draft.effort ?? null) &&
    saved.permissionMode === (draft.permissionMode ?? 'default') &&
    saved.workspace === (draft.workspace ?? 'current') &&
    JSON.stringify(saved.baseRef) === JSON.stringify(draft.baseRef ?? 'fresh') &&
    (saved.branch ?? null) === (draft.branch ?? null) &&
    (saved.profileId ?? null) === (draft.profileId ?? null)
  );
}

export const sameTiming = (a: ScheduleTiming, b: ScheduleTiming): boolean => a.name.trim() === b.name.trim() && a.missed === b.missed && JSON.stringify(a.rule) === JSON.stringify(b.rule);

/** Something in the box or the timing differs from the saved schedule. */
export function scheduleChanged(schedule: Schedule, draft: LaterDraft, timing: ScheduleTiming): boolean {
  return !sameScheduleDraft(schedule.draft, draft) || !sameTiming(timingOf(schedule), timing);
}

/**
 * What Save sends: the schedule's id and pause as they are, the box's draft and the timing. A queued item's own
 * fields (a pull request, Start by itself) stay as the schedule had them.
 */
export function scheduleEdit(schedule: Schedule, draft: LaterDraft, timing: ScheduleTiming): ScheduleSave {
  return {
    id: schedule.id,
    paused: schedule.paused,
    name: timing.name.trim(),
    rule: timing.rule,
    missed: timing.missed,
    draft: { ...draft, pullRequest: schedule.draft.pullRequest ?? null, autoStart: false },
  };
}

/** Save's toast: "Schedule saved. Next: Tomorrow 08:00", or that it stays paused. */
export function editSavedMessage(schedule: Pick<Schedule, 'rule' | 'paused' | 'skippedRuns'>, now = Date.now()): string {
  if (schedule.paused) return 'Schedule saved. It stays paused.';
  const [next] = nextRuns(schedule.rule, now, 1, schedule.skippedRuns);
  return next ? `Schedule saved. Next: ${formatNext(next, now)}` : 'Schedule saved.';
}
