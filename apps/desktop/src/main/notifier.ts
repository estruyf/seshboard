import { app, MessageChannelMain, nativeImage, Notification, type BrowserWindow, type NativeImage } from 'electron';
import { ATTENTION_LABEL, badgeCount, heldSummary, isPaused, resolveSound, untilTurnedOff, waitedText, type HeldKind, type SessionAttention } from '@seshboard/protocol/bridge';
import { createRpcClient, promptLabel, type ComputerNotify, type ComputersStatus, type Contract, type LaterItem, type PipelineRunState, type QueueAuto, type QueueStarted, type RemoteSessions, type RpcClient, type ScheduleRunEvent } from '@seshboard/protocol/client';
import { RemoteAttention } from './remoteAttention.ts';
import { mainPortTransport } from '../shared/mainPortTransport.ts';
import { alertFor, attentionChannels, attentionStateOf, heldKindOf, louder, type Alert, type AlertPrefs } from './alerts.ts';
import { Attention, type AttentionEvent } from './attention.ts';
import { CacheReminder, REMIND_BEFORE_MS, type CacheReminderPrefs } from './cacheReminder.ts';
import type { EngineProcess } from './engineProcess.ts';
import { queueHint } from './queueHint.ts';
import { scheduleAlerts } from './scheduleAlerts.ts';
import { triggerAlerts } from './triggerAlerts.ts';
import { pipelineAlerts, stepSessions } from './pipelineAlerts.ts';
import { SyncAlerts } from './syncAlerts.ts';
import type { SoundPlayer } from './sounds.ts';
import { companionHeldSummary, heldByCompanionView, quietInCompanionView, type CompanionViewOn } from './companionHold.ts';
import { badgeDescription, badgeDotBitmap } from './taskbarBadge.ts';

/** "09:00": when a missed reminder was for. */
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/** A recorded event: whether it was for the session on screen, and what it did with the settings at the time. */
/** `held`: a companion's view held it (it would have shown or played). */
export type RecordedAlert = AttentionEvent & { suppressed: boolean; held?: boolean } & Alert;

export interface NotifierOptions {
  engine: EngineProcess;
  /** The main window: its taskbar button flashes, and carries the badge on Windows. */
  window: () => BrowserWindow | undefined;
  /** A Seshboard window (the main one or a pop-out) is in front and not minimized. */
  focused: () => boolean;
  /** The session the user is looking at in the window in front (reported by its renderer). */
  focusedSession: () => string | null;
  openSession: (sessionId: string) => void;
  /** A session went on under another id (/clear): main keeps what it holds by id (pop-outs, browser windows) under the new one. */
  sessionMoved?: (from: string, to: string) => void;
  /** Upcoming, with a schedule's run in view (a scheduled run that went to the queue, was skipped or didn't start). */
  openUpcoming?: (scheduleId: string) => void;
  /** A trigger's project on its Triggers tab (an issue picked up, a trigger that paused). */
  openTriggers?: (projectRoot: string) => void;
  /** Settings › Sync (a sync issue to fix). */
  openSyncSettings?: () => void;
  /** Device sync's issues notified once each: read at start and kept (main keeps them in its data folder). */
  syncNotified?: { load(): string[]; save(keys: string[]): void };
  /** Settings → Show sessions from other apps. */
  showAllSessions: () => boolean;
  /** Where companions keep their folders (`~/.seshboard/companions`): their chats are named without the folder. */
  companionsFolder?: () => string | null;
  /** Settings › Notifications: notifications on or off, and the sounds. */
  alerts: () => AlertPrefs;
  /** Settings › Usage: Large context, and how a cost reads. */
  cachePrefs: () => CacheReminderPrefs;
  sounds: SoundPlayer;
  /**
   * Settings › Theme › App icon on Windows and Linux: the colourway's file for the notification's icon, or undefined for
   * the app's own. macOS always shows the bundle's icon on notifications.
   */
  notificationIcon?: () => string | undefined;
  /** Whether Claude is working somewhere, after every change: the Dock's icon shows it (macOS). */
  working?: (working: boolean) => void;
  /** How many sessions work and how many need you, after every change: the menu bar's icon shows them. */
  counts?: (counts: { working: number; needsYou: number }) => void;
  /** The switch over all triggers, after every change of the triggers (the menu bar's menu says it). */
  triggersSwitch?: (state: { on: boolean; offUntil: number | null }) => void;
  /** The switch over all schedules, after every change of the schedules (the menu bar's menu says it too). */
  schedulesSwitch?: (state: { on: boolean; offUntil: number | null }) => void;
  /** Smoke tests record events (whether they'd be suppressed, and what they'd do) instead of showing notifications. */
  record?: (event: RecordedAlert) => void;
  /** Smoke tests record the summary at the end of Do not disturb instead of showing it. */
  recordSummary?: (body: string) => void;
  /** Smoke tests record scheduled runs too, to check what a run would be titled (the stubbed run has no session). */
  recordRuns?: (runs: ScheduleRunEvent[]) => void;
}

