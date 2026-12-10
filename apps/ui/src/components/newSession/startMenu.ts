import type { ProviderFeature } from '@seshboard/protocol/client';
import { matches, type ShortcutId } from '../../lib/shortcuts.ts';

/** What New session's Start button (and the palette's prompt step) can do with the prompt. */
export type StartAction = 'start' | 'start-one' | 'start-anyway' | 'queue' | 'schedule' | 'trigger' | 'pipeline' | 'start-worktree' | 'save-schedule' | 'save-run';

export interface StartButtonInput {
  /** Why nothing can go anywhere: connecting, no folder yet. */
  blocked: string | null;
  /** On its way: every part waits. */
  sending: boolean;
  /** Something to start with: text, images or context. */
  hasMessage: boolean;
  /** Something to queue: text or context (images stay behind). */
  hasText: boolean;
  /** Why starting can't while queueing still can (the focus limit in Strict mode). */
  startBlocked: string | null;
  /** Why starting on this checkout can't, while a new worktree still can (the branch is checked out in another worktree). */
  branchBlocked?: string | null;
  /** The folder is a git repository, so a new worktree is possible. */
  canWorktree: boolean;
  /** The route already is a new worktree. */
  worktree: boolean;
  /** A quick question: it asks rather than starts. */
  question: boolean;
  /**
   * Opened to follow a session (Start after this one…): the main part adds to the queue, and starting moves into the
   * menu.
   */
  queueFirst?: boolean;
  /**
   * At the focus limit, in this mode: the main part adds to the queue, on Start's key. Nudge offers Start anyway in the
   * menu (which skips the gate's question); Strict leaves it out. Null or left out: under the limit, or a start the
   * limit doesn't turn into queueing.
   */
  atFocusLimit?: 'nudge' | 'strict' | null;
  /** Opened with Schedule a session (Upcoming): the main part is Schedule…, and starting moves into the menu. */
  scheduleFirst?: boolean;
  /** Offer Schedule… (New session; the palette's prompt step has no dialog for it). */
  canSchedule?: boolean;
  /**
   * A schedule is open (Edit…): the main part is Save, which keeps the changes on the schedule and starts nothing. The
   * ▾ has only Save and run now; no way to start a session shows.
   */
  editingSchedule?: boolean;
  /** Offer Start when… (New session, with a project): the prompt and its choices in a new trigger. */
  canTrigger?: boolean;
  /** A pipeline can run here (New session, in a git repository): the Run as chip shows, and `runAs` counts (#179). */
  canPipeline?: boolean;
  /** The pipeline the Run as chip picked: Start runs it with the prompt as its task. Null: one session. */
  runAs?: { id: string; name: string } | null;
  /** Orchestrator is picked in the Run as chip: Start makes this session the project's orchestrator (docs/orchestrator.md). */
  orchestrator?: boolean;
  /**
   * Another provider runs it (a GitHub Copilot profile): the items it doesn't have yet (`supports`: `later`, `schedule`,
   * `trigger`, `worktree`, `pipeline`) stay in the menu, off, with `reason` ("Not with GitHub Copilot yet").
   */
  provider?: { reason: string; supports: readonly ProviderFeature[] } | null;
}

export interface StartMenuItem {
  action: StartAction;
  label: string;
  /** The key that does the same without the menu. */
  shortcut?: ShortcutId;
  disabled: boolean;
  /** Why it can't be picked now, when that isn't the whole button's reason. */
  reason?: string;
}

export interface StartButtonState {
  /** What the main part does: start, or add to the queue (`queueFirst`). */
  main: StartAction;
  /** The main part's key; Schedule… has none. */
  shortcut: ShortcutId | null;
  label: string;
  /** On its way: the label says so, without the shortcut. */
  sending: boolean;
  /** The main part. */
  disabled: boolean;
  /** The ▾: usable while any of its items is. */
  menuDisabled: boolean;
  /** Why the main part is unavailable, shown over the whole button. */
  reason: string | null;
  items: StartMenuItem[];
}

/**
 * The split Start button: the main part starts, the ▾ opens Start session, Add to queue, Schedule…, Start when… and (in a
 * git repository on the current checkout) Start in a new worktree. A reason that stops everything disables the whole
 * button; one that only stops starting leaves the ▾ for Add to queue. With a pipeline picked in the Run as chip, the main
 * part is Run pipeline, and the ▾ starts with Start one session; the chip is the one place to pick a pipeline. At the
 * focus limit the main part is Add to queue, with Start anyway in the ▾ unless the limit is Strict.
 */
