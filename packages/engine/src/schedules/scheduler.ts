import { latestRunBetween, nextRuns, oneTimeDone, runsBetween, runTitle, SKIPPED_BY_YOU, type AutomationSwitch, type LaterDraft, type Schedule, type ScheduleRunEvent } from '@seshboard/protocol';
import { switchEnded, type AutomationSettingsStore } from '../triggers/automationSettings.ts';
import type { SchedulePlaces } from './schedulePlaces.ts';
import type { ScheduleStore, StoredSchedule } from './scheduleStore.ts';

/** Why a run goes to the queue instead of starting: a short reason for the row, and a line for the notification. */
export interface RunHold {
  reason: string;
  detail: string;
}

export interface SchedulerDeps {
  store: ScheduleStore;
  /** The switch for all schedules; without it, they are always on. */
  automation?: AutomationSettingsStore;
  /** Which computer runs each schedule; without it, all of them run here. */
  places?: SchedulePlaces;
  /** Looks at what the other computers changed, before a synced schedule runs: it may have moved. Settles in any case. */
  refresh?(): Promise<void>;
  /** The schedule's folder is there (and is a folder). */
  folderExists(cwd: string): boolean;
  /** A session a run started, if it is still busy: working, or waiting for you. */
  sessionState(sessionId: string): 'working' | 'waiting' | null;
  /** The queued item a run became is still on the queue. */
  queued(itemId: string): boolean;
  /** Why a run can't start now (the focus limit, or its profile's usage limit), or null when it can. */
  hold(draft: LaterDraft): RunHold | null;
  /** Why a run can't start at all with its choices (its profile isn't on this computer), or null when it can. */
  blocked?(draft: LaterDraft): string | null;
  /**
   * Why a run at its time can't start now: Triggers settings' cap over all triggers is full (a run counts as High
   * there). Run now goes past it, as Start now does for a trigger's event. Null when it can.
   */
  capHold?(): RunHold | null;
  /** Starts a new session from the draft, titled `title`, the way `later.start` does. */
  start(draft: LaterDraft, title: string, scheduleId: string): Promise<string>;
  /** Puts the draft on the queue, as an item that starts by itself when the slot frees or the limit resets. */
  queue(draft: LaterDraft): string;
  projectName(cwd: string): string;
  /** A schedule changed (a run, a pause): the windows should hear the list again. */
  changed(): void;
  /** Runs happened, in one batch (several missed runs give one notification). */
  ran(runs: ScheduleRunEvent[]): void;
  /**
   * Called after every look at the schedules: each tick, on wake, after a clock jump and after a change. Event triggers
   * check what is due here, so they share this timer rather than keep one of their own.
   */
  tick?(): void;
  /** When something else that shares this timer is next due (a trigger's check), so the timer wakes for it too; null: nothing. */
  nextWake?(): number | null;
  log(level: 'info' | 'warn', message: string): void;
  now?(): number;
  /** Lets the process see a time zone change (Node keeps the zone it started with until told). */
  refreshZone?(): void;
  /** The longest the timer sleeps, so a clock change is seen within it. A minute by default. */
  tickMs?: number;
  /** A run this late still counts as on time (a timer that fired late, a short sleep). Two minutes by default. */
  graceMs?: number;
}

/**
 * How long a one-time schedule stays after its run: Upcoming's History shows the last 7 days, then it goes. The
 * sessions it started keep the repeat icon (`schedule_runs`).
 */
export const ONE_TIME_KEEP_MS = 8 * 86_400_000;

/** Why a run that came due while schedules were off, and wasn't picked to run, didn't. */
export const SKIPPED_WHILE_OFF = 'schedules were off';

/** A schedule that came due while schedules were off, for the turn-on dialog. */
export interface DueWhileOff {
  scheduleId: string;
  name: string;
  cwd: string;
  firstDueAt: number;
  /** How often it came due; it runs at most once for all of them. */
  count: number;
  /** Its Missed setting is Run it: ticked in the dialog, and what happens when nobody answers. */
  runByDefault: boolean;
}

/** A timer that fires this far from when it should have means the clock changed, or the computer slept. */
const JUMP_MS = 10_000;
/** The clock went back by more than this: the runs count from the new time. */
const BACK_MS = 60 * 60_000;