/**
 * Main's own connection to the engine, so notifications and the badge (Dock or taskbar)
 * work even with the window closed.
 */
export class Notifier {
  private client: RpcClient<Contract> | undefined;
  private readonly attention: Attention;
  /** Which sync issues were notified already (kept across restarts by main). */
  private readonly syncAlerts: SyncAlerts;
  /** Notifications must be referenced until closed, or macOS drops their click handlers. */
  private readonly shown = new Set<Notification>();
  /** The dot over the taskbar button on Windows, made once. */
  private dot: NativeImage | undefined;
  /** The queue, so a finished turn can say what is next there. */
  private queue: { items: LaterItem[]; started: QueueStarted[]; auto: QueueAuto } = { items: [], started: [], auto: { outcomes: [], focusHeld: [] } };
  /** Pipeline runs, and the sub-sessions of those that go on: their turns give no Finished notification. */
  private readonly runs = new Map<string, PipelineRunState>();
  private steps = new Set<string>();
  /** Reminds you before a large session's cache lapses (Settings › Usage). */
  private readonly cache: CacheReminder;
  /** Sessions whose reminder came due and that you haven't opened yet: the badge counts them when Settings says so. */
  private readonly reminded = new Set<string>();
  /** The sessions of paired computers, and their names and notifications choice, for their notifications. */
  private remote = new RemoteAttention();
  private computerInfo = new Map<string, { name: string; notify: ComputerNotify; mineHere: readonly string[] }>();
  /** Whether Do not disturb was on when last looked at, so its end gives the summary once. */
  private dndOn = false;
  /** What Do not disturb held since it came on, for the summary when it ends. */
  private held: Partial<Record<HeldKind, number>> = {};
  /** Looks again when a timed Do not disturb ends. */
  private dndTimer: ReturnType<typeof setTimeout> | undefined;
  /** Looks once a minute for a wait long enough for the nudge (Settings › Attention). */
  private nudgeTimer: ReturnType<typeof setInterval> | undefined;
  /** The waits that had their nudge, by session and when the wait began: one nudge per wait. */
  private readonly nudged = new Set<string>();
  /** The smoke test's made-up waiting sessions, on top of the real ones. */
  private smokeWaits = new Map<string, SessionAttention>();
  /** What the Dock's badge says now. */
  private badgeNow = 0;
  /** A companion's view on in the main window (#424), and how many notifications it held since it came on. */
  private companionView: CompanionViewOn | null = null;
  private viewHeld = 0;

  constructor(private readonly options: NotifierOptions) {
    this.attention = new Attention({ external: options.showAllSessions, ...(options.companionsFolder ? { companionsFolder: options.companionsFolder } : {}) });
    this.syncAlerts = new SyncAlerts(options.syncNotified?.load() ?? [], (keys) => options.syncNotified?.save(keys));
    this.cache = new CacheReminder({
      prefs: options.cachePrefs,
      remind: ({ sessionId, tokens, cost }) =>
        this.handle([
          {
            kind: 'cache-expiring',
            sessionId,
            title: `Cache expires in ${REMIND_BEFORE_MS / 60_000} minutes`,
            body: `${this.attention.label(sessionId, null)}: after that, your next message re-reads its ${tokens} tokens of context${cost ? ` (${cost})` : ''}.`,
          },
        ]),
    });
    this.dndOn = isPaused(options.alerts().notificationsPausedUntil ?? null, Date.now());
    this.watchDnd();
    this.nudgeTimer = setInterval(() => this.checkNudges(), 60_000);
    this.nudgeTimer.unref?.();
  }

