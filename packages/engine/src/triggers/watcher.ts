import {
  assignsOnPickUp,
  blockingStateLabel,
  eventKey,
  changedAt,
  effectiveMaxAtOnce,
  inActiveHours,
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
  slots,
  stateLabelEdit,
  stateLabelKeys,
  stateLabelNames,
  TRIGGER_FAILURES_TO_PAUSE,
  TRIGGER_RATE_LIMIT_MS,
  triggerContextBlock,
  triggerDue,
  triggerPrompt,
  triggerSessionTitle,
  waitingFullReason,
  type IssueItem,
  type LaterDraft,
  type NewEvents,
  type Pipeline,
  type PipelineRunState,
  type PrItem,
  type SourceItem,
  type Trigger,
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
   * Triggers settings' usage guard: why the account a trigger starts with is above `percent` of its 5-hour or weekly
   * limit (a few words), or null when it isn't or nobody knows.
   */
  usageAbove?(target: { profileId: string | null; cwd: string }, percent: number): Promise<string | null>;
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
  log(level: 'info' | 'warn', message: string): void;
  now?(): number;
}

/** What the limits over all triggers leave in a pass (Triggers settings). */
interface Budget {
  /** Slots left under the cap across all triggers. */
  free: number;
  /** The cap across all triggers; null: none. */
  cap: number | null;
  /** Starts left today. */
  startsLeft: number;
  inHours: boolean;
  usageGuard: number | null;
  /** Each account's usage guard answer, asked once a pass. */
  usage: Map<string, Promise<string | null>>;
  /** Accounts whose guard was logged in this pass. */
  told: Set<string>;
}

/** Whose usage guard answer it is: the trigger's profile and project (a project may have its own profile). */
const usageKey = (trigger: Pick<Trigger, 'draft' | 'projectRoot'>) => `${trigger.draft.profileId ?? ''}\u0000${trigger.projectRoot}`;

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
 * tick (at least once a minute, on wake and when the clock jumps) calls `check`, which reads the sources of the
 * triggers that are due through gh, records what is new, starts what fits under each trigger's `maxAtOnce` (through
 * the same path as a schedule run, so the focus limit and usage limits hold it in the queue), and keeps the state
 * label on each issue in step with its session.
 *
 * The first check of a new or resumed trigger marks what is there as seen and starts nothing. A rate limit stops a
 * trigger's checks for an hour; five other failures in a row pause it, with the reason. Nothing is written to GitHub
 * but state labels and Assign to me when picked up, and only when they are on.
 */
export class TriggerWatcher {
  private running: Promise<void> | null = null;
  private again = false;
  private closed = false;
  /** Checks asked for by hand (Check now), done at the next pass whether due or not. */
  private readonly forced = new Set<string>();
  /** Events found by the last check of each trigger: picked up (labels, a notification) when they get a slot or wait. */
  private readonly fresh = new Set<string>();
  /** Events a check recorded in this pass: what gh said a moment ago, so they start without a look again. */
  private readonly foundNow = new Set<string>();
  /** How the last turn of each triggered session ended, for its state label. */
  private readonly outcomes = new Map<string, 'clean' | 'error' | 'stopped'>();
  /** Triggers whose state labels the repository has (made this run). */
  private readonly labelsReady = new Set<string>();
  /** Events whose work ended by hand (the session archived or deleted, the queued item removed): their state label comes off. */
  private readonly releasing = new Set<string>();
  /** Events being started, so each starts once. */
  private readonly starting = new Set<string>();
  /** Waiting events whose last looks again gh left unanswered for a reason about the item: how many in a row. */
  private readonly unanswered = new Map<string, number>();
  /** Waiting events whose last look again went unanswered, for any reason (offline too): they keep no room. */
  private readonly lastUnanswered = new Set<string>();
  /**
   * Events gh couldn't look at again in this pass: they keep waiting, and the next in line gets their slot. Asked once
   * a pass, so a trigger without a waiting list (advanced twice a pass) doesn't count two in a row at once.
   */
  private readonly passedOver = new Set<string>();
  /** What the limits over all triggers leave for this pass; null outside a pass (no caps). */
  private budget: Budget | null = null;
  /** The last usage guard answer per account (`usageKey`): above it (with why) or null, and when it came. */
  private readonly usageAbove = new Map<string, { reason: string | null; at: number }>();
  /** Accounts whose usage guard is being asked for the queue (`queuedHeld`), so it is asked once at a time. */
  private readonly usageAsking = new Set<string>();
  /** gh's answers to reads, for a minute (Check now asks again). */
  private readonly reads = new Map<string, { at: number; result: Awaited<ReturnType<GhRun>> }>();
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