/**
 * Runs scheduled sessions (#173), in the engine, so they run with no window open. One timer for the next run that is
 * due, re-armed after every change, on wake and when the clock or the time zone changes. Each schedule keeps the
 * moment up to which its runs were dealt with (`checkedAt`): what is due between then and now runs (or is recorded as
 * missed), once, however many runs it was.
 *
 * A schedule that syncs runs on one computer (`SchedulePlaces`): before a run, the scheduler looks at the sync, since it
 * may have moved, and only the computer the sync names starts it.
 *
 * A run starts a new session from the schedule's draft. It never asks, since nobody may be there: while the last run
 * is still busy it is skipped, at the focus limit or a usage limit it goes to the queue as an item that starts by
 * itself, and a schedule whose folder is gone pauses.
 */
export class Scheduler {
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** When the timer should fire, to tell a clock change from a normal tick. */
  private expected: number | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  /** Schedules with a run on its way, so each starts once. */
  private readonly busy = new Set<string>();
  /** Runs past their hold whose session is being made: they count against Triggers settings' cap already. */
  private launching = 0;
  private closed = false;

  constructor(private readonly deps: SchedulerDeps) {}

  /** Starts the timer. Runs due while Seshboard was closed are dealt with at once (or after `delayMs`). */
  start(delayMs = 0): void {
    if (delayMs > 0) this.arm(delayMs);
    else void this.check();
  }

  /** Schedules changed: the next run may be sooner or later. */
  rearm(): void {
    if (!this.closed) void this.check();
  }

  /** The computer woke (`powerMonitor` `resume`): runs due while it slept are dealt with now. */
  wake(): void {
    if (this.closed) return;
    this.deps.log('info', 'Schedules: woke up; looking for runs that were due');
    this.deps.refreshZone?.();
    void this.check();
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
  }

  /** Runs whose session is being made right now (past their hold), for Triggers settings' cap. */
  launchingCount(): number {
    return this.launching;
  }

  /** The next time any schedule runs here, or null when none will. */
  nextDue(): number | null {
    let next: number | null = null;
    for (const { schedule, checkedAt } of this.deps.store.stored()) {
      if (schedule.paused) continue;
      const span = this.window(schedule.id);
      if (!span) continue;
      const [at] = nextRuns(schedule.rule, Math.max(span.after, Math.min(checkedAt, this.now())), 1);
      if (at && at.getTime() <= span.until && (next === null || at.getTime() < next)) next = at.getTime();
    }
    return next;
  }

  private window(id: string): { after: number; until: number } | null {
    return this.deps.places ? this.deps.places.window(id) : { after: -Infinity, until: Infinity };
  }

  /** The runs still to deal with here, as a span `(after, until]`; null for a schedule another computer runs. */
  private span({ schedule, checkedAt }: StoredSchedule, now: number): { after: number; until: number } | null {
    const span = this.window(schedule.id);
    return span && { after: Math.max(checkedAt, span.after), until: Math.min(now, span.until) };
  }

  private latest(stored: StoredSchedule, now: number): Date | null {
    const span = this.span(stored, now);
    return span && span.until > span.after ? latestRunBetween(stored.schedule.rule, span.after, span.until) : null;
  }

  /** Before a synced schedule runs, a look at the sync: it may have moved to another computer, or here. */
  private async look(now: number): Promise<void> {
    const { places, refresh, store } = this.deps;
    if (!places || !refresh) return;
    const due = store.stored().some((s) => !s.schedule.paused && places.shared(s.schedule.draft.cwd) && (places.moving(s.schedule.id) ? latestRunBetween(s.schedule.rule, s.checkedAt, now) : this.latest(s, now)));
    if (due) await refresh().catch(() => {});
  }

  /** The switch for all schedules. */
  switchState(): AutomationSwitch {
    return this.deps.automation?.schedulesSwitch() ?? { on: true, offSince: null, offUntil: null };
  }