  /** Settings changed: the cache reminder may be due sooner or not at all. */
  prefsChanged(): void {
    this.watchDnd();
    this.cache.prefsChanged();
    // Due reminders may count in the badge now, or not any more.
    this.updateBadge();
  }

  /**
   * Do not disturb came on, ended or changed its end: a timer for its end, and the summary of what it held once it is
   * off (turned off, or its time came). Nothing replays one by one. What it held before a restart isn't known after it.
   */
  private watchDnd(): void {
    clearTimeout(this.dndTimer);
    this.dndTimer = undefined;
    const until = this.options.alerts().notificationsPausedUntil ?? null;
    const now = Date.now();
    const on = isPaused(until, now);
    if (!on && this.dndOn) this.summarizeHeld();
    if (on && !this.dndOn) this.held = {};
    this.dndOn = on;
    // A timer can wait at most about 24 days: a longer one looks again then.
    if (on && !untilTurnedOff(until)) this.dndTimer = setTimeout(() => this.watchDnd(), Math.min(until! - now + 50, 2_147_483_647));
  }

  /** One notification for what Do not disturb held: "While Do not disturb was on: 3 finished, 1 needs you." */
  private summarizeHeld(): void {
    const body = heldSummary(this.held);
    this.held = {};
    if (!body) return;
    if (this.options.recordSummary) return this.options.recordSummary(body);
    if (!this.options.alerts().notifications.enabled || !Notification.isSupported()) return;
    const icon = this.options.notificationIcon?.();
    const notification = new Notification({ title: 'Do not disturb is off', body, silent: true, ...(icon ? { icon } : {}) });
    notification.on('click', () => this.options.window()?.show());
    notification.on('close', () => this.shown.delete(notification));
    this.shown.add(notification);
    notification.show();
  }

  /**
   * The window entered, switched or left a companion's view. Leaving (or switching to another companion) sums up what
   * it held in one notification: "3 things came in while you were with Nova". Never one per item.
   */
  setCompanionView(view: CompanionViewOn | null): void {
    const before = this.companionView;
    this.companionView = view;
    if (!before || view?.name === before.name) return;
    const body = companionHeldSummary(before.name, this.viewHeld);
    this.viewHeld = 0;
    if (!body) return;
    if (this.options.recordSummary) return this.options.recordSummary(body);
    if (!this.options.alerts().notifications.enabled || !Notification.isSupported()) return;
    const icon = this.options.notificationIcon?.();
    const notification = new Notification({ title: `Back from ${before.name}`, body, silent: true, ...(icon ? { icon } : {}) });
    notification.on('click', () => this.options.window()?.show());
    notification.on('close', () => this.shown.delete(notification));
    this.shown.add(notification);
    notification.show();
  }