export function startButtonState(input: StartButtonInput): StartButtonState {
  const { blocked, sending, hasMessage, hasText, startBlocked } = input;
  const canStart = !blocked && !sending && hasMessage && !startBlocked;
  const canStartHere = canStart && !input.branchBlocked;
  const canQueue = !blocked && !sending && hasText;
  const verb = input.question ? 'Ask' : 'Start';
  /** Another provider doesn't have this one yet. */
  const lacks = (feature: ProviderFeature) => !!input.provider && !input.provider.supports.includes(feature);
  /** An item another provider can't do yet: off, saying so. */
  const unless = (feature: ProviderFeature, disabled: boolean) => (lacks(feature) ? { disabled: true, reason: input.provider!.reason } : { disabled });
  // Editing a schedule saves it: nothing starts unless Save and run now is picked.
  if (input.editingSchedule) {
    const canSave = !blocked && !sending && hasText;
    return {
      main: 'save-schedule',
      shortcut: 'new-session.start',
      label: sending ? 'Saving…' : 'Save',
      sending,
      disabled: !canSave,
      menuDisabled: !canSave,
      reason: sending ? null : (blocked ?? (!hasText ? 'Type a message first' : null)),
      items: [{ action: 'save-run', label: 'Save and run now', disabled: !canSave }],
    };
  }
  const items: StartMenuItem[] = [
    { action: 'start', label: input.question ? 'Ask' : 'Start session', shortcut: 'new-session.start', disabled: !canStartHere },
    { action: 'queue', label: 'Add to queue', shortcut: 'new-session.queue', ...unless('later', !canQueue) },
  ];
  // A schedule keeps the prompt with its choices, like a queued item, and runs it at set times (#173).
  if (input.canSchedule && !input.question) items.push({ action: 'schedule', label: 'Schedule…', ...unless('schedule', !canQueue) });
  // A trigger starts it when there is work: a CI failure, an issue for you (#180).
  if (input.canTrigger && !input.question) items.push({ action: 'trigger', label: 'Start when…', ...unless('trigger', !canQueue) });
  if (input.canWorktree && !input.worktree && !input.question) items.push({ action: 'start-worktree', label: 'Start in a new worktree', ...unless('worktree', !canStart) });
  // A pipeline runs with the prompt as its task, in a worktree of its own: the branch and the focus limit don't stop it
  // (#179). Start when… makes a trigger that starts it (#185); a queued item or a schedule is one session.
  // An orchestrator starts now, as one session: it is never queued, scheduled or started by a trigger.
  if (input.orchestrator && !input.question) {
    return {
      main: 'start',
      shortcut: 'new-session.start',
      label: sending ? 'Starting…' : 'Start orchestrator',
      sending,
      disabled: !canStartHere,
      menuDisabled: !canStartHere,
      reason: sending ? null : (blocked ?? (!hasMessage ? 'Type the tasks first' : (startBlocked ?? input.branchBlocked ?? null))),
      items: [{ ...items[0]!, label: 'Start orchestrator' }],
    };
  }
  const runAs = input.canPipeline && !input.question && !lacks('pipeline') ? (input.runAs ?? null) : null;
  if (runAs) {
    const one: StartMenuItem = { action: 'start-one', label: 'Start one session', disabled: !canStartHere };
    const rest = items.slice(1);
    return {
      main: 'pipeline',
      shortcut: 'new-session.start',
      label: sending ? 'Starting…' : 'Run pipeline',
      sending,
      disabled: !canQueue,
      menuDisabled: [one, ...rest].every((item) => item.disabled),
      reason: sending ? null : (blocked ?? (!hasText ? 'Type the task first' : null)),
      items: [one, ...rest],
    };
  }
  if (input.scheduleFirst && input.canSchedule && !input.question && !lacks('schedule')) {
    const schedule = items.find((item) => item.action === 'schedule')!;
    return {
      main: 'schedule',
      shortcut: null,
      label: schedule.label,
      sending,
      disabled: !canQueue,
      menuDisabled: items.every((item) => item.disabled),
      reason: sending ? null : (blocked ?? (!hasText ? 'Type a message first' : null)),
      items: [schedule, ...items.filter((item) => item !== schedule)],
    };
  }
  if (input.atFocusLimit && !input.question && !lacks('later')) {
    const anyway: StartMenuItem[] = input.atFocusLimit === 'nudge' ? [{ action: 'start-anyway', label: 'Start anyway', disabled: !canStartHere }] : [];
    const menu = [items[1]!, ...anyway, ...items.slice(2)];
    return {
      main: 'queue',
      shortcut: 'new-session.start',
      label: sending ? 'Adding…' : 'Add to queue',
      sending,
      disabled: !canQueue,
      menuDisabled: menu.every((item) => item.disabled),
      reason: sending ? null : (blocked ?? (!hasText ? 'Type a message first' : null)),
      items: menu,
    };
  }
  if (input.queueFirst && !input.question && !lacks('later')) {
    return {
      main: 'queue',
      shortcut: 'new-session.queue',
      label: sending ? 'Adding…' : 'Add to queue',
      sending,
      disabled: !canQueue,
      menuDisabled: items.every((item) => item.disabled),
      reason: sending ? null : (blocked ?? (!hasText ? 'Type a message first' : null)),
      items: [items[1]!, items[0]!, ...items.slice(2)],
    };
  }
  return {
    main: 'start',
    shortcut: 'new-session.start',
    label: sending ? `${input.question ? 'Asking' : 'Starting'}…` : verb,
    sending,
    disabled: !canStartHere,
    menuDisabled: items.every((item) => item.disabled),
    reason: sending ? null : (blocked ?? (!hasMessage ? 'Type a message first' : (startBlocked ?? input.branchBlocked ?? null))),
    items,
  };
}

/** Why starting waits at the focus limit: only in Strict mode (Nudge asks first instead). Null under the limit or with it off. */
export function focusStartBlock(focus: { limit: number | null; count: number; mode: 'nudge' | 'strict' }): string | null {
  return focus.limit !== null && focus.count >= focus.limit && focus.mode === 'strict' ? "You're at your focus limit. Finish or settle a session first." : null;
}

type KeyPress = Parameters<typeof matches>[0];

/**
 * What a key in the message box sends: the second action's shortcut first (⌘⇧↵ Add to queue, which
 * also holds ⌘↵), then Send (↵ or ⌘↵). Null for anything else, such as ⇧↵ for a new line.
 */
export function submitKey(event: KeyPress, secondary?: ShortcutId): 'secondary' | 'send' | null {
  if (secondary && matches(event, secondary)) return 'secondary';
  if (matches(event, 'composer.send')) return 'send';
  return null;
}
