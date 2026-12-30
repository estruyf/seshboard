import {
  assignsOnPickUp,
  asksAgain,
  blockingStateLabel,
  capReason,
  capRoom,
  keptForHigh,
  eventKey,
  changedAt,
  effectiveMaxAtOnce,
  inActiveHours,
  lastQuiet,
  triggerHours,
  localDayStart,
  eventPullRequest,
  eventRef,
  fillTriggerPrompt,
  toEvent,
  hasStateLabels,
  newEvents,
  nextStateLabel,
  pipelineProblem,
  runIsBusy,
  runWorkState,
  seedSeen,
  seenMark,
  replacedFailures,
  replacedReason,
  stateLabelEdit,
  stateLabelKeys,
  stateLabelNames,
  TRIGGER_FAILURES_TO_PAUSE,
  TRIGGER_RATE_LIMIT_MS,
  TRIGGER_START_TRIES,
  RpcError,
  triggerContextBlock,
  triggerDue,
  triggerNextDue,
  triggerOrder,
  triggerPrompt,
  triggerSessionTitle,
  waitingFullReason,
  type FoundEvent,
  type IssueItem,
  type LaterDraft,
  type NewEvents,
  type Pipeline,
  type PipelineRunState,
  type PrItem,
  type SeenState,
  type SourceItem,
  type Trigger,
  type ActiveHours,
  type AutomationSwitch,
  type TriggerContext,
  type TriggerEvent,
  type TriggerNotice,
  TriggerSettings,
  type TriggerSwitchScope,
  type TriggerWorkState,
} from '@seshboard/protocol';
import { switchEnded, type AutomationSettingsStore } from './automationSettings.ts';
import { GITHUB_CACHE_MS } from '../git/github.ts';
import type { RunHold } from '../schedules/scheduler.ts';
import { issueGone, prGone, runGone } from './lookAgain.ts';
import { readFailedLog, readFailedRuns, readLatestRun } from './sources/ci.ts';
import { readLogin, readRepo, type GhRun, type SourceRead } from './sources/gh.ts';
import { editIssue, ensureStateLabels, readAssociations, readIssue, readIssueNow, readIssues } from './sources/issues.ts';
import { readPullRequest, readPullRequestNow, readReviewRequests } from './sources/reviews.ts';
import { resumeChoice, type TriggerStore } from './triggerStore.ts';

export interface TriggerWatcherDeps {
  store: TriggerStore;
  /**
   * Triggers settings and the switches for all triggers and each project's: a trigger runs only when both are on and
   * it isn't paused itself. Without it, everything is on and nothing is capped.
   */
  automation?: AutomationSettingsStore;
  /** Runs gh in a project's folder. */
  gh: GhRun;
  folderExists(root: string): boolean;
  /** A session a trigger started, if it is busy: working, or waiting for you. */
  sessionState(sessionId: string): 'working' | 'waiting' | null;
  /**
   * Why a session a trigger started failed before Claude Code ever started (its worktree couldn't be made), or null.
   * Such a session leaves no transcript behind, so its event is skipped with the reason and Start anyway can retry it.
   */
  startFailure?(sessionId: string): string | null;
  /** When the session's transcript last changed (ms); null when it isn't known. */
  lastActivity?(sessionId: string): number | null;
  /**
   * Moves a finished session, or a done pipeline run's tree, to Done (`doneWhenFinished`), as Done in the sidebar does:
   * its working or needs input label comes off through `released`. With `worktree`, the trigger made the folder it
   * worked in, and its branch is let go, so a later review of the same pull request can check it out.
   */
  markDone?(target: ({ sessionId: string } | { runId: string }) & { worktree: boolean }): void;
  /** A pull request the session opened (or works on); null without one. */
  sessionPr(sessionId: string): { number: number; url: string } | null;
  /** The queued item an event became is still on the queue. */
  queued(itemId: string): boolean;
  /** When that item went on the queue, for the starts per day; null when it isn't known. */
  queuedAt?(itemId: string): number | null;
  /** Why a session can't start now (the focus limit, or its profile's usage limit), or null when it can. */
  hold(draft: LaterDraft): RunHold | null;
  /**
   * Why a trigger can't start anything with its choices (its profile isn't on this computer), or null when it can. It
   * isn't checked meanwhile, so what comes in is found once it can, and nothing starts with another profile.
   */
  blocked?(trigger: Pick<Trigger, 'draft'>): string | null;
  /**
   * Triggers settings' usage guard: why the account a trigger starts with is above `percent` of its 5-hour or weekly
   * limit (a few words), or null when it isn't or nobody knows.
   */
  usageAbove?(target: { profileId: string | null; cwd: string }, percent: number): Promise<string | null>;
  /**
   * Schedule runs against the cap over all triggers, where they count as High: how many sessions they started are busy
   * (from the queue too, and runs on their way), and the items of runs that wait in the queue. Without it, schedules
   * don't count.
   */
  scheduleRuns?(): { busy: number; held: string[] };
  /**
   * The queue's items in its order, and whether each may start now: auto start is on, and neither the focus limit nor
   * its account's usage limit holds it. Only those count against the cap. Without it, every queued item may.
   */
  queueItems?(): Array<{ id: string; ready: boolean }>;
  /** Starts a new session from the draft, titled `title`, the way a schedule run does. */
  start(draft: LaterDraft, title: string): Promise<string>;
  /** Puts the draft on the queue, as an item that starts by itself when the slot frees or the limit resets. */
  queue(draft: LaterDraft): string;
  /** A saved pipeline, for a trigger that starts one; null when it was deleted. */
  pipeline(id: string): Pipeline | null;
  /** A pipeline run with its steps; null when it was deleted. */
  run(runId: string): PipelineRunState | null;
  /**
   * Starts a run of the pipeline with the event as its task (a run row is its parent), through the pipeline's own
   * start path: the focus limit and usage limits hold its steps there. The run's id.
   */
  startRun(input: { pipelineId: string; projectRoot: string; profileId: string | null; task: string; title: string; context: string | null; unattended: boolean; autoPush: boolean }): Promise<string>;
  projectName(root: string): string;
  /** Triggers or their events changed: the windows should hear them again. */
  changed(): void;
  /** Things to tell you about: a session started, an issue picked up, a trigger paused. */
  notify(notices: TriggerNotice[]): void;
  log(level: 'debug' | 'info' | 'warn', message: string): void;
  now?(): number;
}

/** What the limits over all triggers leave in a pass (Triggers settings). */
interface Budget {
  /** The cap across all triggers; null: none. */
  cap: number | null;
  /** Slots of the cap kept for High (Triggers settings). */
  highSlots: number;
  /** Starts left today. */
  startsLeft: number;
  /** Triggers settings' active hours; a trigger with its own follows those instead (`triggerHours`). */
  hours: ActiveHours | null;
  usageGuard: number | null;
  /** Each account's usage guard answer, asked once a pass. */
  usage: Map<string, Promise<string | null>>;
  /** Accounts whose guard was logged in this pass. */
  told: Set<string>;
}

/** Whose usage guard answer it is: the trigger's profile and project (a project may have its own profile). */
const usageKey = (trigger: Pick<Trigger, 'draft' | 'projectRoot'>) => `${trigger.draft.profileId ?? ''}\u0000${trigger.projectRoot}`;

/**
 * An event a check just found, not recorded yet: the line records it when it gets a slot or a place in the waiting
 * list. Until then it isn't seen, so one that gets neither is found again at the next check.
 */
interface Found {
  found: FoundEvent;
  /** What its trigger remembers of it once it is recorded. */
  seen: SeenState[string];
  /** Its place in the line: when the check found it, a millisecond apart within one check (oldest first). */
  createdAt: number;
}

/** A place in the one line across all triggers: an event that waits already, or one a check just found. */
interface Place {
  trigger: Trigger;
  id: string;
  kind: TriggerEvent['kind'];
  fields: Record<string, string>;
  /** Its place in the line: when its item was opened on GitHub (a run's creation time), else when it was found. */
  createdAt: number;
  waiting: TriggerEvent | null;
  found: Found | null;
}

/** A trigger in the line: its own slots left under `maxAtOnce`, and what didn't get a slot. */
interface Lane {
  trigger: Trigger;
  own: number;
  /** Why a limit over all triggers held it back while its own slots were free; null: none did. */
  held: string | null;
  rest: Place[];
}

/**
 * What a check read from its source. `full`: the list was longer than a check reads (both ends were read), so an item
 * missing from it may still match.
 */
type Answer = { items: SourceItem[]; branch: string | null; full: boolean };

/**
 * How long a finished session's transcript must be quiet before it moves to Done. Done lasts until new activity, so a
 * line Claude Code writes after the turn (a title, a hook's output) would bring it straight back.
 */
export const DONE_QUIET_MS = 10_000;

/**
 * How many looks again in a row gh may leave unanswered about the item itself (a server error about it, an answer that
 * doesn't read; never offline, a rate limit, gh missing or signed out) before a waiting event is skipped
 * with the last reason. Until then it keeps its place, but never holds the line: the next in line starts meanwhile.
 */
export const TRIGGER_LATER_TO_SKIP = 5;

/** A start the watcher itself refuses: trying again gives the same answer. */
class StartRefused extends Error {}

/** Answers of the engine that trying again won't change: a profile or project gone, a request it refuses. */
const LASTING_CODES = new Set(['NOT_FOUND', 'INVALID', 'INVALID_PARAMS', 'NOT_A_REPO', 'READ_ONLY', 'READ_ONLY_SESSION', 'UNSUPPORTED', 'UNTRUSTED']);

/** Whether a failed start's error stays the same when tried again, so the event fails at once without retries. */
const lastingError = (error: unknown): boolean => error instanceof StartRefused || (error instanceof RpcError && LASTING_CODES.has(error.code));

/** A failed start that the trigger's next check tries again: fewer than `TRIGGER_START_TRIES` starts failed. */
const mayRetry = (event: Pick<TriggerEvent, 'status' | 'startTries'>): boolean => event.status === 'failed' && event.startTries < TRIGGER_START_TRIES;

/** Triggers settings when the watcher has none (tests, and before the engine gives them). */
const TRIGGER_SETTINGS_DEFAULT = TriggerSettings.parse({});

/**
 * How old the usage guard's answer may be before the queue asks it again for a trigger's held item. The engine's
 * answer itself is read at most every 10 minutes (`/usage`), so this only bounds how often it is asked for.
 */
const USAGE_ASK_MS = 60_000;

/** How long the gh account and a project's default branch are kept. */
const ACCOUNT_MS = 60 * 60_000;

/**
 * Event triggers (#180), in the engine, so they run with no window open. It has no timer of its own: the Scheduler's
 * tick (at least once a minute, on wake, when the clock jumps, and on the next trigger's beat) calls `check`, which
 * reads the sources of the triggers that are due on the clock through gh (in priority order), starts what fits from
 * one line across all triggers (each trigger's `maxAtOnce` and the limits over all triggers hold; through the same path
 * as a schedule run, so the focus limit and usage limits hold it in the queue), and keeps the state label on each
 * issue in step with its session.
 *
 * The first check of a new or resumed trigger marks what is there as seen and starts nothing. A rate limit stops a
 * trigger's checks for an hour; five other failures in a row pause it, with the reason, unless gh couldn't be reached
 * at all (missing, signed out, offline). Nothing is written to GitHub but state labels and Assign to me when picked up,
 * and only when they are on.
 */