  /** (Re)connects; call again after the engine restarts. */
  connect(): void {
    this.client?.dispose();
    this.attention.reset();
    // The engine's sessions went with it: nothing works until the fresh snapshot says so.
    this.options.working?.(false);
    this.options.counts?.({ working: 0, needsYou: 0 });
    this.cache.reset();
    const { port1, port2 } = new MessageChannelMain();
    this.options.engine.connect(port1);
    const client = createRpcClient<Contract>(mainPortTransport(port2), { timeoutMs: 15_000 });
    this.client = client;
    // Only the events main reads: the engine leaves out the rest (streamed text, transcripts, usage, terminals' output).
    const wanted = new Set<string>();
    const on: typeof client.on = (name, listener) => (wanted.add(name), client.on(name, listener));

    on('sessions.changed', ({ upserted, removed }) => {
      upserted.forEach((s) => this.attention.setSummary(s));
      for (const s of upserted) this.trackReminder(s);
      for (const id of removed) {
        this.reminded.delete(id);
        this.attention.removeSummary(id);
      }
      // A session read (or a new turn unread) changes what waits for a review, and so the badge.
      this.updateBadge();
    });
    // Remind me later: "Reminder: <title>", with your note; one missed while Seshboard was closed says when it was for.
    on('sessions.remindersDue', ({ reminders }) =>
      this.handle(
        reminders.map((r) => ({
          kind: 'reminder' as const,
          sessionId: r.id,
          title: r.missed ? `Reminder (from ${clock(r.remindAt)}): ${r.title}` : `Reminder: ${r.title}`,
          body: r.note ?? 'You asked to be reminded.',
        })),
      ),
    );
    on('session.host', (info) => {
      this.handle(this.attention.onHost(info));
      this.cache.onHost(info);
    });
    on('session.idChanged', ({ from, to }) => this.options.sessionMoved?.(from, to));
    on('session.permission', (request) => this.handle(this.attention.onPermission(request)));
    on('session.permissionResolved', ({ requestId }) => {
      this.attention.onPermissionResolved(requestId);
      this.updateBadge();
    });
    on('sessions.live', ({ live }) => this.handle(this.attention.onLive(live)));
    on('terminals.changed', ({ terminals }) => this.handle(this.attention.onTerminals(terminals)));
    on('limits.resumed', ({ sessionId }) => this.handle(this.attention.onResumed(sessionId)));
    on('git.checksFinished', (event) => this.handle(this.attention.onChecksFinished(event)));
    on('later.changed', (queue) => void (this.queue = queue));
    // Queued items that start by themselves: the engine started one, or one didn't start after an error or a stop.
    on('later.autoStarted', ({ sessionId, prompt, projectName }) =>
      this.handle([{ kind: 'queue-started', sessionId, title: `Started: ${promptLabel(prompt, 80)}`, body: projectName }]),
    );
    on('later.autoSkipped', ({ prompt, sessionId, title, outcome }) =>
      this.handle([
        {
          kind: 'queue-skipped',
          // A click opens the session that didn't finish cleanly: that is what to look at first.
          sessionId,
          title: `“${promptLabel(prompt, 60)}” didn't start`,
          body: `“${promptLabel(title, 60)}” ${outcome === 'error' ? 'ended with an error' : 'was stopped'}.`,
        },
      ]),
    );
    // Scheduled runs (#173): started, queued, skipped or not started; several missed runs at once give one.
    on('schedules.ran', ({ runs }) => {
      this.options.recordRuns?.(runs);
      this.handle(scheduleAlerts(runs));
    });
    // Event triggers (#180): a session started, an issue picked up, a trigger paused.
    on('triggers.notice', ({ notices }) => this.handle(triggerAlerts(notices)));
    // The switch over all triggers, for the menu bar's menu: now, and after every change (a timed off ending too).
    // A `triggers.list` answer that comes after a `triggers.changed` is the older of the two: it is ignored.
    let changed = false;
    on('triggers.changed', ({ settings }) => {
      changed = true;
      this.options.triggersSwitch?.({ on: settings.switch.on, offUntil: settings.switch.offUntil });
    });
    void client.call('triggers.list', {}).then(({ settings }) => {
      if (!changed) this.options.triggersSwitch?.({ on: settings.switch.on, offUntil: settings.switch.offUntil });
    }, () => {});
    // The same for the switch over all schedules.
    let schedulesChanged = false;
    on('schedules.changed', ({ switch: sw }) => {
      schedulesChanged = true;
      this.options.schedulesSwitch?.({ on: sw.on, offUntil: sw.offUntil });
    });
    void client.call('schedules.list', {}).then(({ switch: sw }) => {
      if (!schedulesChanged) this.options.schedulesSwitch?.({ on: sw.on, offUntil: sw.offUntil });
    }, () => {});
    // Device sync: each thing to fix on this device notifies once (projects not here count as one).
    on('sync.changed', (status) => this.handle(this.syncAlerts.onStatus(status)));
    // A canvas's own news (`host.notify`): its name and what it said. A click brings the window forward.
    on('canvases.notice', ({ name, title, body }) => this.handle([{ kind: 'canvas', sessionId: '', title: `${name}: ${title}`, body }]));
    // Pipelines (#179): a run waits for you, stopped, or is done. Its steps' turns are its news: no Finished for them.
    on('runs.notice', ({ notice }) => this.handle(pipelineAlerts(notice)));
    on('runs.changed', ({ state }) => {
      this.runs.set(state.run.id, state);
      this.steps = stepSessions(this.runs.values());
    });
    void client.call('runs.list', {}).then(({ runs }) => {
      for (const state of runs) this.runs.set(state.run.id, state);
      this.steps = stepSessions(this.runs.values());
    }, () => {});
    void client.call('later.list', {}).then((queue) => void (this.queue = queue), () => {});
    // Other computers' sessions: their lists come as events; a computer that goes away starts over when it is back.
    this.remote = new RemoteAttention();
    const computers = (status: ComputersStatus) => {
      this.computerInfo = new Map(status.computers.map((c) => [c.id, { name: c.name, notify: c.notify, mineHere: c.mineHere }]));
      for (const computer of status.computers) if (computer.state !== 'connected') this.remote.forget(computer.id);
    };
    on('computers.changed', computers);
    void client.call('computers.status', {}).then(computers, () => {});
    on('computers.event', ({ computerId, name, payload }) => {
      if (name !== 'sessions.changed') return;
      const info = this.computerInfo.get(computerId);
      this.handle(this.remote.onList({ id: computerId, name: info?.name ?? 'another computer', notify: info?.notify ?? 'all', mineHere: info?.mineHere ?? [] }, payload as unknown as RemoteSessions));
    });
    // Of other computers' events, only their lists.
    wanted.delete('computers.event');
    wanted.add('computers.event:sessions.changed');
    void client.call('events.only', { names: [...wanted] }).catch(() => {});

    // Seed state silently: only changes from here on deserve a notification.
    void Promise.all([client.call('sessions.list', {}), client.call('hosts.list', {}), client.call('terminal.list', {})])
      .then(([sessions, hosts, terminals]) => {
        sessions.sessions.forEach((s) => {
          this.attention.setSummary(s);
          this.trackReminder(s);
        });
        hosts.hosts.forEach((h) => {
          this.attention.onHost(h);
          this.cache.onHost(h);
        });
        hosts.permissions.forEach((p) => this.attention.onPermission(p));
        this.attention.onLive(sessions.live);
        this.attention.onTerminals(terminals.terminals);
        this.updateBadge();
      })
      .catch(() => {});
  }