  /**
   * Turns all schedules on or off; each schedule's own pause stays. Off holds every schedule's `checkedAt` still, so
   * turning on finds exactly the runs of the off period. Turned on with `run`, those schedules run once now for what
   * came due meanwhile and the others' runs are skipped; without it (nobody answered), each follows its own Missed
   * setting, as after Seshboard was closed.
   */
  setSwitch(on: boolean, offUntil: number | null = null, run?: readonly string[]): Promise<AutomationSwitch> {
    // One at a time with the passes and with itself: a pass (a time off ending) or a second answer meanwhile would run
    // what this one runs.
    return this.exclusive(() => this.flip(on, offUntil, run));
  }

  private async flip(on: boolean, offUntil: number | null, run?: readonly string[]): Promise<AutomationSwitch> {
    const automation = this.deps.automation;
    if (!automation) throw new Error('The schedules switch is not available');
    const wasOn = automation.schedulesSwitch().on;
    if (!on || wasOn || run === undefined) {
      const value = automation.setSchedulesSwitch(on, offUntil);
      this.deps.changed();
      this.rearm();
      return value;
    }
    // Dealt with before the switch goes on, so the tick that follows doesn't deal with them again.
    const now = this.now();
    await this.look(now);
    const picked = new Set(run);
    const runs: ScheduleRunEvent[] = [];
    for (const id of this.deps.store.stored().map((s) => s.schedule.id)) {
      // Read again before each: the run before it awaited a start.
      const stored = this.deps.store.getStored(id);
      if (!stored || stored.schedule.paused) continue;
      const { schedule } = stored;
      const latest = this.latest(stored, now);
      if (!latest) continue;
      this.deps.store.setChecked(schedule.id, now);
      const at = latest.getTime();
      if (picked.has(schedule.id)) runs.push(await this.run(schedule, at, true));
      else {
        this.deps.store.setLastRun(schedule.id, { at, result: 'skipped', sessionId: null, itemId: null, reason: SKIPPED_WHILE_OFF });
        this.deps.log('info', `Schedules: “${schedule.name}” skipped what came due while schedules were off`);
      }
    }
    const value = automation.setSchedulesSwitch(true);
    this.deps.changed();
    if (runs.length) this.deps.ran(runs);
    this.rearm();
    return value;
  }

  /** What came due while schedules were off: each schedule that isn't paused once, with how often. Empty while on. */
  dueWhileOff(): DueWhileOff[] {
    if (this.switchState().on) return [];
    const now = this.now();
    return this.deps.store.stored().flatMap((stored) => {
      const { schedule } = stored;
      const span = schedule.paused ? null : this.span(stored, now);
      if (!span) return [];
      const due = runsBetween(schedule.rule, span.after, span.until);
      const first = due[0];
      if (!first) return [];
      return [{ scheduleId: schedule.id, name: schedule.name, cwd: schedule.draft.cwd, firstDueAt: first.getTime(), count: due.length, runByDefault: schedule.missed === 'run' }];
    });
  }

  /** Runs a schedule now, with the same rules as at its time. It doesn't move the next run. */
  async runNow(id: string): Promise<ScheduleRunEvent | null> {
    const schedule = this.deps.store.get(id);
    if (!schedule) return null;
    const run = await this.run(schedule, this.now(), false, true);
    this.deps.changed();
    this.deps.ran([run]);
    return run;
  }