  /** Whether a trigger runs now: it isn't paused, and neither all triggers nor its project's are off. */
  runs(trigger: Pick<Trigger, 'paused' | 'projectRoot'>): boolean {
    return !trigger.paused && this.offBy(trigger) === null;
  }

  /** Which higher switch keeps a trigger from running: all triggers, its project's, or none. */
  offBy(trigger: Pick<Trigger, 'projectRoot'>): 'all' | 'project' | null {
    const automation = this.deps.automation;
    if (!automation) return null;
    if (!automation.globalSwitch().on) return 'all';
    return automation.projectSwitch(trigger.projectRoot).on ? null : 'project';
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
    const trigger = this.deps.store.get(id);
    if (trigger) {
      for (const key of [...this.reads.keys()]) if (key.startsWith(`${trigger.projectRoot}\u0000`)) this.reads.delete(key);
      this.forced.add(id);
    }
    return this.check();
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
    if (!this.deps.store.eventOfSession(sessionId)) return;
    this.outcomes.set(sessionId, outcome.stopped ? 'stopped' : outcome.ok ? 'clean' : 'error');
    this.nudge();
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
   * Whether a trigger's item held in the queue must stay held: its trigger is off (any switch), it is outside active
   * hours, or its account is above the usage guard. The guard's answer is asked again once it is older than a minute
   * (the queue's next look uses it); until there is one (after a restart), the item stays held rather than start on a
   * guess. It starts by itself once it may; Start by hand still starts it. False for an item that isn't a trigger's.
   */
  queuedHeld(itemId: string): boolean {
    const stored = this.deps.store.eventOfItem(itemId);
    const trigger = stored ? this.deps.store.get(stored.event.triggerId) : null;
    if (!stored || !trigger || stored.event.status !== 'queued') return false;
    if (!this.runs(trigger)) return true;
    const settings = this.settings();
    if (!inActiveHours(settings.activeHours, this.now())) return true;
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
    // Start anyway goes past why it was skipped; Start now on a waiting one looks at it again first.
    const anyway = stored.event.status === 'skipped' || stored.event.status === 'replaced';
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

  private async pass(): Promise<void> {
    const now = this.now();
    const before = this.snapshot();
    this.endTimedOff(now);
    // First, so a check in this pass already knows which state labels Seshboard took off.
    await this.releaseLabels();
    await this.failedStarts();
    const budget = this.makeBudget(now);
    this.budget = budget;
    this.passedOver.clear();
    this.foundNow.clear();
    for (const listed of this.deps.store.list()) {
      const forced = this.forced.delete(listed.id);
      // Read again: a check before it awaited gh, and a switch or a resume meanwhile may have changed it.
      const trigger = this.deps.store.get(listed.id);
      if (!trigger) continue;
      // Off (all triggers, its project's, or its own): no checks, no gh calls.
      if (!this.runs(trigger) || this.pipelineGone(trigger)) continue;
      // Outside active hours only Check now looks (what it finds waits for the window).
      if (!forced && (!budget.inHours || !triggerDue(trigger, now))) continue;
      await this.checkOne(trigger);
      // Without a waiting list, what got a slot starts now, before another trigger's line can take the slot. Read
      // again: the check awaited gh, and the trigger may have been switched off or deleted meanwhile.
      const checked = this.deps.store.get(trigger.id);
      if (checked?.waiting === 'none' && this.runs(checked)) await this.advance(checked);
    }
    for (const listed of this.deps.store.list()) {
      const trigger = this.deps.store.get(listed.id);
      // Off: nothing starts; what waits stays as it is.
      if (trigger && this.runs(trigger)) await this.advance(trigger);
    }
    this.budget = null;
    // What gh said is only fresh in this pass: one that waits now (its trigger went off meanwhile) is looked at again.
    this.foundNow.clear();
    await this.syncLabels();
    // After the labels: a review's pull request says reviewed before its session's Done takes the working label off.
    this.finishDone();
    if (this.snapshot() !== before) this.deps.changed();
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

  /** Reads a trigger's source and records what is new; a failure is counted, and five pause it. */
  private async checkOne(trigger: Trigger): Promise<void> {
    const { store } = this.deps;
    const at = this.now();
    if (!this.deps.folderExists(trigger.projectRoot)) {
      this.pause(trigger, 'Folder not found');
      return;
    }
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
    const found = read.value;
    // A key whose event still waits, is held in the queue, or works never starts again: it stays seen as it is.
    const inProgress = (key: string) => {
      const existing = store.eventByKey(trigger.id, key)?.event;
      return !!existing && (existing.status === 'waiting' || existing.status === 'queued' || this.starting.has(existing.id) || this.eventBusy(existing));
    };
    found.events = found.events.filter((e) => !inProgress(e.key));
    found.skipped = found.skipped.filter((e) => !inProgress(e.key));
    if (full) {
      // Only both ends of a long list were read: what is in its middle stays seen, so it isn't new when it shows again.
      for (const [key, state] of Object.entries(store.seen(trigger.id))) if (!(key in found.seen)) found.seen[key] = state;
    }
    // No waiting list: only what gets a slot now is recorded (as seen, and waiting for the start that follows in this
    // pass). With a list that a limit over all triggers holds back (not its own `maxAtOnce`), what doesn't fit in the
    // list either is never skipped. Either way the rest isn't marked as seen, so the next check finds it again if it
    // still matches, oldest first.
    const room = await this.room(trigger);
    if (room !== null) {
      const left = found.events.splice(room);
      for (const event of left) delete found.seen[event.key];
      if (left.length) this.deps.log('info', `Triggers: “${trigger.name}” left ${left.length} for its next check (no room)`);
    }
    for (const skip of found.skipped) store.addEvent(trigger.id, skip, 'skipped', skip.reason);
    // A millisecond apart, so events of one check keep their order (oldest first) in the line for a slot.
    found.events.forEach((event, i) => {
      const id = store.addEvent(trigger.id, event, 'waiting', null, at + i).id;
      this.fresh.add(id);
      this.foundNow.add(id);
    });
    store.checked(trigger.id, { at, seen: found.seen });
    if (found.events.length || found.skipped.length) this.deps.log('info', `Triggers: “${trigger.name}” found ${found.events.length} new, skipped ${found.skipped.length}`);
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
      for (const [key, state] of Object.entries(seedSeen(trigger, meanwhile, branch))) if (!(key in seen)) seen[key] = state;
    }
    let list = items;
    if ((trigger.source.kind === 'issues' || trigger.source.kind === 'reviews') && trigger.source.collaboratorsOnly) {
      // Only items that may start are looked up: gh's lists don't say who opened them, to the repository.
      const listed = items as Array<IssueItem | PrItem>;
      const candidates = listed.filter((i) => seen[eventKey(trigger.source, i)] !== 'match' && seen[eventKey(trigger.source, i)] !== 'released' && !blockingStateLabel(trigger, i));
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
      const prs = await readReviewRequests(this.reads_gh, root, trigger.source);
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
    const result = await this.deps.gh(args, cwd, timeout);
    if (result.code === 0 && !result.missing) this.reads.set(key, { at: this.now(), result });
    return result;
  };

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

  private failed(trigger: Trigger, failure: { message: string; rateLimited: boolean }, at: number): void {
    if (failure.rateLimited) {
      this.deps.store.blocked(trigger.id, at, at + TRIGGER_RATE_LIMIT_MS, failure.message);
      this.deps.log('warn', `Triggers: “${trigger.name}” was rate limited; no checks for an hour`);
      return;
    }
    const after = this.deps.store.checked(trigger.id, { at, error: failure.message });
    this.deps.log('warn', `Triggers: “${trigger.name}” couldn't check (${after?.failures ?? '?'} in a row): ${failure.message}`);
    if (after && after.failures >= TRIGGER_FAILURES_TO_PAUSE) this.pause(after, failure.message, `${after.failures} failed checks in a row: ${failure.message}`);
  }

  /** Pauses a trigger with the reason its card shows; the notification may say more (`told`). */
  private pause(trigger: Trigger, reason: string, told = reason): void {
    this.deps.store.setPaused(trigger.id, true, reason);
    this.deps.log('warn', `Triggers: paused “${trigger.name}”: ${told}`);
    this.deps.notify([{ kind: 'paused', triggerId: trigger.id, triggerName: trigger.name, projectRoot: trigger.projectRoot, projectName: this.deps.projectName(trigger.projectRoot), eventKind: null, branch: null, ref: null, title: null, sessionId: null, reason: told }]);
  }

  /**
   * Starts what fits under `maxAtOnce`, lets the next wait, skips past `maxWaiting`, and picks up what is new. A start
   * its look skipped frees its slot for the next in line, in the same pass.
   */
  private async advance(trigger: Trigger): Promise<void> {
    for (let round = 0; round < 100; round++) if (!(await this.advanceOnce(trigger))) return;
  }

  /**
   * How many of a check's new events may be recorded, or null for all of them. Without a waiting list: what can start
   * now, after what already waits. With one that a limit over all triggers holds back: what can start now plus the
   * room left in the list. With one whose own `maxAtOnce` is full: all (the list skips past `maxWaiting`, as before).
   */
  private async room(trigger: Trigger): Promise<number | null> {
    const events = this.deps.store.eventsOf(trigger.id).map((s) => s.event);
    // One gh couldn't look at again keeps no room: it may never start, and what is new would never be recorded.
    const waiting = events.filter((e) => e.status === 'waiting' && !this.lastUnanswered.has(e.id)).length;
    const { own, give } = await this.slotsNow(trigger, events);
    if (trigger.waiting === 'none') return Math.max(0, give - waiting);
    if (give >= own) return null;
    return Math.max(0, give + trigger.maxWaiting - waiting);
  }

  /**
   * A trigger's free slots under its own `maxAtOnce` (`own`), how many of them the limits over all triggers give it
   * now (`give`), and why they give fewer (`reason`, for the events that wait).
   */
  private async slotsNow(trigger: Trigger, events: readonly TriggerEvent[]): Promise<{ own: number; give: number; reason: string | null }> {
    const own = Math.max(0, effectiveMaxAtOnce(trigger) - this.busy(events));
    if (own === 0) return { own, give: 0, reason: null };
    const allowed = await this.allowance(trigger);
    return allowed.n >= own ? { own, give: own, reason: null } : { own, give: allowed.n, reason: allowed.reason };
  }

  /**
   * What the limits over all triggers leave at the start of a pass: slots under the cap across triggers (what any
   * trigger keeps busy counts, also a paused one's), starts left today, and whether it is inside active hours.
   */
  private makeBudget(now: number): Budget {
    const settings = this.settings();
    const { store } = this.deps;
    let free = Infinity;
    if (settings.maxAtOnce !== null) {
      const busy = store.list().reduce((sum, t) => sum + this.busy(store.eventsOf(t.id).map((s) => s.event)), 0);
      free = Math.max(0, settings.maxAtOnce - busy);
    }
    let startsLeft = Infinity;
    if (settings.maxStartsPerDay !== null) {
      // Held in the queue today counts as started: it took its place today. One held since an earlier day counts on
      // the day it starts, as a started session, not on every day it waits.
      const dayStart = localDayStart(now);
      const held = store.events().filter((e) => e.status === 'queued' && e.itemId && this.deps.queued(e.itemId) && (this.deps.queuedAt?.(e.itemId) ?? now) >= dayStart).length;
      startsLeft = Math.max(0, settings.maxStartsPerDay - store.startsSince(dayStart) - held);
    }
    return { free, cap: settings.maxAtOnce, startsLeft, inHours: inActiveHours(settings.activeHours, now), usageGuard: settings.usageGuardPercent, usage: new Map(), told: new Set() };
  }

  /**
   * How many more a trigger may start in this pass under the limits over all triggers: none outside active hours or
   * above the usage guard of its account, else what the cap across triggers and the starts per day leave.
   */
  private async allowance(trigger: Trigger): Promise<{ n: number; reason: string | null }> {
    const budget = this.budget;
    if (!budget) return { n: Infinity, reason: null };
    if (!budget.inHours) return { n: 0, reason: 'waits: outside active hours' };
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
    if (budget.startsLeft < budget.free) return { n: budget.startsLeft, reason: 'waits: day limit reached' };
    return { n: budget.free, reason: `waits: ${budget.cap} at once across all triggers` };
  }

  /**
   * One round of `advance`; true when a start was skipped by its look, or gh couldn't answer it (`passedOver`), so the
   * line moves on.
   */
  private async advanceOnce(trigger: Trigger): Promise<boolean> {
    const { passedOver } = this;
    const { store } = this.deps;
    const events = store.eventsOf(trigger.id).map((s) => s.event);
    const line = events.filter((e) => e.status === 'waiting' && !this.starting.has(e.id) && !passedOver.has(e.id));
    if (!line.length) return false;
    // The limits over all triggers can leave fewer slots than its own `maxAtOnce` does: the rest waits, never skipped
    // (only a full `maxAtOnce` of its own skips past `maxWaiting`). Without a waiting list nothing is skipped for want
    // of room either: what waits there was recorded with a slot (or under a waiting list before).
    const atOnce = effectiveMaxAtOnce(trigger);
    const { own, give, reason } = await this.slotsNow(trigger, events);
    const heldBack = give < own;
    const plan = slots(trigger.waiting === 'none' || heldBack ? { ...trigger, maxWaiting: Number.MAX_SAFE_INTEGER } : trigger, atOnce - give, line);
    // Why what doesn't start waits, when a limit over all triggers is why; the reason goes once that limit lets go.
    for (const event of plan.wait) {
      const why = heldBack ? reason : null;
      if (event.reason !== why && (why !== null || event.reason?.startsWith('waits:'))) store.setStatus(event.id, 'waiting', { reason: why });
    }
    for (const event of plan.replaced) {
      store.setStatus(event.id, 'replaced', { reason: `a newer failure of ${event.fields.workflow || 'the workflow'} took its place` });
      this.fresh.delete(event.id);
    }
    for (const event of plan.skip) {
      store.setStatus(event.id, 'skipped', { reason: waitingFullReason(trigger.maxWaiting) });
      this.fresh.delete(event.id);
    }
    // Found by a check in this pass: what gh said a moment ago, so no need to ask again before it starts.
    const justFound = new Set(plan.start.filter((e) => this.foundNow.has(e.id)).map((e) => e.id));
    for (const event of [...plan.start, ...plan.wait]) {
      if (!this.fresh.has(event.id)) continue;
      // Each pick up awaits gh: the trigger deleted or switched off meanwhile, nothing more is labelled or assigned; an
      // event gone by itself leaves the rest to go on.
      if (!this.mayStart(trigger, false)) break;
      const current = store.event(event.id)?.event;
      this.fresh.delete(event.id);
      if (!current) continue;
      await this.pickUp(trigger, current);
    }
    let gone = false;
    for (const event of plan.start) {
      // Gone with its trigger meanwhile (deleted): nothing starts, not even from what it said before.
      const current = store.event(event.id)?.event;
      if (!current) continue;
      const result = await this.startOne(trigger, current, { lookAgain: !justFound.has(event.id) });
      if (result === 'gone') gone = true;
      if (result === 'later') {
        passedOver.add(event.id);
        gone = true;
      }
      if ((result === 'started' || result === 'queued') && this.budget) {
        this.budget.free--;
        this.budget.startsLeft--;
      }
    }
    return gone;
  }

  /**
   * How many of a trigger's sessions are busy: working, waiting for you, or held in the queue. A pipeline run counts
   * once while it goes on (a step works, it waits for you or Push, or for a slot), whatever its steps do.
   */
  private busy(events: readonly TriggerEvent[]): number {
    return events.filter((e) => this.eventBusy(e) || (e.status === 'queued' && e.itemId && this.deps.queued(e.itemId)) || this.starting.has(e.id)).length;
  }

  /** Whether the session or run that works on a started event is busy. */
  private eventBusy(event: TriggerEvent): boolean {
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
  private async startOne(trigger: Trigger, waiting: TriggerEvent, options: { lookAgain: boolean; byHand?: boolean }): Promise<'started' | 'queued' | 'gone' | 'later' | 'failed' | void> {
    if (this.starting.has(waiting.id) || waiting.status !== 'waiting' || !this.mayStart(trigger, !!options.byHand)) return;
    const { store } = this.deps;
    this.starting.add(waiting.id);
    let event = waiting;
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
            this.lastUnanswered.add(event.id);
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
        const run = await this.startRun(trigger, trigger.start, event, !!options.byHand);
        return run === null ? undefined : run ? 'started' : 'later';
      }
      if ((trigger.draft.permissionMode as string) === 'bypassPermissions') throw new Error('A trigger never bypasses permissions');
      const prompt = triggerPrompt(trigger.prompt, event, await this.context(trigger, event));
      // The look and the context awaited gh: switched off or deleted meanwhile, it keeps waiting (or is gone).
      if (!this.mayStart(trigger, !!options.byHand)) return;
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
      const started = store.setStatus(event.id, 'started', { sessionId, startedAt: this.now() });
      if (started) this.linkSession(trigger, started, sessionId);
      this.deps.log('info', `Triggers: “${trigger.name}” started ${eventRef(event)} as ${sessionId}`);
      this.announce(trigger, event, title, sessionId);
      return 'started';
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.deps.log('warn', `Triggers: couldn't start ${eventRef(event)} of “${trigger.name}”: ${reason}`);
      const skipped = store.setStatus(event.id, 'skipped', { reason: `couldn't start: ${reason}` });
      if (skipped) await this.moveLabel(trigger, skipped, 'gone');
      return 'failed';
    } finally {
      this.starting.delete(event.id);
    }
  }

  /** gh answered about an event (it fits, or is gone): its unanswered looks start over. */
  private answered(eventId: string): void {
    this.unanswered.delete(eventId);
    this.lastUnanswered.delete(eventId);
  }

  /**
   * Whether an event of the trigger may start now: the trigger is still there and runs (no switch off, not paused).
   * Started by hand, it only has to be there. Read from the store, since a switch or a delete may have come meanwhile.
   */
  private mayStart(trigger: Pick<Trigger, 'id'>, byHand: boolean): boolean {
    const current = this.deps.store.get(trigger.id);
    return !!current && (byHand || this.runs(current));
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
    const unanswered = (failure: { message: string; rateLimited: boolean; notFound?: boolean; unreachable?: boolean }) =>
      failure.notFound ? { kind: 'gone' as const, reason: 'No longer on GitHub' } : { kind: 'later' as const, reason: failure.message, aboutItem: !failure.rateLimited && !failure.unreachable };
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
    this.fresh.delete(event.id);
    if (!skipped?.label || !trigger.stateLabels.on || event.kind === 'ci') return;
    const args = stateLabelEdit(Number(event.fields.number), null, skipped.label, { pr: event.kind === 'pr' });
    if (args && (await this.edit(trigger, skipped, args))) this.deps.store.setLabel(event.id, null);
  }

  /**
   * Skips the started events whose session failed before Claude Code started, as a start that throws is skipped: the
   * reason shows on the event, its state label comes off, and Start anyway tries again.
   */
  private async failedStarts(): Promise<void> {
    const { store, startFailure } = this.deps;
    if (!startFailure) return;
    for (const trigger of store.list()) {
      for (const { event } of store.eventsOf(trigger.id)) {
        if (event.status !== 'started' || !event.sessionId || event.runId) continue;
        const reason = startFailure(event.sessionId);
        if (!reason) continue;
        this.deps.log('warn', `Triggers: the session for ${eventRef(event)} of “${trigger.name}” didn't start: ${reason}`);
        const skipped = store.setStatus(event.id, 'skipped', { reason: `couldn't start: ${reason}` });
        if (skipped) await this.moveLabel(trigger, skipped, 'gone');
      }
    }
  }

  /**
   * Starts a pipeline run for an event: the trigger's prompt, filled in, is its task, and what it read about the event
   * goes to the first step as context. A pipeline that no longer fits pauses the trigger; the event keeps waiting.
   * Null when the trigger was switched off or deleted while the context was read: nothing started.
   */
  private async startRun(trigger: Trigger, start: Extract<Trigger['start'], { kind: 'pipeline' }>, event: TriggerEvent, byHand: boolean): Promise<boolean | null> {
    if (this.pipelineGone(trigger)) {
      this.deps.changed();
      return false;
    }
    const task = fillTriggerPrompt(trigger.prompt, event).trim();
    const context = triggerContextBlock(event, await this.context(trigger, event));
    if (!this.mayStart(trigger, byHand)) return null;
    const title = triggerSessionTitle(event);
    const runId = await this.deps.startRun({ pipelineId: start.pipelineId, projectRoot: trigger.projectRoot, profileId: trigger.draft.profileId, task, title, context, unattended: start.unattended, autoPush: start.autoPush });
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