  /**
   * The sessions running in a Claude Code process right now (in Seshboard or anywhere else), and their folders,
   * from the engine. Throws before the engine is connected: an empty list would say nothing runs.
   */
  async runningSessions(): Promise<{ ids: Set<string>; folders: string[] }> {
    if (!this.client) throw new Error('Not connected to the engine yet');
    const [{ live }, { hosts }] = await Promise.all([this.client.call('sessions.list', {}), this.client.call('hosts.list', {})]);
    return {
      ids: new Set([...live.map((l) => l.sessionId), ...hosts.map((h) => h.sessionId)]),
      // Where each works: its folder (a session in a worktree works there, not in the project's main checkout).
      folders: [...live.map((l) => l.cwd ?? l.projectRoot), ...hosts.map((h) => h.cwd)].filter((folder): folder is string => !!folder),
    };
  }

  /**
   * Turns all triggers on, or off until a time (null: until they are turned on). Turning on sends no `onResume`, so
   * each trigger's own choice and then Triggers settings decide what happens with what came in meanwhile (Ask starts:
   * nobody can answer from a menu, and nothing is skipped unless someone asked).
   */
  async setTriggersSwitch(on: boolean, offUntil: number | null = null): Promise<void> {
    if (!this.client) throw new Error('Not connected to the engine yet');
    await this.client.call('triggers.setSwitch', { scope: { kind: 'all' }, on, ...(on ? {} : { offUntil }) });
  }

  /**
   * Turns all schedules on, or off until a time (null: until they are turned on). Turning on sends no `run`, so each
   * schedule follows its own Missed setting for what came due meanwhile (nobody can tick the dialog from a menu).
   */
  async setSchedulesSwitch(on: boolean, offUntil: number | null = null): Promise<void> {
    if (!this.client) throw new Error('Not connected to the engine yet');
    await this.client.call('schedules.setSwitch', { on, ...(on ? {} : { offUntil }) });
  }

  /** What an event would do now, for the session on screen or not. The smoke test checks recorded events with it. */
  alertFor(event: AttentionEvent, suppressed = false): Alert {
    return alertFor(event.kind, suppressed, this.options.alerts(), Date.now(), attentionStateOf(event));
  }