  /** Runs `work` while no pass runs, and holds passes off until it is done; a check asked for meanwhile follows. */
  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    while (this.running) await this.running.catch(() => {});
    const result = work();
    this.running = result.then(
      () => {},
      () => {},
    );
    try {
      return await result;
    } finally {
      this.running = null;
      if (this.again) {
        this.again = false;
        void this.check();
      }
    }
  }

  /** Deals with every run that is due, then arms the timer for the next one. Calls made meanwhile fold into one more. */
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
      } finally {
        this.running = null;
        this.arm();
        if (!this.closed) this.deps.tick?.();
      }
    })();
    return this.running;
  }

  private async pass(): Promise<void> {
    const now = this.now();
    const grace = this.deps.graceMs ?? 120_000;
    const runs: ScheduleRunEvent[] = [];
    /** A run you skipped changed a schedule without a run to tell about. */
    let quiet = false;
    const automation = this.deps.automation;
    if (automation && switchEnded(automation.schedulesSwitch(), now)) {
      // Its time off ended while nobody answered: each schedule follows its own Missed setting, below.
      automation.setSchedulesSwitch(true);
      this.deps.log('info', 'Schedules: all schedules are on again (their time off ended)');
      quiet = true;
    } else if (!this.switchState().on) return;
    await this.look(now);
    for (const stored of this.deps.store.stored()) {
      const { schedule, checkedAt } = stored;
      const span = this.window(schedule.id);
      // Another computer's: nothing starts here, and nothing of it is tidied up here either.
      if (!span) continue;
      // A one-time schedule whose run is past History's days: nothing shows it any more.
      // Only once its run was dealt with (a run due while Seshboard was closed still runs or is recorded first).
      const oneTimeAt = schedule.rule.kind === 'once' ? (nextRuns(schedule.rule, 0, 1)[0]?.getTime() ?? null) : null;
      if (oneTimeAt !== null && oneTimeDone(schedule.rule, now) && checkedAt >= oneTimeAt && oneTimeAt > span.after && oneTimeAt <= span.until && oneTimeAt < now - ONE_TIME_KEEP_MS) {
        this.deps.store.remove(schedule.id);
        this.deps.log('info', `Schedules: removed “${schedule.name}”, a one-time schedule that ran over a week ago`);
        quiet = true;
        continue;
      }
      if (schedule.paused) continue;
      // The clock went far back: count from the new time, rather than wait for the old one to come around again.
      if (checkedAt > now + BACK_MS) {
        this.deps.store.setChecked(schedule.id, now);
        continue;
      }
      const latest = this.latest(stored, now);
      if (!latest) continue;
      // Dealt with before anything starts, so a second pass never runs it again.
      this.deps.store.setChecked(schedule.id, now);
      const at = latest.getTime();
      // Skip this run: its time passes as skipped, without a notification (you chose it).
      if (schedule.skippedRuns.includes(latest.toISOString())) {
        this.deps.store.setLastRun(schedule.id, { at, result: 'skipped', sessionId: null, itemId: null, reason: SKIPPED_BY_YOU });
        this.deps.store.setSkipped(schedule.id, at, false);
        this.deps.log('info', `Schedules: “${schedule.name}” skipped its run at ${new Date(at).toISOString()} (Skip this run)`);
        quiet = true;
        continue;
      }
      if (now - at <= grace) runs.push(await this.run(schedule, at, false));
      else if (schedule.missed === 'run') runs.push(await this.run(schedule, at, true));
      else {
        this.deps.store.setLastRun(schedule.id, { at, result: 'missed', sessionId: null, itemId: null, reason: null });
        this.deps.log('info', `Schedules: “${schedule.name}” missed its run at ${new Date(at).toISOString()} (Skip it)`);
        runs.push(this.event(schedule, 'missed', { missed: true }));
      }
    }
    if (runs.length === 0 && !quiet) return;
    this.deps.changed();
    if (runs.length > 0) this.deps.ran(runs);
  }

  /** One run: skipped, queued, failed or started, recorded as the schedule's last run. */
  private async run(schedule: Schedule, at: number, missed: boolean, byHand = false): Promise<ScheduleRunEvent> {
    const { store } = this.deps;
    /** Kept as the last run; the notification may say more than the row (`detail`). */
    const record = (result: ScheduleRunEvent['result'], extra: { sessionId?: string | null; itemId?: string | null; reason?: string | null; detail?: string; title?: string | null } = {}) => {
      store.setLastRun(schedule.id, { at, result, sessionId: extra.sessionId ?? null, itemId: extra.itemId ?? null, reason: extra.reason ?? null });
      // Ends after N runs counts the runs that happened at their time (or once for what was missed), not Run now.
      if (!byHand && (result === 'started' || result === 'queued')) store.addDone(schedule.id);
      return this.event(schedule, result, { missed, sessionId: extra.sessionId ?? null, reason: extra.detail ?? extra.reason ?? null, title: extra.title ?? null });
    };
    if (this.busy.has(schedule.id)) return this.event(schedule, 'skipped', { missed, reason: 'the last run was still starting' });
    this.busy.add(schedule.id);
    try {
      if (!this.deps.folderExists(schedule.draft.cwd)) {
        // A pause syncs: it must not stop the schedule on a computer that has the folder.
        const pause = this.deps.places?.onlyHere(schedule.id, schedule.draft.cwd) ?? true;
        if (pause) store.setPaused(schedule.id, true, 'Folder not found');
        this.deps.log('warn', `Schedules: ${pause ? 'paused' : 'did not start'} “${schedule.name}”: its folder is gone`);
        return record('failed', { reason: 'Folder not found' });
      }
      const last = schedule.lastRun;
      const state = last?.sessionId && (last.result === 'started' || last.result === 'skipped') ? this.deps.sessionState(last.sessionId) : null;
      if (state && last?.sessionId) {
        const reason = state === 'waiting' ? 'the last run was waiting for you' : 'the last run was still working';
        this.deps.log('info', `Schedules: skipped “${schedule.name}”: ${reason}`);
        return record('skipped', { sessionId: last.sessionId, reason });
      }
      if (last?.result === 'queued' && last.itemId && this.deps.queued(last.itemId)) {
        return record('skipped', { itemId: last.itemId, reason: 'the last run was still in the queue' });
      }
      const draft = { ...schedule.draft, autoStart: false };
      // Before the limits: it must not go to the queue, and never starts with another profile.
      const blocked = this.deps.blocked?.(draft) ?? null;
      if (blocked) {
        this.deps.log('warn', `Schedules: did not start “${schedule.name}”: ${blocked}`);
        return record('failed', { reason: blocked });
      }
      const hold = this.deps.hold(draft) ?? (byHand ? null : (this.deps.capHold?.() ?? null));
      if (hold) {
        const itemId = this.deps.queue(draft);
        this.deps.log('info', `Schedules: queued “${schedule.name}”: ${hold.reason}`);
        return record('queued', { itemId, reason: hold.reason, detail: hold.detail });
      }
      const title = runTitle(schedule.name, at);
      this.launching++;
      try {
        const sessionId = await this.deps.start(draft, title, schedule.id);
        store.addRun(sessionId, schedule.id, this.now());
        this.deps.log('info', `Schedules: started “${schedule.name}” as ${sessionId}`);
        return record('started', { sessionId, title });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.deps.log('warn', `Schedules: could not start “${schedule.name}”: ${reason}`);
        return record('failed', { reason });
      } finally {
        this.launching--;
      }
    } finally {
      this.busy.delete(schedule.id);
    }
  }

  private event(schedule: Schedule, result: ScheduleRunEvent['result'], extra: { missed: boolean; sessionId?: string | null; reason?: string | null; title?: string | null }): ScheduleRunEvent {
    return {
      scheduleId: schedule.id,
      name: schedule.name,
      result,
      sessionId: extra.sessionId ?? null,
      title: extra.title ?? null,
      projectName: this.deps.projectName(schedule.draft.cwd),
      reason: extra.reason ?? null,
      missed: extra.missed,
    };
  }

  /**
   * One timer: for the next run, but never longer than a tick, so a clock or time zone change is seen within a minute.
   * A tick that fires far from when it should have means the clock changed (or the computer slept): look again.
   */
  private arm(delayMs?: number): void {
    clearTimeout(this.timer);
    if (this.closed) return;
    const tick = this.deps.tickMs ?? 60_000;
    const now = this.now();
    // Off: what is due waits for the switch, so the timer only ticks (and sees a time off end). A trigger's check due on
    // its beat wakes it too, whatever the schedules' switch says.
    const due = delayMs === undefined && this.switchState().on ? this.nextDue() : null;
    const wake = delayMs === undefined ? (this.deps.nextWake?.() ?? null) : null;
    const next = due === null ? wake : wake === null ? due : Math.min(due, wake);
    const wait = delayMs ?? (next === null ? tick : Math.max(0, Math.min(tick, next - now)));
    this.expected = now + wait;
    this.timer = setTimeout(() => this.tick(), wait);
    this.timer.unref?.();
  }

  private tick(): void {
    const drift = this.expected === null ? 0 : this.now() - this.expected;
    if (Math.abs(drift) > JUMP_MS) this.deps.log('info', `Schedules: the clock moved by ${Math.round(drift / 1000)}s; looking again`);
    this.deps.refreshZone?.();
    void this.check();
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