export class TriggerWatcher {
  private running: Promise<void> | null = null;
  private again = false;
  private closed = false;
  /** Checks asked for by hand (Check now), done at the next pass whether due or not. */
  private readonly forced = new Set<string>();

  /** How the last turn of each triggered session ended, for its state label. */
  private readonly outcomes = new Map<string, 'clean' | 'error' | 'stopped'>();
  /** Triggers whose state labels the repository has (made this run). */
  private readonly labelsReady = new Set<string>();
  /** Events whose work ended by hand (the session archived or deleted, the queued item removed): their state label comes off. */
  private readonly releasing = new Set<string>();
  /** Starts of the line on their way (between the decision and the session): they count against the cap already. */
  private readonly reserving = { all: 0, shared: 0 };
  /** When the pass that runs began: its checks count for the beat it was due for, however long the pass takes. */
  private passAt: number | null = null;
  /** A check of this pass was rate limited: no more look-ups in it (`lookUp`), they would only meet the limit too. */
  private rateLimited = false;
  /** The last time an event a check found was given, so the next check's come after it. */
  private stamp = 0;
  /** Events being started, so each starts once. */
  private readonly starting = new Set<string>();
  /** Those of them the line starts: the cap counts them through `reserving` already. */
  private readonly lineStarting = new Set<string>();
  /** Waiting events whose last looks again gh left unanswered for a reason about the item: how many in a row. */
  private readonly unanswered = new Map<string, number>();
  /** Events whose start failed in this pass: they try again at a later check, not seconds later in the same pass. */
  private readonly failedThisPass = new Set<string>();
  /** What the limits over all triggers leave for this pass; null outside a pass (no caps). */
  private budget: Budget | null = null;
  /** The last usage guard answer per account (`usageKey`): above it (with why) or null, and when it came. */
  private readonly usageAbove = new Map<string, { reason: string | null; at: number }>();
  /** Accounts whose usage guard is being asked for the queue (`queuedHeld`), so it is asked once at a time. */
  private readonly usageAsking = new Set<string>();
  /** gh's answers to reads, for a minute (Check now asks again). */
  private readonly reads = new Map<string, { at: number; result: Awaited<ReturnType<GhRun>> }>();
  /** Moves on each time the cached reads are dropped, so a read that started before can't fill the cache after. */
  private readsEpoch = 0;
  private readonly accounts = new Map<string, { at: number; login: string | null; defaultBranch: string | null }>();
  private nudgeTimer: ReturnType<typeof setTimeout> | undefined;
  /** Looks again once a finished session's transcript has been quiet long enough to move to Done. */
  private doneTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly deps: TriggerWatcherDeps) {}

  /**
   * Turns all triggers, or one project's, on or off; a trigger's own pause is never changed. Turned on, `onResume`
   * says what happens with what came in while it was off, for triggers on `afterPause: 'default'` (left out: Triggers
   * settings, where Ask starts); the others follow their own choice, unless it is an Undo (`undo`), where `onResume`
   * holds for every trigger: as if the switch never went off.
   */
  setSwitch(scope: TriggerSwitchScope, on: boolean, offUntil: number | null = null, onResume?: 'start' | 'skip', undo = false): AutomationSwitch {
    const value = this.applySwitch(scope, on, offUntil, onResume, null, undo);
    this.deps.changed();
    if (on) void this.check();
    return value;
  }

  /**
   * Since when a trigger was held off, given `since`, when the switch going on now (or its own pause) held it: earlier
   * when another switch held it too and went on meanwhile, its off time reaching `since`. The trigger only runs from
   * the last of them, so a Skip covers all of that time. Null: from the start.
   */
  heldSince(trigger: Pick<Trigger, 'projectRoot'>, since: number | null): number | null {
    const automation = this.deps.automation;
    if (!automation || since === null) return since;
    const periods = [automation.lastOff({ kind: 'all' }), automation.lastOff({ kind: 'project', root: trigger.projectRoot })];
    let from = since;
    // Twice: each one's time can reach back to the other's.
    for (let round = 0; round < 2; round++) {
      for (const period of periods) {
        if (!period || period.until < from) continue;
        if (period.since === null) return null;
        from = Math.min(from, period.since);
      }
    }
    return from;
  }

  /**
   * What `onResume` comes to for a trigger on `afterPause: 'default'` when nobody chose: Triggers settings'
   * `whenOnAgain`, where Ask starts (nobody answers, and nothing is skipped unless someone asked). A trigger with its
   * own choice follows that instead (`resumeChoice` in the store).
   */
  resumeChoice(onResume?: 'start' | 'skip'): 'start' | 'skip' {
    return onResume ?? (this.settings().whenOnAgain === 'skip' ? 'skip' : 'start');
  }

  /** Whether a trigger runs now: it isn't paused, neither all triggers nor its project's are off, and its profile is here. */
  runs(trigger: Pick<Trigger, 'paused' | 'projectRoot' | 'draft'>): boolean {
    return !trigger.paused && this.offBy(trigger) === null && !this.deps.blocked?.(trigger);
  }

  /** Which higher switch keeps a trigger from running: all triggers, its project's, or none. */
  offBy(trigger: Pick<Trigger, 'projectRoot'>): 'all' | 'project' | null {
    const automation = this.deps.automation;
    if (!automation) return null;
    if (!automation.globalSwitch().on) return 'all';
    return automation.projectSwitch(trigger.projectRoot).on ? null : 'project';
  }

  /**
   * When the next trigger is due, for the shared timer, so a check happens on its beat rather than up to a minute
   * after it; null when none will be. Only what is still to come: one that is due now waits for the next pass anyway.
   */
  nextDue(): number | null {
    const now = this.now();
    let next: number | null = null;
    for (const trigger of this.deps.store.list()) {
      if (!this.runs(trigger)) continue;
      const at = triggerNextDue(trigger);
      if (at !== null && at > now && (next === null || at < next)) next = at;
    }
    return next;
  }

  /** Looks at every trigger that is due, starts what fits, and moves state labels on. Calls made meanwhile fold into one more. */
  check(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.pass();
        } while (this.again && !this.closed);
      } catch (error) {
        this.deps.log('warn', `Triggers: a check failed: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** Checks one trigger now, due or not (Check now). Its source is read again, not from the last minute's answer. */
  checkNow(id: string): Promise<void> {
    if (this.deps.store.get(id)) this.forced.add(id);
    return this.check();
  }

  private forgetReads(root: string): void {
    this.readsEpoch++;
    for (const key of [...this.reads.keys()]) if (key.startsWith(`${root}\u0000`)) this.reads.delete(key);
  }

  /** A session's state changed (it finished, it waits for you): a slot may be free, a label may move. */
  nudge(): void {
    if (this.closed) return;
    clearTimeout(this.nudgeTimer);
    this.nudgeTimer = setTimeout(() => void this.check(), 1_000);
    this.nudgeTimer.unref?.();
  }

  /** How a triggered session's turn ended: an error or a stop moves its issue to failed. */
  turnEnded(sessionId: string, outcome: { ok: boolean; stopped?: boolean }): void {
    // Kept for any session: one stopped while it is still being set up ends before its event knows the session.
    this.outcomes.set(sessionId, outcome.stopped ? 'stopped' : outcome.ok ? 'clean' : 'error');
    if (this.deps.store.eventOfSession(sessionId)) this.nudge();
  }

  /**
   * A triggered session (or pipeline run, by its id) was archived or deleted: its issue's or pull request's state label
   * comes off, when it still says working or needs input. Unarchiving it doesn't put the label back.
   */
  released(sessionId: string): void {
    const stored = this.deps.store.eventOfSession(sessionId) ?? this.deps.store.eventOfRun(sessionId);
    if (!stored || stored.event.kind === 'ci') return;
    this.releasing.add(stored.event.id);
    void this.check();
  }

  /** A queued item an event became was removed by hand: the event is skipped, and its issue's state label comes off. */
  queueRemoved(itemId: string): void {
    const stored = this.deps.store.eventOfItem(itemId);
    if (!stored || stored.event.status !== 'queued') return;
    this.deps.store.setStatus(stored.event.id, 'skipped', { reason: 'removed from the queue' });
    if (stored.event.kind !== 'ci') this.releasing.add(stored.event.id);
    this.deps.changed();
    void this.check();
  }

  /**
   * Why a schedule's run can't start now: the cap over all triggers is full, where a run counts as High (it may use the
   * slots kept for High). It goes to the queue as other held starts do, and starts once a slot is free (`queuedHeld`).
   * Null without a cap, or with a slot free.
   */
  scheduleHold(): RunHold | null {
    const settings = this.settings();
    if (settings.maxAtOnce === null) return null;
    if (capRoom({ cap: settings.maxAtOnce, highSlots: settings.highSlots }, this.capCounts(), 'high') > 0) return null;
    const cap = settings.maxAtOnce;
    return { reason: `at ${cap} at once across triggers and schedules`, detail: `${cap} sessions from triggers and schedules are busy, the most Triggers settings allow at once. It starts when one is free.` };
  }

  /**
   * What counts against the cap over all triggers now, counted afresh at each start: what works (the sessions and runs
   * of every trigger, also a paused one's, starts on their way, and schedule runs, as High), and the queue's items that
   * may start now, in the queue's order (up to `before`, for an item's own turn). An item the focus limit, its account's
   * usage limit, a switch, active hours or the usage guard holds doesn't count; neither does one with auto start off.
   */
  private capCounts(before?: string): { all: number; shared: number } {
    const { store } = this.deps;
    let all = this.reserving.all + (this.deps.scheduleRuns?.().busy ?? 0);
    let shared = this.reserving.shared;
    // Read lightly (no event parsed whole): this runs at every start of the line, and for each queued item's turn.
    const high = new Set(store.list().flatMap((t) => (t.priority === 'high' ? [t.id] : [])));
    const count = (triggerId: string) => {
      all++;
      if (!high.has(triggerId)) shared++;
    };
    for (const ref of store.startedRefs()) if (this.eventBusy({ status: 'started', ...ref })) count(ref.triggerId);
    // A start on its way by hand (a start of the line counts once, through `reserving`); one already started is above.
    for (const id of this.starting) {
      if (this.lineStarting.has(id)) continue;
      const stored = store.event(id)?.event;
      if (stored && !this.eventBusy(stored)) count(stored.triggerId);
    }
    // An item ahead counts only when the cap has room for it then, for its own priority: one the cap itself holds (a
    // Normal one at the slots kept for High) takes no slot, so it doesn't keep High out.
    const limits = { cap: this.settings().maxAtOnce, highSlots: this.settings().highSlots };
    for (const item of this.capQueue()) {
      if (item.id === before) break;
      if (!item.ready) continue;
      if (capRoom(limits, { all, shared }, item.high ? 'high' : 'normal') <= 0) continue;
      all++;
      if (!item.high) shared++;
    }
    return { all, shared };
  }

  /** The queue's items of triggers and schedule runs, in its order: whether each is High, and whether it may start now. */
  private capQueue(): Array<{ id: string; high: boolean; ready: boolean }> {
    const { store } = this.deps;
    const schedules = this.deps.scheduleRuns?.().held ?? [];
    const scheduled = new Set(schedules);
    const of = (id: string, ready: boolean) => {
      if (scheduled.has(id)) return [{ id, high: true, ready }];
      const stored = store.eventOfItem(id);
      const trigger = stored?.event.status === 'queued' ? store.get(stored.event.triggerId) : null;
      return trigger ? [{ id, high: trigger.priority === 'high', ready: ready && !this.heldByTriggers(trigger) }] : [];
    };
    const items = this.deps.queueItems?.();
    if (items) return items.flatMap((item) => of(item.id, item.ready));
    // Without the queue's own word, every item still in it may start.
    const ids = [...store.events().flatMap((e) => (e.status === 'queued' && e.itemId && this.deps.queued(e.itemId) ? [e.itemId] : [])), ...schedules];
    return ids.flatMap((id) => of(id, true));
  }

  /**
   * Whether triggers' own settings hold a trigger's queued item: a switch is off, it is outside active hours, or its
   * account is above the usage guard. The guard's answer is asked again once it is older than a minute; until there is
   * one (after a restart), the item stays held rather than start on a guess.
   */
  private heldByTriggers(trigger: Trigger): boolean {
    // Watch only holds what it queued before: it starts once the trigger runs for real again.
    if (!this.runs(trigger) || trigger.watchOnly) return true;
    const settings = this.settings();
    if (!inActiveHours(triggerHours(trigger, settings.activeHours), this.now())) return true;
    if (settings.usageGuardPercent === null || !this.deps.usageAbove) return false;
    const known = this.usageAbove.get(usageKey(trigger));
    if (!known || this.now() - known.at >= USAGE_ASK_MS) this.askUsage(trigger, settings.usageGuardPercent);
    return known ? known.reason !== null : true;
  }

  /** Asks the usage guard for a trigger's account in the background, for `queuedHeld`; one question at a time. */
  private askUsage(trigger: Trigger, percent: number): void {
    const key = usageKey(trigger);
    if (!this.deps.usageAbove || this.usageAsking.has(key)) return;
    this.usageAsking.add(key);
    // The answer is as of when it was asked.
    const at = this.now();
    void this.deps
      .usageAbove({ profileId: trigger.draft.profileId, cwd: trigger.projectRoot }, percent)
      .catch(() => null)
      .then((reason) => this.usageAbove.set(key, { reason, at }))
      .finally(() => this.usageAsking.delete(key));
  }

  /** Whether a trigger's own settings hold its queued item (a switch, active hours, the usage guard); false for any other item. */
  heldByOwnSettings(itemId: string): boolean {
    const stored = this.deps.store.eventOfItem(itemId);
    const trigger = stored?.event.status === 'queued' ? this.deps.store.get(stored.event.triggerId) : null;
    return !!trigger && this.heldByTriggers(trigger);
  }

  /**
   * Whether the cap over all triggers holds a queued item: a cap is set, and the item is a schedule's run or a trigger's
   * event that waits in the queue. After a restart the queue arms these again (`QueueAutoStarter`): nothing else would
   * start them. Without a cap, nothing is the cap's to start.
   */
  capsItem(itemId: string): boolean {
    if (this.settings().maxAtOnce === null) return false;
    if ((this.deps.scheduleRuns?.().held ?? []).includes(itemId)) return true;
    return this.deps.store.eventOfItem(itemId)?.event.status === 'queued';
  }

  /**
   * Whether an item held in the queue must stay held. A trigger's: its trigger is off (any switch), it is outside active
   * hours, or its account is above the usage guard (`heldByTriggers`). A trigger's or a schedule run's: the cap over all
   * triggers has no slot for it, counting what works and the items ahead of it that may start. It starts by itself
   * once it may; Start by hand still starts it. False for an item that is neither.
   */
  queuedHeld(itemId: string): boolean {
    const scheduled = (this.deps.scheduleRuns?.().held ?? []).includes(itemId);
    const stored = scheduled ? null : this.deps.store.eventOfItem(itemId);
    const trigger = stored ? this.deps.store.get(stored.event.triggerId) : null;
    if (!scheduled && (!stored || !trigger || stored.event.status !== 'queued')) return false;
    if (trigger && this.heldByTriggers(trigger)) return true;
    const settings = this.settings();
    if (settings.maxAtOnce === null) return false;
    return capRoom({ cap: settings.maxAtOnce, highSlots: settings.highSlots }, this.capCounts(itemId), scheduled ? 'high' : trigger!.priority) <= 0;
  }

  /**
   * Looks again at a trigger's event that waited in the queue (the focus or usage limit held it), just before the
   * queue starts it, since that can be hours later. One that no longer fits is skipped with why (`skip`: the queue
   * drops the item instead of starting it). One that fits starts with what the item says now: the prompt and the
   * pull request to check out. `queuedPrompt` is the prompt it went on the queue with (null when not known): an item
   * whose prompt differs from it was edited, and keeps its own. Null for an item that isn't a trigger's, or when gh
   * couldn't answer (it starts as it is).
   */
  async beforeQueuedStart(itemId: string): Promise<{ skip: string } | { prompt: string; queuedPrompt: string | null; pullRequest: LaterDraft['pullRequest'] } | null> {
    const stored = this.deps.store.eventOfItem(itemId);
    const trigger = stored ? this.deps.store.get(stored.event.triggerId) : null;
    if (!stored || !trigger || stored.event.status !== 'queued' || trigger.start.kind === 'pipeline') return null;
    const looked = await this.lookAgain(trigger, stored.event);
    if (looked.kind === 'later') {
      this.deps.log('warn', `Triggers: couldn't look at ${eventRef(stored.event)} of “${trigger.name}” again before the queue starts it: ${looked.reason}`);
      return null;
    }
    if (looked.kind === 'gone') {
      await this.skipGone(trigger, stored.event, looked.reason);
      this.deps.changed();
      return { skip: looked.reason };
    }
    return { prompt: triggerPrompt(trigger.prompt, looked.event, await this.context(trigger, looked.event)), queuedPrompt: stored.queuedPrompt ?? null, pullRequest: eventPullRequest(looked.event) };
  }

  /**
   * A queued item an event became has started: the event follows its session, and is told as a direct start is.
   * Returns the session's title, which the queue doesn't know, or null when the item isn't a trigger's.
   */
  queuedStarted(itemId: string, sessionId: string): string | null {
    const stored = this.deps.store.eventOfItem(itemId);
    if (!stored) return null;
    const trigger = this.deps.store.get(stored.event.triggerId);
    const event = this.deps.store.setStatus(stored.event.id, 'started', { sessionId, itemId, startedAt: this.now() });
    const title = triggerSessionTitle(stored.event);
    if (event) {
      this.linkSession(trigger, event, sessionId);
      if (trigger) this.announce(trigger, event, title, sessionId);
    }
    this.deps.changed();
    this.nudge();
    return title;
  }

  /**
   * Starts an event now, past `maxAtOnce`: Start now on a waiting one, Start anyway on a skipped one (picked up first,
   * so its labels and assignee are set as for any other). The focus limit and usage limits still hold it.
   */
  async startEvent(eventId: string): Promise<TriggerEvent | null> {
    const stored = this.deps.store.event(eventId);
    const trigger = stored ? this.deps.store.get(stored.event.triggerId) : null;
    if (!stored || !trigger) return null;
    // Start anyway goes past why it was skipped or failed; Start now on a waiting one looks at it again first.
    const anyway = stored.event.status === 'skipped' || stored.event.status === 'replaced' || stored.event.status === 'failed';
    if (anyway) {
      this.deps.store.setStatus(eventId, 'waiting');
      await this.pickUp(trigger, { ...stored.event, status: 'waiting' });
    }
    await this.startOne(trigger, this.deps.store.event(eventId)!.event, { lookAgain: !anyway, byHand: true });
    this.deps.changed();
    return this.deps.store.event(eventId)?.event ?? null;
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.nudgeTimer);
    clearTimeout(this.doneTimer);
  }

  /**
   * One pass: checks everything that is due, in priority order (so a rate limit hits the last ones), then fills the free
   * slots from one line across all triggers (`fill`), then moves state labels on.
   */
  private async pass(): Promise<void> {
    const now = this.now();
    this.passAt = now;
    this.rateLimited = false;
    this.failedThisPass.clear();
    const before = this.snapshot();
    this.endTimedOff(now);
    // First, so a check in this pass already knows which state labels Seshboard took off.
    await this.releaseLabels();
    await this.failedStarts();
    const budget = this.makeBudget(now);
    this.budget = budget;
    const found = new Map<string, Found[]>();
    const checked = new Set<string>();
    for (const listed of [...this.deps.store.list()].sort(this.order().triggers)) {
      const forced = this.forced.delete(listed.id);
      // Read again: a check before it awaited gh, and a switch or a resume meanwhile may have changed it.
      const trigger = this.deps.store.get(listed.id);
      if (!trigger) continue;
      // Off (all triggers, its project's, or its own): no checks, no gh calls.
      if (!this.runs(trigger) || this.pipelineGone(trigger)) continue;
      // Outside active hours only Check now looks (what it finds waits for the window).
      const hours = triggerHours(trigger, budget.hours);
      if (!forced && (!inActiveHours(hours, now) || !triggerDue(trigger, now))) continue;
      checked.add(trigger.id);
      // Dropped here, as the check starts, not when Check now was called: a read already under way (the first look a
      // save starts) can fill the cache after that with an answer from before, and the check would take it as fresh.
      if (forced) this.forgetReads(trigger.projectRoot);
      await this.checkOne(trigger, found);
    }
    await this.fill(found, checked);
    // A trigger that doesn't run (paused, switched off) has no part in the line: a limit over all triggers isn't why
    // what it has waits any more.
    for (const trigger of this.deps.store.list()) {
      if (this.runs(trigger) && !trigger.watchOnly) continue;
      for (const { event } of this.deps.store.eventsOf(trigger.id)) {
        if (event.status === 'waiting' && event.reason?.startsWith('waits:')) this.deps.store.setStatus(event.id, 'waiting', { reason: null });
      }
    }
    this.budget = null;
    this.passAt = null;
    await this.syncLabels();
    // After the labels: a review's pull request says reviewed before its session's Done takes the working label off.
    this.finishDone();
    if (this.snapshot() !== before) this.deps.changed();
  }

  /**
   * The first check after a trigger's active hours open again: with Skip (its own `afterPause`, else Triggers settings'
   * When turned on again) what changed while it was quiet is marked as seen, as after a pause. With Start the check
   * finds it, oldest first. Only the last quiet stretch (`lastQuiet`): what changed in a window the app was off for, or
   * its checks failed in, still starts. Set before its source is read, so a check that fails (which records the
   * check's time) keeps the Skip for the next one that reads it; a new trigger seeds anyway.
   */
  private afterQuiet(trigger: Trigger, now: number): void {
    const last = trigger.lastCheckedAt;
    if (last === null || trigger.seededAt === null) return;
    const quiet = lastQuiet(triggerHours(trigger, this.settings().activeHours), last, now);
    if (quiet === null || resumeChoice(trigger, this.resumeChoice()) !== 'skip') return;
    this.deps.store.skip(trigger.id, quiet.from, quiet.until);
  }

  /** The one order of triggers and events (`triggerOrder`), with Triggers settings' project order. */
  private order(): ReturnType<typeof triggerOrder> {
    return triggerOrder({ projectOrder: this.settings().projectOrder, projectName: (root) => this.deps.projectName(root) });
  }

  /**
   * Gives the free slots from one line across all triggers that run: what waits and what the checks of this pass found,
   * in the one order (High, Normal, Low; the project order; oldest first). Each trigger's own `maxAtOnce` holds, and the
   * limits over all triggers on top. What gets no slot waits as its trigger's waiting list says (`settle`). A start its
   * look skipped frees its slot for the next in line. Before the last slot under the cap goes to a lower priority, the
   * higher ones that weren't checked in the last minute are checked first (`lookUp`).
   */
  private async fill(found: Map<string, Found[]>, checked: Set<string>): Promise<void> {
    const order = this.order();
    const lanes = new Map<string, Lane>();
    const line: Place[] = [];
    for (const trigger of this.deps.store.list()) if (this.runs(trigger)) line.push(...this.join(trigger, found, lanes, checked.has(trigger.id)));
    while (line.length) {
      line.sort(order.events);
      const place = line.shift()!;
      // Read again: a start before it awaited gh, and a switch, a pause or a delete meanwhile stops its starts. What
      // waits stays as it is; what was just found isn't recorded, so it is found again once the trigger runs.
      const current = this.deps.store.get(place.trigger.id);
      if (!current || !this.runs(current)) continue;
      // What follows uses the trigger as it is now (its priority, its prompt, its account), not the line's copy.
      const live: Place = { ...place, trigger: current };
      // Watch only: the one place a start would happen. What was just found is recorded as what it would start (and seen,
      // so turning Watch only off starts only what comes in after); nothing starts, queues, labels or takes a slot, a
      // start of the day or the usage guard. What waited from before keeps waiting (`join` leaves it out).
      if (current.watchOnly) {
        if (live.found) this.record(live, 'watched');
        continue;
      }
      const lane = lanes.get(place.trigger.id)!;
      if (lane.own <= 0) {
        lane.rest.push(place);
        continue;
      }
      const allowed = await this.allowance(live.trigger);
      if (allowed.n <= 0) {
        lane.held = allowed.reason;
        lane.rest.push(place);
        continue;
      }
      const budget = this.budget!;
      if (budget.cap !== null && capRoom(budget, this.capCounts(), live.trigger.priority) === 1) {
        const above = await this.lookUp(live.trigger, lanes, checked);
        for (const trigger of above) {
          if (this.rateLimited) break;
          checked.add(trigger.id);
          await this.checkOne(trigger, found);
          line.push(...this.join(trigger, found, lanes, true));
        }
        if (above.length) {
          // What they found goes ahead of it in the line, if anything.
          line.push(place);
          continue;
        }
      }
      // Counted against the cap from now on, also while its start awaits gh: a schedule's run meanwhile sees it.
      const high = live.trigger.priority === 'high';
      this.reserving.all++;
      if (!high) this.reserving.shared++;
      let result: Awaited<ReturnType<TriggerWatcher['startPlace']>>;
      try {
        result = await this.startPlace(live);
      } finally {
        this.reserving.all--;
        if (!high) this.reserving.shared--;
      }
      if (result === 'started' || result === 'queued') {
        lane.own--;
        if (this.budget) this.budget.startsLeft--;
      }
    }
    for (const lane of lanes.values()) await this.settle(lane);
  }

  /**
   * The triggers to check before the last slot under the cap goes to `trigger`: those ahead of it in the order (a
   * higher priority, or the same in a project before it) that weren't checked in the last minute (gh's answers are kept
   * that long anyway), that run, and that could take the slot: their own slots aren't full and nothing of theirs waits
   * (that would be ahead in the line already). High is left out for a Normal or Low start while slots are kept for it.
   * This bounds the extra gh calls to the moments a slot is short.
   */
  private async lookUp(trigger: Trigger, lanes: Map<string, Lane>, checked: Set<string>): Promise<Trigger[]> {
    const { store } = this.deps;
    const budget = this.budget!;
    const order = this.order();
    const now = this.now();
    if (this.rateLimited) return [];
    const highKeeps = keptForHigh(budget) > 0 && trigger.priority !== 'high';
    const above: Trigger[] = [];
    for (const other of [...store.list()].sort(order.triggers)) {
      if (order.rank(other, trigger) >= 0) break;
      if (checked.has(other.id) || (highKeeps && other.priority === 'high')) continue;
      if (!this.runs(other) || other.watchOnly || other.seededAt === null || (other.blockedUntil !== null && now < other.blockedUntil)) continue;
      if (other.lastCheckedAt !== null && other.lastCheckedAt <= now && now - other.lastCheckedAt < GITHUB_CACHE_MS) continue;
      const lane = lanes.get(other.id);
      if (!lane || lane.own <= 0 || lane.rest.length || store.eventsOf(other.id).some((s) => s.event.status === 'waiting')) continue;
      if (this.pipelineGone(other) || (await this.allowance(other)).n <= 0) continue;
      above.push(other);
    }
    if (above.length) this.deps.log('info', `Triggers: checking ${above.map((t) => `“${t.name}”`).join(', ')} before the last slot goes to “${trigger.name}”`);
    return above;
  }

  /**
   * A trigger's places in the line: what waits for a slot (the first time it joins), what failed to start and may try
   * again (`retry`: the trigger was checked in this pass), and what its check just found, without the CI failures a
   * newer one replaces (those are recorded as replaced). A trigger that joined before and was checked since (`lookUp`)
   * adds only its failed starts.
   */
  private join(trigger: Trigger, found: Map<string, Found[]>, lanes: Map<string, Lane>, retry: boolean): Place[] {
    const { store } = this.deps;
    const joined = lanes.has(trigger.id);
    const all = store.eventsOf(trigger.id);
    const fresh = found.get(trigger.id) ?? [];
    found.delete(trigger.id);
    // A failed start whose item this check found as new (it stopped matching and matches again) starts as the new
    // one, its tries counted from 0: both in the line would start it twice.
    const refound = new Set(fresh.map((f) => f.found.key));
    const retrying = (e: TriggerEvent) => retry && mayRetry(e) && !refound.has(e.key) && !this.failedThisPass.has(e.id);
    // Watch only: what waited from before stays out of the line, so a newer CI failure doesn't replace it either.
    const stored = trigger.watchOnly ? [] : joined ? all.filter(({ event: e }) => retrying(e)) : all;
    const events = all.map((s) => s.event);
    const places: Place[] = [
      ...stored
        .filter(({ event: e }) => (e.status === 'waiting' || retrying(e)) && !this.starting.has(e.id))
        .map(({ event: e, itemAt }) => ({ trigger, id: e.id, kind: e.kind, fields: e.fields, createdAt: itemAt ?? e.createdAt, waiting: e, found: null })),
      ...fresh.map((f) => ({ trigger, id: `found\u0000${f.found.key}`, kind: f.found.kind, fields: f.found.fields, createdAt: f.found.at > 0 ? f.found.at : f.createdAt, waiting: null, found: f })),
    ];
    if (!joined) lanes.set(trigger.id, { trigger, own: Math.max(0, effectiveMaxAtOnce(trigger) - this.busy(events)), held: null, rest: [] });
    const { kept, replaced } = replacedFailures(places);
    for (const place of replaced) {
      if (place.waiting) store.setStatus(place.id, 'replaced', { reason: replacedReason(place) });
      else this.record(place, 'replaced', replacedReason(place));
    }
    return kept;
  }

  /** Records an event a check found, as `status`, and marks it as seen. */
  private record(place: Place, status: 'waiting' | 'skipped' | 'replaced' | 'watched', reason: string | null = null): TriggerEvent {
    const { found } = place;
    if (!found) return place.waiting!;
    const event = this.deps.store.addEvent(place.trigger.id, found.found, status, reason, found.createdAt, (e) => this.eventBusy(e));
    this.deps.store.setSeen(place.trigger.id, found.found.key, found.seen);
    return event;
  }

  /**
   * Starts a place in the line. One just found is recorded first (as seen, and waiting for this start, so it never
   * starts twice) and picked up; one that waited is looked at again first.
   */
  private async startPlace(place: Place): Promise<Awaited<ReturnType<TriggerWatcher['startOne']>>> {
    const { trigger } = place;
    if (place.waiting) {
      // Gone meanwhile (its trigger deleted): nothing starts, not even from what it said before.
      let current = this.deps.store.event(place.id)?.event;
      if (current && mayRetry(current)) {
        // Its last start failed: it waits again, picked up again (its state label came off), and is looked at first.
        this.deps.log('info', `Triggers: trying ${eventRef(current)} of “${trigger.name}” again (${current.startTries} failed so far)`);
        current = this.deps.store.setStatus(current.id, 'waiting') ?? current;
        await this.pickUp(trigger, current);
        current = this.deps.store.event(place.id)?.event;
      }
      return current ? this.startOne(trigger, current, { lookAgain: true, line: true }) : undefined;
    }
    // The allowance and look-ups before it awaited: switched off or deleted meanwhile, nothing is recorded or picked up.
    if (!this.mayStart(trigger, false)) return;
    const event = this.record(place, 'waiting');
    await this.pickUp(trigger, event);
    // Found by this check: what gh said a moment ago, so no need to ask again before it starts.
    return this.startOne(trigger, this.deps.store.event(event.id)?.event ?? event, { lookAgain: false, line: true });
  }

  /**
   * What didn't get a slot. Held back by a limit over all triggers (its own slots were free): nothing is skipped for
   * want of room, what waited waits with why, and what was just found takes the room left in the waiting list (the rest
   * is found again at the next check). Held back by its own `maxAtOnce`: the oldest `maxWaiting` wait and the rest is
   * skipped, as before. Without a waiting list what was just found isn't recorded: the next check finds it again.
   */
  private async settle(lane: Lane): Promise<void> {
    const { store } = this.deps;
    // Switched off, paused, set to Watch only or deleted during the pass: nothing of it is touched, nothing new is recorded.
    const trigger = store.get(lane.trigger.id);
    if (!trigger || !this.runs(trigger) || trigger.watchOnly) return;
    const heldBack = lane.own > 0;
    const why = heldBack ? lane.held : null;
    const rest = [...lane.rest].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    let taken = 0;
    for (const place of rest) {
      if (place.waiting) {
        // As it is now: a start by hand (Start now) or a queue meanwhile may have moved it on.
        const event = store.event(place.id)?.event;
        if (!event || event.status !== 'waiting' || this.starting.has(event.id)) continue;
        if (trigger.waiting === 'list' && !heldBack && taken >= trigger.maxWaiting) {
          store.setStatus(event.id, 'skipped', { reason: waitingFullReason(trigger.maxWaiting) });
          continue;
        }
        taken++;
        // Why it waits, when a limit over all triggers is why; the reason goes once that limit lets go.
        if (event.reason !== why && (why !== null || event.reason?.startsWith('waits:'))) store.setStatus(event.id, 'waiting', { reason: why });
        continue;
      }
      if (trigger.waiting === 'none') continue;
      if (taken < trigger.maxWaiting) {
        // Each pick up awaits gh: switched off or deleted meanwhile, nothing more is recorded, labelled or assigned.
        if (!this.mayStart(trigger, false)) return;
        taken++;
        await this.pickUp(trigger, this.record(place, 'waiting', why));
      } else if (!heldBack) this.record(place, 'skipped', waitingFullReason(trigger.maxWaiting));
    }
  }

  private settings(): TriggerSettings {
    return this.deps.automation?.triggerSettings() ?? TRIGGER_SETTINGS_DEFAULT;
  }

  /** Switches that were off for a while and whose time came go on by themselves, as Triggers settings say. */
  private endTimedOff(now: number): void {
    const automation = this.deps.automation;
    if (!automation) return;
    let ended = false;
    // What came in after the time off ended (the app was closed, or the computer asleep) is new, not skipped.
    const global = automation.globalSwitch();
    if (switchEnded(global, now)) {
      this.applySwitch({ kind: 'all' }, true, null, undefined, global.offUntil);
      this.deps.log('info', 'Triggers: all triggers are on again (their time off ended)');
      ended = true;
    }
    for (const { root, switch: value } of automation.projectSwitches()) {
      if (!switchEnded(value, now)) continue;
      this.applySwitch({ kind: 'project', root }, true, null, undefined, value.offUntil);
      this.deps.log('info', `Triggers: the triggers of ${this.deps.projectName(root)} are on again (their time off ended)`);
      ended = true;
    }
    // The windows hear it at once: a pass only tells them when triggers or events changed.
    if (ended) this.deps.changed();
  }

  /**
   * Flips a switch. Turned on, the triggers it lets run again keep what they saw before: with `start` the next check
   * finds what came in meanwhile, oldest first; with `skip` it marks what changed while the switch was off as seen
   * (`onResume` for triggers on `afterPause: 'default'`, each other trigger's own choice),
   * from when it went off to now (or to `endedAt`, when a time off ended by itself earlier). What was there before it
   * went off and never recorded still starts. A trigger another switch still keeps off is left for that switch's turn-on,
   * which then covers this switch's time too (`heldSince`). An Undo (`undo`) holds `onResume` for every trigger.
   */
  private applySwitch(scope: TriggerSwitchScope, on: boolean, offUntil: number | null, onResume?: 'start' | 'skip', endedAt: number | null = null, undo = false): AutomationSwitch {
    const automation = this.deps.automation;
    if (!automation) throw new Error('Triggers settings are not available');
    const before = scope.kind === 'all' ? automation.globalSwitch() : automation.projectSwitch(scope.root);
    const after = scope.kind === 'all' ? automation.setGlobalSwitch(on, offUntil) : automation.setProjectSwitch(scope.root, on, offUntil);
    if (!on || before.on) return after;
    const choice = this.resumeChoice(onResume);
    const until = endedAt ?? this.now();
    automation.recordOff(scope, { since: before.offSince, until });
    for (const trigger of this.deps.store.list()) {
      if (scope.kind === 'project' && trigger.projectRoot !== scope.root) continue;
      // Each trigger with its own choice follows it, whatever the turn-on asked; an Undo means as if it never went off.
      const skips = (undo ? choice : resumeChoice(trigger, choice)) === 'skip';
      if (this.runs(trigger) && skips) this.deps.store.skip(trigger.id, this.heldSince(trigger, before.offSince), until);
    }
    return after;
  }

  /**
   * Moves what triggers with `doneWhenFinished` started to Done once it finished: a session whose last turn ended
   * cleanly and whose transcript is quiet, or a pipeline run that is done. Once per event, so a session you bring back
   * stays. One that failed or was stopped stays in To review.
   */
  private finishDone(): void {
    const { store, markDone } = this.deps;
    if (!markDone) return;
    const now = this.now();
    let wait: number | null = null;
    for (const trigger of store.list()) {
      if (!trigger.doneWhenFinished) continue;
      for (const { event } of store.eventsOf(trigger.id)) {
        if (event.status !== 'started' || event.doneAt !== null) continue;
        if (event.runId) {
          if (this.deps.run(event.runId)?.run.status !== 'done') continue;
          // A run's worktree is the engine's to judge (its folder against the project's).
          markDone({ runId: event.runId, worktree: true });
        } else if (event.sessionId) {
          if (this.outcomes.get(event.sessionId) !== 'clean' || this.deps.sessionState(event.sessionId)) continue;
          const quietAt = (this.deps.lastActivity?.(event.sessionId) ?? 0) + DONE_QUIET_MS;
          if (quietAt > now) {
            wait = Math.min(wait ?? Infinity, quietAt - now);
            continue;
          }
          markDone({ sessionId: event.sessionId, worktree: trigger.draft.workspace === 'worktree' });
        } else continue;
        store.setDone(event.id, now);
        this.deps.log('info', `Triggers: “${trigger.name}” moved ${event.runId ? 'its run' : 'its session'} for ${eventRef(event)} to Done`);
      }
    }
    if (wait !== null && !this.closed) {
      clearTimeout(this.doneTimer);
      this.doneTimer = setTimeout(() => void this.check(), wait + 250);
      this.doneTimer.unref?.();
    }
  }

  /**
   * A trigger whose pipeline was deleted, or changed so it no longer fits (moved to another project, a step that
   * bypasses permissions), pauses with the reason. True when it did.
   */
  private pipelineGone(trigger: Trigger): boolean {
    if (trigger.start.kind !== 'pipeline') return false;
    const problem = pipelineProblem(this.deps.pipeline(trigger.start.pipelineId), trigger.projectRoot);
    if (!problem) return false;
    this.pause(trigger, problem);
    return true;
  }

  /** Triggers and their events as text, to tell the windows only when something changed. */
  private snapshot(): string {
    return JSON.stringify([this.deps.store.list(), this.deps.store.events()]);
  }

  /**
   * Reads a trigger's source: what is skipped is recorded, what is new goes to `found` for the line, and the rest is
   * marked as seen. A failure is counted, and five pause it (not gh missing, signed out or offline).
   */
  private async checkOne(trigger: Trigger, found: Map<string, Found[]>): Promise<void> {
    const { store } = this.deps;
    // A pass that runs past a beat records its checks at its start, so the beat they were due for counts, not the next.
    const at = Math.min(this.now(), this.passAt ?? Infinity);
    if (!this.deps.folderExists(trigger.projectRoot)) {
      this.pause(trigger, 'Folder not found');
      return;
    }
    // Here, so every check (a pass's, the look-up's, Check now) gets it.
    this.afterQuiet(trigger, at);
    const answer = await this.read(trigger);
    if (!answer.ok) {
      this.failed(trigger, answer, at);
      return;
    }
    const { items, branch, full } = answer.value;
    if (trigger.seededAt === null) {
      store.checked(trigger.id, { at, seen: seedSeen(trigger, items, branch), seeded: true });
      this.deps.log('info', `Triggers: “${trigger.name}” looked for the first time; ${items.length} there now, marked as seen`);
      return;
    }
    const read = await this.findNew(trigger, items, branch);
    if (!read.ok) {
      this.failed(trigger, read, at);
      return;
    }
    const news = read.value;
    // A key whose event still waits, is held in the queue, or works never starts again: it stays seen as it is.
    const inProgress = (key: string) => {
      const existing = store.eventByKey(trigger.id, key)?.event;
      return !!existing && (existing.status === 'waiting' || existing.status === 'queued' || this.starting.has(existing.id) || this.eventBusy(existing));
    };
    const stored = store.seen(trigger.id);
    news.events = news.events.filter((e) => {
      if (!inProgress(e.key)) return true;
      // A pull request that asks again while its session still works (or waits for you) keeps what it was based on,
      // so it starts once that session is done, if it still asks then.
      const before = stored[e.key];
      if (typeof before === 'object') news.seen[e.key] = before;
      this.deps.log('debug', `Triggers: “${trigger.name}” didn't start ${e.key}: its last event still waits or works`);
      return false;
    });
    news.skipped = news.skipped.filter((e) => !inProgress(e.key));
    if (news.alreadySeen.length) this.deps.log('debug', `Triggers: “${trigger.name}” saw ${news.alreadySeen.join(', ')} already; not new`);
    if (full) {
      // Only both ends of a long list were read: what is in its middle stays seen, so it isn't new when it shows again.
      for (const [key, state] of Object.entries(stored)) if (!(key in news.seen)) news.seen[key] = state;
    }
    for (const skip of news.skipped) store.addEvent(trigger.id, skip, 'skipped', skip.reason, undefined, (e) => this.eventBusy(e));
    // What is new is recorded by the line (`fill`) when it gets a slot or a place in the waiting list, and seen then.
    // A millisecond apart, so events of one check keep their order (oldest first) in the line.
    // Checks of one pass follow each other, also within one millisecond, so the line keeps their (priority) order.
    const first = Math.max(at, this.stamp + 1);
    this.stamp = first + news.events.length;
    const fresh = news.events.map((event, i) => ({ found: event, seen: news.seen[event.key] ?? 'match', createdAt: first + i }));
    for (const event of news.events) delete news.seen[event.key];
    store.checked(trigger.id, { at, seen: news.seen });
    if (fresh.length) found.set(trigger.id, [...(found.get(trigger.id) ?? []), ...fresh]);
    if (news.events.length || news.skipped.length) this.deps.log('info', `Triggers: “${trigger.name}” found ${news.events.length} new, skipped ${news.skipped.length}`);
    if (trigger.source.kind === 'issues') await this.followAssignees(trigger, items as IssueItem[]);
  }

  /**
   * What is new in a source's answer against what the trigger saw last, with who opened each item where only
   * collaborators count. Records nothing.
   */
  private async findNew(trigger: Trigger, items: SourceItem[], branch: string | null): Promise<SourceRead<NewEvents>> {
    const seen = this.deps.store.seen(trigger.id);
    // Turned on again with Skip: what changed while it was off is seen; what changed before (never recorded, for want
    // of a slot) and after is new.
    const skip = this.deps.store.skipRange(trigger.id);
    if (skip) {
      const meanwhile = items.filter((item) => {
        const at = changedAt(item);
        return at < skip.until && (skip.since === null || at >= skip.since);
      });
      // A pull request seen before that asked again meanwhile is seen as it is now, so Skip skips that request too.
      for (const [key, state] of Object.entries(seedSeen(trigger, meanwhile, branch))) {
        if (!(key in seen)) seen[key] = state;
        else if (typeof state === 'object') seen[key] = { mark: seenMark(seen[key]) ?? state.mark, reviewedAt: state.reviewedAt };
      }
    }
    let list = items;
    if ((trigger.source.kind === 'issues' || trigger.source.kind === 'reviews') && trigger.source.collaboratorsOnly) {
      // Only items that may start are looked up: gh's lists don't say who opened them, to the repository.
      const listed = items as Array<IssueItem | PrItem>;
      const candidates = listed.filter((i) => {
        const before = seen[eventKey(trigger.source, i)];
        const mark = seenMark(before);
        return (mark !== 'match' && mark !== 'released') || ('headRefName' in i && asksAgain(i, before)) ? !blockingStateLabel(trigger, i) : false;
      });
      if (candidates.length) {
        const associations = await readAssociations(this.reads_gh, trigger.projectRoot, candidates, trigger.source.kind === 'reviews' ? 'pullRequest' : 'issue');
        if (!associations.ok) return associations;
        list = listed.map((i) => ({ ...i, authorAssociation: associations.value.get(i.number) ?? null }));
      }
    }
    return { ok: true, value: newEvents(trigger, list, seen, branch) };
  }

  /**
   * Looks without starting, for the turn-on dialog: what each trigger's next check would find, by kind, and how many
   * of their events wait already. One read per trigger (gh's answers of the last minute count); nothing is recorded or
   * marked as seen. A trigger that never looked yet would mark what is there as seen, so it adds nothing. `complete`
   * is false when a read failed or a rate limit stopped one: the counts are then a floor. A trigger with its own
   * `afterPause` is only counted in `ownChoice`: the dialog's answer doesn't reach it.
   */
  async look(triggers: readonly Trigger[]): Promise<{ issues: number; prs: number; runs: number; waiting: number; ownChoice: number; complete: boolean }> {
    const result = { issues: 0, prs: 0, runs: 0, waiting: 0, ownChoice: 0, complete: true };
    const now = this.now();
    for (const trigger of triggers) {
      // Watch only starts nothing when it goes on again.
      if (trigger.watchOnly) continue;
      if (trigger.afterPause !== 'default') {
        result.ownChoice++;
        continue;
      }
      result.waiting += this.deps.store.eventsOf(trigger.id).filter((s) => s.event.status === 'waiting').length;
      if (trigger.seededAt === null) continue;
      if ((trigger.blockedUntil !== null && now < trigger.blockedUntil) || !this.deps.folderExists(trigger.projectRoot)) {
        result.complete = false;
        continue;
      }
      const answer = await this.read(trigger);
      const found = answer.ok ? await this.findNew(trigger, answer.value.items, answer.value.branch) : answer;
      if (!found.ok) {
        result.complete = false;
        continue;
      }
      for (const event of found.value.events) {
        if (event.kind === 'issue') result.issues++;
        else if (event.kind === 'pr') result.prs++;
        else result.runs++;
      }
    }
    return result;
  }

  /** The trigger's source, as items: failed runs on its branch, or the issues that match. */
  private async read(trigger: Trigger): Promise<SourceRead<Answer>> {
    const root = trigger.projectRoot;
    if (trigger.source.kind === 'ci') {
      let branch = trigger.source.branch;
      if (!branch) {
        const account = await this.account(root);
        if (!account.ok) return account;
        branch = account.value.defaultBranch;
        if (!branch) return { ok: false, message: 'The repository has no default branch', rateLimited: false };
      }
      const runs = await readFailedRuns(this.reads_gh, root, branch, trigger.source.workflows);
      return runs.ok ? { ok: true, value: { items: runs.value, branch, full: false } } : runs;
    }
    if (trigger.source.kind === 'reviews') {
      const prs = await readReviewRequests(this.reads_gh, root, trigger.source, await this.reviewerLogin(root, trigger.source.reviewer));
      return prs.ok ? { ok: true, value: { items: prs.value.items, branch: null, full: prs.value.full } } : prs;
    }
    const issues = await readIssues(this.reads_gh, root, trigger.source);
    return issues.ok ? { ok: true, value: { items: issues.value.items, branch: null, full: issues.value.full } } : issues;
  }

  /** gh for reads: the same answer for a minute, so a window's Check now and the tick don't ask twice. */
  private readonly reads_gh: GhRun = async (args, cwd, timeout) => {
    const key = `${cwd}\u0000${args.join('\u0000')}`;
    const hit = this.reads.get(key);
    if (hit && this.now() - hit.at < GITHUB_CACHE_MS) return hit.result;
    const epoch = this.readsEpoch;
    const result = await this.deps.gh(args, cwd, timeout);
    // Not after the cache was dropped meanwhile (Check now): this answer is from before, and the check wants a fresh one.
    if (result.code === 0 && !result.missing && epoch === this.readsEpoch) this.reads.set(key, { at: this.now(), result });
    return result;
  };

  /**
   * The login a reviews trigger's reviewer stands for: gh's own account for `@me`, the name itself for a person, null
   * for a team (`org/team`) or no reviewer. Null as well when gh's account can't be read: the check then works as before,
   * without seeing a request again after a review.
   */
  private async reviewerLogin(root: string, reviewer: string | null | undefined): Promise<string | null> {
    const name = reviewer?.trim();
    if (!name || name.includes('/')) return null;
    if (name !== '@me') return name.replace(/^@/, '');
    const account = await this.account(root);
    return account.ok ? account.value.login : null;
  }

  /** The gh account and the project's default branch, kept for an hour. */
  private async account(root: string): Promise<SourceRead<{ login: string | null; defaultBranch: string | null }>> {
    const kept = this.accounts.get(root);
    if (kept && this.now() - kept.at < ACCOUNT_MS) return { ok: true, value: kept };
    const repo = await readRepo(this.deps.gh, root);
    if (!repo.ok) return repo;
    const login = await readLogin(this.deps.gh, root);
    const value = { at: this.now(), login: login.ok ? login.value : null, defaultBranch: repo.value.defaultBranch };
    this.accounts.set(root, value);
    return { ok: true, value };
  }

  private failed(trigger: Trigger, failure: { message: string; rateLimited: boolean; unreachable?: boolean }, at: number): void {
    if (failure.rateLimited) {
      this.rateLimited = true;
      this.deps.store.blocked(trigger.id, at, at + TRIGGER_RATE_LIMIT_MS, failure.message);
      this.deps.log('warn', `Triggers: “${trigger.name}” was rate limited; no checks for an hour`);
      return;
    }
    const after = this.deps.store.checked(trigger.id, { at, error: failure.message });
    this.deps.log('warn', `Triggers: “${trigger.name}” couldn't check (${after?.failures ?? '?'} in a row): ${failure.message}`);
    // gh missing, signed out or offline is the same for every trigger and passes by itself (gh installed again, a
    // sign-in, the network back): it is counted and shown, but never pauses the trigger, since nothing would resume it.
    if (after && after.failures >= TRIGGER_FAILURES_TO_PAUSE && !failure.unreachable) this.pause(after, failure.message, `${after.failures} failed checks in a row: ${failure.message}`);
  }

  /** Pauses a trigger with the reason its card shows; the notification may say more (`told`). */
  private pause(trigger: Trigger, reason: string, told = reason): void {
    this.deps.store.setPaused(trigger.id, true, reason);
    this.deps.log('warn', `Triggers: paused “${trigger.name}”: ${told}`);
    this.deps.notify([{ kind: 'paused', triggerId: trigger.id, triggerName: trigger.name, projectRoot: trigger.projectRoot, projectName: this.deps.projectName(trigger.projectRoot), eventKind: null, branch: null, ref: null, title: null, sessionId: null, reason: told }]);
  }

  /**
   * What the limits over all triggers leave at the start of a pass: the cap (what counts against it is counted at each
   * start, `capCounts`), starts left today, and whether it is inside active hours.
   */
  private makeBudget(now: number): Budget {
    const settings = this.settings();
    const { store } = this.deps;
    let startsLeft = Infinity;
    if (settings.maxStartsPerDay !== null) {
      // Held in the queue today counts as started: it took its place today. One held since an earlier day counts on
      // the day it starts, as a started session, not on every day it waits.
      const dayStart = localDayStart(now);
      const held = store.events().filter((e) => e.status === 'queued' && e.itemId && this.deps.queued(e.itemId) && (this.deps.queuedAt?.(e.itemId) ?? now) >= dayStart).length;
      startsLeft = Math.max(0, settings.maxStartsPerDay - store.startsSince(dayStart) - held);
    }
    return { cap: settings.maxAtOnce, highSlots: settings.highSlots, startsLeft, hours: settings.activeHours, usageGuard: settings.usageGuardPercent, usage: new Map(), told: new Set() };
  }

  /**
   * How many more a trigger may start in this pass under the limits over all triggers: none outside active hours or
   * above the usage guard of its account, else what the cap across triggers (with the slots kept for High) and the
   * starts per day leave.
   */
  private async allowance(trigger: Trigger): Promise<{ n: number; reason: string | null }> {
    const budget = this.budget;
    if (!budget) return { n: Infinity, reason: null };
    if (!inActiveHours(triggerHours(trigger, budget.hours), this.now())) return { n: 0, reason: 'waits: outside active hours' };
    if (budget.usageGuard !== null && this.deps.usageAbove) {
      const key = usageKey(trigger);
      let above = budget.usage.get(key);
      if (!above) {
        above = this.deps.usageAbove({ profileId: trigger.draft.profileId, cwd: trigger.projectRoot }, budget.usageGuard).catch(() => null);
        budget.usage.set(key, above);
      }
      const reason = await above;
      // Kept past the pass: the queue asks whether a trigger's held item may start (`queuedHeld`).
      this.usageAbove.set(key, { reason, at: this.now() });
      if (reason) {
        if (!budget.told.has(key)) this.deps.log('info', `Triggers: “${trigger.name}” starts nothing new: ${reason} (usage guard ${budget.usageGuard}%)`);
        budget.told.add(key);
        return { n: 0, reason: `waits: usage above ${budget.usageGuard}%` };
      }
    }
    const counts = budget.cap === null ? { all: 0, shared: 0 } : this.capCounts();
    const free = capRoom(budget, counts, trigger.priority);
    if (budget.startsLeft < free) return { n: budget.startsLeft, reason: 'waits: day limit reached' };
    return { n: free, reason: capReason(budget, counts) };
  }

  /**
   * How many of a trigger's sessions are busy: working, waiting for you, or held in the queue. A pipeline run counts
   * once while it goes on (a step works, it waits for you or Push, or for a slot), whatever its steps do.
   */
  private busy(events: readonly TriggerEvent[]): number {
    return events.filter((e) => this.eventBusy(e) || (e.status === 'queued' && e.itemId && this.deps.queued(e.itemId)) || this.starting.has(e.id)).length;
  }

  /** Whether the session or run that works on a started event is busy. */
  private eventBusy(event: Pick<TriggerEvent, 'status' | 'runId' | 'sessionId'>): boolean {
    if (event.status !== 'started') return false;
    if (event.runId) {
      const state = this.deps.run(event.runId);
      return !!state && runIsBusy(state.run);
    }
    return !!event.sessionId && !!this.deps.sessionState(event.sessionId);
  }

  /**
   * An event is picked up: it starts now or waits for a slot. An issue gets `seshboard: working` and loses the trigger's
   * label (state labels on), and is assigned to you (Assign to me when picked up), in one `gh issue edit`. A pull
   * request to review gets `seshboard: working` and keeps the trigger's label, which says what to review again later.
   */
  private async pickUp(trigger: Trigger, event: TriggerEvent): Promise<void> {
    if (event.kind === 'pr' && trigger.source.kind === 'reviews') {
      await this.pickUpReview(trigger, event);
      return;
    }
    if (event.kind !== 'issue' || trigger.source.kind !== 'issues') return;
    const number = Number(event.fields.number);
    const labels = trigger.stateLabels.on;
    const names = stateLabelNames(trigger.stateLabels);
    const working = labels ? names.working : null;
    // An issue picked up again (labelled again after it failed) still has its last state label: that one comes off.
    const had = (event.fields.labels ?? '').split(',').map((l) => l.trim()).find((l) => Object.values(names).some((n) => n.toLowerCase() === l.toLowerCase()));
    const args = stateLabelEdit(number, working, labels ? (event.label ?? had ?? null) : null, { removeTrigger: labels ? trigger.source.label : null, assign: assignsOnPickUp(trigger) });
    if (args && (await this.edit(trigger, event, args)) && working) this.deps.store.setLabel(event.id, working);
    this.deps.notify([{ kind: 'pickedUp', triggerId: trigger.id, triggerName: trigger.name, projectRoot: trigger.projectRoot, projectName: this.deps.projectName(trigger.projectRoot), eventKind: 'issue', branch: null, ref: eventRef(event), title: event.title, sessionId: null, reason: null }]);
  }

  /** A pull request to review gets the working label, when state labels are on; the session start tells about it. */
  private async pickUpReview(trigger: Trigger, event: TriggerEvent): Promise<void> {
    if (!trigger.stateLabels.on) return;
    const names = stateLabelNames(trigger.stateLabels);
    // A pull request reviewed before still has its last state label: that one comes off.
    const had = (event.fields.labels ?? '').split(',').map((l) => l.trim()).find((l) => Object.values(names).some((n) => n.toLowerCase() === l.toLowerCase()));
    const args = stateLabelEdit(Number(event.fields.number), names.working, event.label ?? had ?? null, { pr: true });
    if (args && (await this.edit(trigger, event, args))) this.deps.store.setLabel(event.id, names.working);
  }

  /** One `gh issue edit` or `gh pr edit`, after making the state labels the repository lacks. False when it failed (said on the event). */
  private async edit(trigger: Trigger, event: TriggerEvent, args: string[]): Promise<boolean> {
    if (trigger.stateLabels.on && args.includes('--add-label') && !this.labelsReady.has(trigger.id)) {
      const made = await ensureStateLabels(this.deps.gh, trigger.projectRoot, stateLabelNames(trigger.stateLabels), stateLabelKeys(trigger.source.kind));
      if (!made.ok) {
        this.deps.log('warn', `Triggers: couldn't make the state labels for “${trigger.name}”: ${made.message}`);
        this.deps.store.setStatus(event.id, event.status, { reason: `Couldn't make the state labels: ${made.message}`, sessionId: event.sessionId, itemId: event.itemId });
        return false;
      }
      this.labelsReady.add(trigger.id);
    }
    const done = await editIssue(this.deps.gh, trigger.projectRoot, args);
    if (!done.ok) {
      const what = event.kind === 'pr' ? 'pull request' : 'issue';
      this.deps.log('warn', `Triggers: couldn't change ${what} ${event.fields.number} for “${trigger.name}”: ${done.message}`);
      this.deps.store.setStatus(event.id, event.status, { reason: `Couldn't change the ${what} on GitHub: ${done.message}`, sessionId: event.sessionId, itemId: event.itemId });
    }
    return done.ok;
  }

  /**
   * Starts one event: a new session with the filled prompt and what it read, or the queue when a limit holds it. One
   * that waited is looked at again first (`lookAgain`): one that no longer fits is skipped with why, one that fits
   * starts with what the item says now, and one gh couldn't answer about waits for the next pass (started by hand,
   * it starts as it is).
   */
  private async startOne(saved: Trigger, waiting: TriggerEvent, options: { lookAgain: boolean; byHand?: boolean; line?: boolean }): Promise<'started' | 'queued' | 'gone' | 'later' | 'failed' | void> {
    if (this.starting.has(waiting.id) || waiting.status !== 'waiting' || !this.mayStart(saved, !!options.byHand)) return;
    // The trigger as it is saved now: a prompt or an account changed since the caller read it is the one that starts.
    let trigger = this.deps.store.get(saved.id) ?? saved;
    const { store } = this.deps;
    this.starting.add(waiting.id);
    if (options.line) this.lineStarting.add(waiting.id);
    let event = waiting;
    /** The session was started: an error after it never counts as a failed start. */
    let launched = false;
    try {
      if (options.lookAgain) {
        const looked = await this.lookAgain(trigger, event);
        if (looked.kind === 'gone') {
          this.answered(event.id);
          await this.skipGone(trigger, event, looked.reason);
          return 'gone';
        }
        if (looked.kind === 'later') {
          // Only answers about the item count; offline or a rate limit leaves the count as it is.
          const times = (this.unanswered.get(event.id) ?? 0) + (looked.aboutItem ? 1 : 0);
          this.deps.log('warn', `Triggers: couldn't look at ${eventRef(event)} of “${trigger.name}” again (${times} in a row about it): ${looked.reason}${options.byHand ? '; starting it as it is' : times >= TRIGGER_LATER_TO_SKIP ? '; skipping it' : '; it keeps waiting'}`);
          if (!options.byHand) {
            if (times < TRIGGER_LATER_TO_SKIP) {
              if (times > 0) this.unanswered.set(event.id, times);
              return 'later';
            }
            this.answered(event.id);
            await this.skipGone(trigger, event, `couldn't look at it again: ${looked.reason}`);
            return 'gone';
          }
        } else event = looked.event;
        this.answered(event.id);
      }
      if (trigger.start.kind === 'pipeline') {
        const run = await this.startRun(trigger, trigger.start, event, !!options.byHand, () => (launched = true));
        return run === null ? undefined : run ? 'started' : 'later';
      }
      if ((trigger.draft.permissionMode as string) === 'bypassPermissions') throw new StartRefused('A trigger never bypasses permissions');
      const context = await this.context(trigger, event);
      // The look and the context awaited gh: switched off or deleted meanwhile, it keeps waiting (or is gone); changed
      // meanwhile, it starts as it is saved now.
      if (!this.mayStart(trigger, !!options.byHand)) return;
      trigger = this.deps.store.get(trigger.id) ?? trigger;
      if ((trigger.draft.permissionMode as string) === 'bypassPermissions') throw new StartRefused('A trigger never bypasses permissions');
      const prompt = triggerPrompt(trigger.prompt, event, context);
      const draft: LaterDraft = {
        cwd: trigger.projectRoot,
        prompt,
        model: trigger.draft.model,
        effort: trigger.draft.effort,
        permissionMode: trigger.draft.permissionMode,
        workspace: trigger.draft.workspace,
        baseRef: trigger.draft.baseRef,
        profileId: trigger.draft.profileId,
        // A review works on the pull request's code: a worktree from its latest commit, or checked out here.
        pullRequest: eventPullRequest(event),
        autoStart: false,
      };
      const hold = this.deps.hold(draft);
      if (hold) {
        const itemId = this.deps.queue(draft);
        store.setStatus(event.id, 'queued', { itemId, reason: hold.reason });
        store.setQueuedPrompt(event.id, prompt);
        this.deps.log('info', `Triggers: queued ${eventRef(event)} of “${trigger.name}”: ${hold.reason}`);
        return 'queued';
      }
      const title = triggerSessionTitle(event);
      const sessionId = await this.deps.start(draft, title);
      launched = true;
      const started = store.setStatus(event.id, 'started', { sessionId, startedAt: this.now() });
      if (started) this.linkSession(trigger, started, sessionId);
      this.deps.log('info', `Triggers: “${trigger.name}” started ${eventRef(event)} as ${sessionId}`);
      this.announce(trigger, event, title, sessionId);
      return 'started';
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // Its session started: what went wrong after is no reason to start another (`failedStarts` sees it if it fails).
      if (launched) {
        this.deps.log('warn', `Triggers: after starting ${eventRef(event)} of “${trigger.name}”: ${reason}`);
        return 'started';
      }
      await this.failStart(trigger, event, reason, lastingError(error));
      return 'failed';
    } finally {
      this.starting.delete(event.id);
      this.lineStarting.delete(event.id);
    }
  }

  /** gh answered about an event (it fits, or is gone): its unanswered looks start over. */
  private answered(eventId: string): void {
    this.unanswered.delete(eventId);
  }

  /**
   * Whether an event of the trigger may start now: the trigger is still there and runs (no switch off, not paused).
   * Started by hand, it only has to be there. Read from the store, since a switch or a delete may have come meanwhile.
   */
  private mayStart(trigger: Pick<Trigger, 'id'>, byHand: boolean): boolean {
    const current = this.deps.store.get(trigger.id);
    // Watch only starts nothing by itself, also what was on its way when it was saved.
    return !!current && (byHand || (this.runs(current) && !current.watchOnly));
  }

  /**
   * Reads an event's item again: whether it still fits the trigger (`fits`, with the event as it is now), no longer
   * does (`gone`, with why: also when gh says it isn't there any more), or gh couldn't say (`later`).
   */
  private async lookAgain(trigger: Trigger, event: TriggerEvent): Promise<{ kind: 'fits'; event: TriggerEvent } | { kind: 'gone'; reason: string } | { kind: 'later'; reason: string; aboutItem: boolean }> {
    const { store } = this.deps;
    const root = trigger.projectRoot;
    const login = async (who: string | null) => (who === '@me' ? await this.account(root).then((a) => (a.ok ? a.value.login : null)) : null);
    const fits = (found: ReturnType<typeof toEvent>) => ({ kind: 'fits' as const, event: store.refreshEvent(event.id, found) ?? event });
    // Deleted, transferred or renamed: asking again won't bring it back.
    // Offline, gh missing or signed out, or a rate limit says nothing about the item: it never counts towards skipping it.
    const unanswered = (failure: { message: string; rateLimited: boolean; notFound?: boolean; unreachable?: boolean }) => {
      // A rate limit here too means no more look-ups in this pass (`lookUp`): they would only meet it.
      if (failure.rateLimited) this.rateLimited = true;
      return failure.notFound ? { kind: 'gone' as const, reason: 'No longer on GitHub' } : { kind: 'later' as const, reason: failure.message, aboutItem: !failure.rateLimited && !failure.unreachable };
    };
    if (event.kind === 'issue' && trigger.source.kind === 'issues') {
      const issue = await readIssueNow(this.deps.gh, root, Number(event.fields.number));
      if (!issue.ok) return unanswered(issue);
      const reason = issueGone(trigger, event, issue.value, await login(trigger.source.assignee));
      return reason ? { kind: 'gone', reason } : fits(toEvent(trigger, issue.value));
    }
    if (event.kind === 'pr' && trigger.source.kind === 'reviews') {
      const pr = await readPullRequestNow(this.deps.gh, root, Number(event.fields.number));
      if (!pr.ok) return unanswered(pr);
      const reason = prGone(trigger, event, pr.value, await login(trigger.source.reviewer));
      return reason ? { kind: 'gone', reason } : fits(toEvent(trigger, pr.value));
    }
    if (event.kind === 'ci' && event.fields.branch && event.fields.workflow) {
      const latest = await readLatestRun(this.deps.gh, root, event.fields.branch, event.fields.workflow);
      if (!latest.ok) return unanswered(latest);
      const reason = runGone(event, latest.value);
      if (reason) return { kind: 'gone', reason };
      // The same failure (or a re-run that failed again): its run as it is now, for the log.
      return latest.value && latest.value.headSha === event.fields.sha ? fits(toEvent(trigger, latest.value, event.fields.branch)) : { kind: 'fits', event };
    }
    return { kind: 'fits', event };
  }

  /** An event that no longer fits is skipped with why, and the state label Seshboard put on its item comes off. */
  private async skipGone(trigger: Trigger, event: TriggerEvent, reason: string): Promise<void> {
    this.deps.log('info', `Triggers: skipped ${eventRef(event)} of “${trigger.name}”: ${reason}`);
    const skipped = this.deps.store.setStatus(event.id, 'skipped', { reason });
    if (!skipped?.label || !trigger.stateLabels.on || event.kind === 'ci') return;
    const args = stateLabelEdit(Number(event.fields.number), null, skipped.label, { pr: event.kind === 'pr' });
    if (args && (await this.edit(trigger, skipped, args))) this.deps.store.setLabel(event.id, null);
  }

  /**
   * Fails the started events whose session failed before Claude Code started (its worktree couldn't be made), as a
   * start that throws fails: the reason shows on the event, its state label comes off, and the next check tries again.
   */
  private async failedStarts(): Promise<void> {
    const { store, startFailure } = this.deps;
    if (!startFailure) return;
    for (const trigger of store.list()) {
      for (const { event } of store.eventsOf(trigger.id)) {
        if (event.status !== 'started' || !event.sessionId || event.runId) continue;
        const reason = startFailure(event.sessionId);
        if (!reason) continue;
        await this.failStart(trigger, event, reason);
      }
    }
  }

  /**
   * A start that failed: its worktree couldn't be made, Claude Code didn't start, or the start threw. Nothing is wrong
   * with the item, and the cause is often gone a minute later (another git held a lock file, git ran out of time), so it
   * isn't skipped: it fails with the reason and the trigger's next check tries again, `TRIGGER_START_TRIES` starts in
   * all. After that it stays failed until Start anyway. Its state label comes off meanwhile.
   */
  private async failStart(trigger: Trigger, event: TriggerEvent, reason: string, lasting = false): Promise<void> {
    const { store } = this.deps;
    // A lasting error uses up the tries at once: the same answer three times only flips the state label.
    const tried = (store.event(event.id)?.event.startTries ?? event.startTries) + 1;
    const tries = lasting ? Math.max(tried, TRIGGER_START_TRIES) : tried;
    store.setStartTries(event.id, tries);
    this.failedThisPass.add(event.id);
    const again = tries < TRIGGER_START_TRIES;
    this.deps.log('warn', `Triggers: couldn't start ${eventRef(event)} of “${trigger.name}” (try ${tries} of ${TRIGGER_START_TRIES}${again ? ', tries again at the next check' : ', giving up'}): ${reason}`);
    const failed = store.setStatus(event.id, 'failed', { reason: again ? `couldn't start, tries again at the next check (${tries} of ${TRIGGER_START_TRIES}): ${reason}` : lasting ? `couldn't start: ${reason}` : `couldn't start after ${tries} tries: ${reason}` });
    if (failed) await this.moveLabel(trigger, failed, 'gone');
  }

  /**
   * Starts a pipeline run for an event: the trigger's prompt, filled in, is its task, and what it read about the event
   * goes to the first step as context. A pipeline that no longer fits pauses the trigger; the event keeps waiting.
   * Null when the trigger was switched off or deleted while the context was read: nothing started.
   */
  private async startRun(trigger: Trigger, start: Extract<Trigger['start'], { kind: 'pipeline' }>, event: TriggerEvent, byHand: boolean, launched: () => void = () => {}): Promise<boolean | null> {
    if (this.pipelineGone(trigger)) {
      this.deps.changed();
      return false;
    }
    const task = fillTriggerPrompt(trigger.prompt, event).trim();
    const context = triggerContextBlock(event, await this.context(trigger, event));
    if (!this.mayStart(trigger, byHand)) return null;
    const title = triggerSessionTitle(event);
    const runId = await this.deps.startRun({ pipelineId: start.pipelineId, projectRoot: trigger.projectRoot, profileId: trigger.draft.profileId, task, title, context, unattended: start.unattended, autoPush: start.autoPush });
    launched();
    const started = this.deps.store.setStatus(event.id, 'started', { runId, startedAt: this.now() });
    // The run row is the parent: it gets the bolt, and the header's line with the link to the run or issue.
    if (started) this.linkSession(trigger, started, runId);
    this.deps.log('info', `Triggers: “${trigger.name}” started ${eventRef(event)} as the run ${runId}`);
    this.announce(trigger, event, title, runId);
    return true;
  }

  /** Tells about a CI or review session that started, now or from the queue. An issue was told about when it was picked up. */
  private announce(trigger: Trigger, event: TriggerEvent, title: string, sessionId: string): void {
    if (event.kind === 'issue') return;
    this.deps.notify([{ kind: 'started', triggerId: trigger.id, triggerName: trigger.name, projectRoot: trigger.projectRoot, projectName: this.deps.projectName(trigger.projectRoot), eventKind: event.kind, branch: event.fields.branch ?? null, ref: eventRef(event), title, sessionId, reason: null }]);
  }

  /** What the session gets to read: the issue's or pull request's text and comments, or the end of the failed jobs' log. */
  private async context(trigger: Trigger, event: TriggerEvent): Promise<TriggerContext> {
    if (event.kind === 'ci') return { log: event.fields.run ? await readFailedLog(this.deps.gh, trigger.projectRoot, event.fields.run) : null };
    if (event.kind === 'pr') {
      // Not cached: a re-review reads the reviews and comments as they are now.
      const pr = await readPullRequest(this.deps.gh, trigger.projectRoot, Number(event.fields.number));
      if (pr.ok) return pr.value;
      return { body: this.deps.store.event(event.id)?.context ?? null };
    }
    const issue = await readIssue(this.reads_gh, trigger.projectRoot, Number(event.fields.number));
    if (issue.ok) return { body: issue.value.body, comments: issue.value.comments };
    return { body: this.deps.store.event(event.id)?.context ?? null };
  }

  private linkSession(trigger: Trigger | null, event: TriggerEvent, sessionId: string): void {
    this.deps.store.addSession({ sessionId, triggerId: event.triggerId, eventId: event.id, triggerName: trigger?.name ?? '', kind: event.kind, ref: eventRef(event), url: event.url, at: this.now() });
  }

  /** Where the work on an event is now, for its state label. */
  private workState(event: TriggerEvent): TriggerWorkState | null {
    if (event.status === 'waiting' || event.status === 'queued') return 'waiting';
    if (event.status === 'started' && event.runId) {
      // A deleted run leaves the label as it is: deleting it by hand releases it (`released`).
      const state = this.deps.run(event.runId);
      if (!state) return null;
      // A review works on the pull request's own branch: that pull request is not one the work opened.
      if (event.kind === 'pr') return runWorkState({ ...state.run, pr: null });
      const work = runWorkState(state.run);
      // A step that opened a pull request itself counts too.
      if (work !== 'prOpen' && state.steps.some((step) => step.sessionId && this.deps.sessionPr(step.sessionId))) return 'prOpen';
      return work;
    }
    if (event.status !== 'started' || !event.sessionId) return null;
    if (event.kind !== 'pr' && this.deps.sessionPr(event.sessionId)) return 'prOpen';
    const state = this.deps.sessionState(event.sessionId);
    if (state === 'waiting') return 'needsYou';
    if (state === 'working') return 'working';
    const outcome = this.outcomes.get(event.sessionId);
    return outcome === 'error' ? 'error' : outcome === 'stopped' ? 'stopped' : 'idle';
  }

  /** Keeps each issue's or pull request's state label where its work is, for triggers with state labels on. */
  private async syncLabels(): Promise<void> {
    for (const trigger of this.deps.store.list()) {
      if (!trigger.stateLabels.on || !hasStateLabels(trigger.source.kind)) continue;
      const prOpen = stateLabelNames(trigger.stateLabels).prOpen.toLowerCase();
      for (const { event } of this.deps.store.eventsOf(trigger.id)) {
        // Once a pull request is open, the issue's work is done here; a label changed by hand stays. A review's label
        // follows its session: you can go on in it.
        if (event.kind === 'ci' || !event.label || (event.kind === 'issue' && event.label.toLowerCase() === prOpen)) continue;
        const state = this.workState(event);
        if (state) await this.moveLabel(trigger, event, state);
      }
    }
  }

  /** Moves an issue's or pull request's state label to `state`'s, when it is a change from the one Seshboard put there last. */
  private async moveLabel(trigger: Trigger, event: TriggerEvent, state: TriggerWorkState): Promise<void> {
    if (!trigger.stateLabels.on || event.kind === 'ci' || !event.label) return;
    const key = nextStateLabel(state, trigger.source.kind);
    if (!key) return;
    const next = stateLabelNames(trigger.stateLabels)[key];
    const args = stateLabelEdit(Number(event.fields.number), next, event.label, { pr: event.kind === 'pr' });
    if (!args) return;
    if (await this.edit(trigger, event, args)) {
      this.deps.store.setLabel(event.id, next);
      this.deps.log('info', `Triggers: ${event.kind === 'pr' ? 'pull request' : 'issue'} ${event.fields.number} is now “${next}”`);
    }
  }

  /**
   * Takes the state label off the issues and pull requests whose work ended by hand, when it still says working or needs input (a pull
   * request open or a failure stays). With an assignee alone the issue would match again without it, so it is marked
   * `released`: it doesn't start again while it stays in the answer.
   */
  private async releaseLabels(): Promise<void> {
    const ids = [...this.releasing];
    this.releasing.clear();
    for (const id of ids) {
      const event = this.deps.store.event(id)?.event;
      const trigger = event ? this.deps.store.get(event.triggerId) : null;
      if (!event || !trigger || !event.label || !trigger.stateLabels.on || !hasStateLabels(trigger.source.kind)) continue;
      const names = stateLabelNames(trigger.stateLabels);
      if (![names.working, names.needsInput].some((name) => name.toLowerCase() === event.label!.toLowerCase())) continue;
      const args = stateLabelEdit(Number(event.fields.number), null, event.label, { pr: event.kind === 'pr' });
      if (!args || !(await this.edit(trigger, event, args))) continue;
      this.deps.store.setLabel(event.id, null);
      if (trigger.source.kind === 'reviews' || (trigger.source.kind === 'issues' && !trigger.source.label)) this.deps.store.setSeen(trigger.id, event.key, 'released');
      this.deps.log('info', `Triggers: took “${event.label}” off ${event.kind === 'pr' ? 'pull request' : 'issue'} ${event.fields.number}; its work ended`);
    }
  }

  /**
   * Who has each issue a session works on: one assigned to someone else while its session works goes on, and its
   * header says who has it now. Issues no longer in the answer (assigned away from you) are read one by one.
   */
  private async followAssignees(trigger: Trigger, listed: readonly IssueItem[]): Promise<void> {
    const active = this.deps.store.eventsOf(trigger.id).map((s) => s.event).filter((e) => e.kind === 'issue' && this.eventBusy(e));
    if (!active.length) return;
    const account = await this.account(trigger.projectRoot);
    const me = account.ok ? account.value.login : null;
    if (!me) return;
    for (const event of active) {
      const number = Number(event.fields.number);
      let assignees = listed.find((i) => i.number === number)?.assignees.map((a) => a.login) ?? null;
      if (!assignees) {
        const issue = await readIssue(this.reads_gh, trigger.projectRoot, number);
        if (!issue.ok) continue;
        assignees = issue.value.assignees;
      }
      const atPickUp = (event.fields.assignees ?? '').split(',').map((a) => a.trim()).filter(Boolean);
      const mine = assignees.some((a) => a.toLowerCase() === me.toLowerCase());
      const same = assignees.length === atPickUp.length && assignees.every((a) => atPickUp.includes(a));
      const now = assignees.length && !mine && !same ? assignees[0]! : null;
      if (now !== event.reassignedTo) this.deps.store.setReassigned(event.id, now);
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