  /**
   * Settings › Notifications' "Send a test notification": one like a Needs you notification, with its sound when
   * sounds are on. It is never for the session on screen, so it always shows.
   */
  test(): void {
    this.handle([{ kind: 'needs-you', sessionId: '', title: 'Claude needs you', body: 'A test notification from Seshboard.' }], { test: true });
  }

  private handle(events: AttentionEvent[], { test = false } = {}): void {
    const win = this.options.window();
    const focused = this.options.focused();
    const settings = this.options.alerts();
    // The test notification shows in Do not disturb too: it is what you asked for.
    const prefs = test ? { ...settings, notificationsPausedUntil: null } : settings;
    const dnd = isPaused(prefs.notificationsPausedUntil ?? null, Date.now());
    let sound: Alert['sound'] = null;
    for (const event of events) {
      if (event.kind === 'finished' && this.steps.has(event.sessionId)) continue;
      // Already looking at it: no need to interrupt, with a notification or a sound.
      // So is being in a companion's view: its jobs finishing or running again show on their cards, quietly.
      const suppressed = !test && ((focused && this.options.focusedSession() === event.sessionId) || quietInCompanionView(event, this.companionView, focused));
      // A session's event goes by its state's row in Settings › Attention; the test is a Needs you as Push shows it.
      const state = test ? null : attentionStateOf(event);
      const alert = alertFor(event.kind, suppressed, prefs, Date.now(), state);
      // A companion's view holds what comes from outside its world (Settings › Notifications); leaving sums it up.
      const held = !test && !suppressed && heldByCompanionView(event, this.companionView, prefs.companionViewHold ?? 'questions');
      if (held && (alert.notify || alert.sound)) this.viewHeld++;
      // Do not disturb held what would have shown or played: the summary at its end counts it.
      if (dnd && !suppressed) {
        const without = alertFor(event.kind, false, { ...prefs, notificationsPausedUntil: null }, Date.now(), state);
        if (without.notify || without.sound) {
          const kind = heldKindOf(event.kind);
          this.held[kind] = (this.held[kind] ?? 0) + 1;
        }
      }
      if (this.options.record) {
        this.options.record({ ...event, suppressed, ...alert, ...(held ? { held: true } : {}) });
        continue;
      }
      if (suppressed || held) continue;
      if (alert.notify && Notification.isSupported()) {
        // A finished turn says what is next in the queue there, rather than a second notification.
        const outcome = this.queue.auto.outcomes.find((o) => o.sessionId === event.sessionId)?.outcome ?? null;
        const hint = event.kind === 'finished' ? queueHint(this.queue.items, this.queue.started, { sessionId: event.sessionId, cwd: event.cwd ?? null, outcome }) : null;
        // The sound is ours (its volume applies, it plays with notifications off too, and Sound off in Settings ›
        // Attention means none), so the system's own notification sound (Windows plays one) is always off.
        const icon = this.options.notificationIcon?.();
        const notification = new Notification({ title: event.title, body: hint ? `${event.body}\n${hint}` : event.body, silent: true, ...(icon ? { icon } : {}) });
        // The test has no session to open.
        // A scheduled run that didn't start opens Upcoming on it; the test, and anything else without a session, only
        // bring the window forward.
        notification.on('click', () => {
          if (!test && event.scheduleId && this.options.openUpcoming) this.options.openUpcoming(event.scheduleId);
          else if (!test && event.triggerRoot && this.options.openTriggers) this.options.openTriggers(event.triggerRoot);
          else if (!test && event.sync && this.options.openSyncSettings) this.options.openSyncSettings();
          else if (test || !event.sessionId) this.options.window()?.show();
          else this.options.openSession(event.sessionId);
        });
        notification.on('close', () => this.shown.delete(notification));
        this.shown.add(notification);
        notification.show();
      }
      sound = louder(sound, alert.sound);
      // The Dock and the taskbar stay independent of the notification setting, like the badge. Do not disturb holds them,
      // and so does a mode where a waiting prompt shows no banner (Quiet, Pull): nothing moves there.
      if (event.kind === 'needs-you' && !focused && !test && !dnd && attentionChannels(state ?? 'permission', prefs).banner) {
        app.dock?.bounce('informational');
        // Windows and Linux have no Dock: the taskbar button flashes until the window is focused.
        if (process.platform !== 'darwin' && win && !win.isDestroyed()) win.flashFrame(true);
      }
    }
    if (sound) {
      const id = resolveSound(prefs.sounds.byEvent[sound], this.options.sounds.list(), sound);
      if (id) this.options.sounds.play(id, prefs.sounds.volume);
    }
    this.updateBadge();
  }

