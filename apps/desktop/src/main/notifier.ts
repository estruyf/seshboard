import { app, MessageChannelMain, nativeImage, Notification, type BrowserWindow, type NativeImage } from 'electron';
import { resolveSound } from '@seshboard/protocol/bridge';
import { createRpcClient, promptLabel, type ComputerNotify, type ComputersStatus, type Contract, type LaterItem, type PipelineRunState, type QueueAuto, type QueueStarted, type RemoteSessions, type RpcClient, type ScheduleRunEvent } from '@seshboard/protocol/client';
import { RemoteAttention } from './remoteAttention.ts';
import { mainPortTransport } from '../shared/mainPortTransport.ts';
import { alertFor, louder, type Alert, type AlertPrefs } from './alerts.ts';
import { Attention, type AttentionEvent } from './attention.ts';
import { CacheReminder, REMIND_BEFORE_MS, type CacheReminderPrefs } from './cacheReminder.ts';
import type { EngineProcess } from './engineProcess.ts';
import { queueHint } from './queueHint.ts';
import { scheduleAlerts } from './scheduleAlerts.ts';
import { triggerAlerts } from './triggerAlerts.ts';
import { pipelineAlerts, stepSessions } from './pipelineAlerts.ts';
import { SyncAlerts } from './syncAlerts.ts';
import type { SoundPlayer } from './sounds.ts';
import { badgeDescription, badgeDotBitmap } from './taskbarBadge.ts';

/** "09:00": when a missed reminder was for. */
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/** A recorded event: whether it was for the session on screen, and what it did with the settings at the time. */
export type RecordedAlert = AttentionEvent & { suppressed: boolean } & Alert;

export interface NotifierOptions {
  engine: EngineProcess;
  /** The main window: its taskbar button flashes, and carries the badge on Windows. */
  window: () => BrowserWindow | undefined;
  /** A Seshboard window (the main one or a pop-out) is in front and not minimized. */
  focused: () => boolean;
  /** The session the user is looking at in the window in front (reported by its renderer). */
  focusedSession: () => string | null;
  openSession: (sessionId: string) => void;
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

  constructor(private readonly options: NotifierOptions) {
    this.attention = new Attention({ external: options.showAllSessions });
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
  }

  /** Settings changed: the cache reminder may be due sooner or not at all. */
  prefsChanged(): void {
    this.cache.prefsChanged();
    // Due reminders may count in the badge now, or not any more.
    this.updateBadge();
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
      upserted.forEach((s) => this.attention.setTitle(s.id, s.title));
      const before = this.reminded.size;
      for (const s of upserted) this.trackReminder(s);
      for (const id of removed) this.reminded.delete(id);
      if (this.reminded.size !== before) this.updateBadge();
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
          this.attention.setTitle(s.id, s.title);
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
    return alertFor(event.kind, suppressed, this.options.alerts());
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
    const prefs = this.options.alerts();
    let sound: Alert['sound'] = null;
    for (const event of events) {
      if (event.kind === 'finished' && this.steps.has(event.sessionId)) continue;
      // Already looking at it: no need to interrupt, with a notification or a sound.
      const suppressed = !test && focused && this.options.focusedSession() === event.sessionId;
      const alert = alertFor(event.kind, suppressed, prefs);
      if (this.options.record) {
        this.options.record({ ...event, suppressed, ...alert });
        continue;
      }
      if (suppressed) continue;
      if (alert.notify && Notification.isSupported()) {
        // A finished turn says what is next in the queue there, rather than a second notification.
        const outcome = this.queue.auto.outcomes.find((o) => o.sessionId === event.sessionId)?.outcome ?? null;
        const hint = event.kind === 'finished' ? queueHint(this.queue.items, this.queue.started, { sessionId: event.sessionId, cwd: event.cwd ?? null, outcome }) : null;
        // With sounds on, the sound is ours (its volume applies, and it plays with notifications off too), so the
        // system's own notification sound (Windows plays one) would be a second one.
        const icon = this.options.notificationIcon?.();
        const notification = new Notification({ title: event.title, body: hint ? `${event.body}\n${hint}` : event.body, silent: prefs.sounds.enabled, ...(icon ? { icon } : {}) });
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
      // The Dock and the taskbar stay independent of the notification setting, like the badge.
      if (event.kind === 'needs-you' && !focused && !test) {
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

  /** The Dock came back after it was hidden (Hide from the Dock while no window is open): its badge again. */
  refreshBadge(): void {
    this.updateBadge();
  }

  /** The badge, and whether the Dock's icon shows Claude working: both follow the sessions' states. */
  private updateBadge(): void {
    this.options.working?.(this.attention.working());
    const needsYou = this.attention.badge();
    this.options.counts?.({ working: this.attention.workingCount(), needsYou });
    // Settings › Notifications: due reminders can count too (off by default: the badge is what needs you).
    const count = needsYou + (this.options.alerts().notifications.badgeReminders ? this.reminded.size : 0);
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