  private trackReminder(s: { id: string; remindedAt?: number | null; archivedAt: number | null }): void {
    if (s.remindedAt != null) this.reminded.add(s.id);
    else this.reminded.delete(s.id);
  }

  /** The smoke test: events as the engine's would give them, to see what Do not disturb holds. */
  smokeHandle(events: AttentionEvent[]): void {
    this.handle(events);
  }

  /**
   * The nudge (Settings › Attention): a session still waiting after the minutes set gets one quiet banner, whatever its
   * banner setting, once per wait. Never in Pull, nor for the session on screen; Do not disturb holds it.
   */
  private checkNudges(now = Date.now()): void {
    const prefs = this.options.alerts();
    const minutes = prefs.attention?.nudgeAfterMinutes ?? null;
    const waits = this.waits();
    // Forget the waits that ended, so the set stays small.
    const live = new Set([...waits].map(([id, wait]) => `${id}:${wait.since}`));
    for (const key of this.nudged) if (!live.has(key)) this.nudged.delete(key);
    if (minutes === null || prefs.attention?.mode === 'pull') return;
    const due: AttentionEvent[] = [];
    for (const [sessionId, wait] of waits) {
      const key = `${sessionId}:${wait.since}`;
      if (this.nudged.has(key) || now - wait.since < minutes * 60_000) continue;
      this.nudged.add(key);
      due.push({ kind: 'nudge', sessionId, title: `Still waiting: ${this.attention.title(sessionId)}`, body: `${ATTENTION_LABEL[wait.state]}, waiting ${waitedText(now - wait.since)}` });
    }
    if (due.length) this.handle(due);
  }

  /** Every session that waits on you now, with the smoke test's made-up ones. */
  private waits(): Map<string, SessionAttention> {
    const waits = this.attention.attentions();
    for (const [id, wait] of this.smokeWaits) waits.set(id, wait);
    return waits;
  }

  /** The smoke test: made-up waiting sessions, for the badge and the nudge. Empty clears them. */
  smokeSetWaits(waits: Map<string, SessionAttention>): void {
    this.smokeWaits = waits;
    this.updateBadge();
  }

  /** The smoke test: what the Dock's badge says now, and a look for nudges at a given time. */
  smokeBadge(): number {
    return this.badgeNow;
  }

  smokeCheckNudges(now: number): void {
    this.checkNudges(now);
  }

  /** The Dock came back after it was hidden (Hide from the Dock while no window is open): its badge again. */
  refreshBadge(): void {
    this.updateBadge();
  }

  /** The badge, and whether the Dock's icon shows Claude working: both follow the sessions' states. */
  private updateBadge(): void {
    this.options.working?.(this.attention.working());
    const needsYou = this.attention.badge();
    this.options.counts?.({ working: this.attention.workingCount(), needsYou });
    // Settings › Attention: each waiting session whose state counts in the Dock. Settings › Notifications: due reminders
    // can count too (off by default).
    const prefs = this.options.alerts();
    const waiting = prefs.attention ? badgeCount(this.waits(), prefs.attention) : needsYou;
    const count = waiting + (prefs.notifications.badgeReminders ? this.reminded.size : 0);
    this.badgeNow = count;
    app.dock?.setBadge(count > 0 ? String(count) : '');
    // Windows has no badge count: a dot over the taskbar button says it instead.
    const win = this.options.window();
    if (process.platform === 'win32' && win && !win.isDestroyed()) {
      win.setOverlayIcon(count > 0 ? (this.dot ??= nativeImage.createFromBitmap(badgeDotBitmap(32), { width: 32, height: 32 })) : null, count > 0 ? badgeDescription(count) : '');
    }
    // Linux: the count on the launcher icon, where the desktop shows one (KDE Plasma, Ubuntu's dock).
    if (process.platform === 'linux') app.setBadgeCount(count);
  }
}
