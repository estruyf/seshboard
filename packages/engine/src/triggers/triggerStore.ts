import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  ActiveHours,
  effectiveMaxAtOnce,
  StateLabels,
  Trigger,
  TRIGGER_EVENTS_KEPT,
  TRIGGER_REASON_MAX,
  TRIGGER_VERSIONS_KEPT,
  TRIGGER_WATCHED_KEPT,
  TriggerDraft,
  TriggerEvent,
  TriggerSave,
  TriggerSession,
  TriggerSource,
  TriggerStart,
  TriggerVersion,
  type FoundEvent,
  type SeenState,
  isSeenValue,
  type TriggerEventStatus,
  type TriggerVersionBy,
} from '@seshboard/protocol';

interface Row {
  id: string;
  project_root: string;
  name: string;
  source_json: string;
  prompt: string;
  draft_json: string;
  start_json: string | null;
  max_at_once: number;
  max_waiting: number;
  waiting: string;
  priority: string;
  interval_min: number;
  state_labels_json: string;
  assign_on_pickup: number;
  done_when_finished: number;
  paused: number;
  paused_reason: string | null;
  failures: number;
  last_error: string | null;
  blocked_until: number | null;
  last_checked_at: number | null;
  seeded_at: number | null;
  seen_json: string | null;
  skip_before: number | null;
  copied_from: string | null;
  skip_since: number | null;
  paused_at: number | null;
  after_pause: string;
  watch_only: number;
  active_hours: string | null;
  created_at: number;
  updated_at: number;
}

interface EventRow {
  id: string;
  trigger_id: string;
  key: string;
  kind: string;
  title: string;
  url: string;
  fields_json: string;
  context: string | null;
  status: string;
  reason: string | null;
  session_id: string | null;
  run_id: string | null;
  item_id: string | null;
  label: string | null;
  reassigned_to: string | null;
  done_at: number | null;
  created_at: number;
  started_at: number | null;
  item_at: number | null;
  queued_prompt: string | null;
  start_tries: number | null;
}

interface VersionRow {
  id: string;
  trigger_id: string;
  at: number;
  made_by: string;
  trigger_json: string;
}

/**
 * A trigger as a version keeps it: what you edit (its choice after a pause too, like its waiting list), without what
 * Seshboard keeps about its checks, and without its switch (`paused`), its Watch only and its priority, which change with no version and which a restore leaves as they are. Built field
 * by field, so two versions with the same choices compare as the same text.
 */
export function versionFields(trigger: Trigger | TriggerSave): TriggerSave {
  return {
    id: trigger.id,
    projectRoot: trigger.projectRoot,
    name: trigger.name,
    source: trigger.source,
    prompt: trigger.prompt,
    start: trigger.start,
    draft: trigger.draft,
    maxAtOnce: trigger.maxAtOnce,
    waiting: trigger.waiting,
    afterPause: trigger.afterPause,
    // Only when set, so a version from before active hours still compares as the same text.
    ...(trigger.activeHours ? { activeHours: trigger.activeHours } : {}),
    maxWaiting: trigger.maxWaiting,
    intervalMinutes: trigger.intervalMinutes,
    stateLabels: trigger.stateLabels,
    assignOnPickUp: trigger.assignOnPickUp,
    doneWhenFinished: trigger.doneWhenFinished,
    copiedFrom: trigger.copiedFrom,
  };
}

/** An event with what Claude gets to read about it, which the windows don't need. */
export interface StoredEvent {
  event: TriggerEvent;
  context: string | null;
  /** When its item was opened on GitHub (a run's creation time); null when it isn't known (an event from before). */
  itemAt?: number | null;
  /** The filled prompt it went on the queue with, while it is queued; null when not known. */
  queuedPrompt?: string | null;
}

/** What a check changes on its trigger. */
export interface CheckResult {
  at: number;
  /** A check that worked: what it saw, and the count of failures back to 0. */
  seen?: SeenState;
  seeded?: boolean;
  /** A check that failed: the reason, counted. */
  error?: string;
  /** Stop checking until then (a rate limit). */
  blockedUntil?: number | null;
}

/**
 * Event triggers (#180), kept in `triggers`, `trigger_events` and `trigger_sessions`: user data, so they survive a
 * cache rebuild. A trigger's source, draft and state labels are JSON on its row, with what its last check saw
 * (`seen_json`). Events are one row per key; a key that matches again (an issue labelled again) takes its row over,
 * while the session it started keeps its own line in `trigger_sessions`.
 */
export class TriggerStore {
  private readonly statements;

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {
    this.statements = {
      all: db.prepare('SELECT * FROM triggers ORDER BY created_at, rowid'),
      inProject: db.prepare('SELECT * FROM triggers WHERE project_root = ? ORDER BY created_at, rowid'),
      one: db.prepare('SELECT * FROM triggers WHERE id = ?'),
      upsert: db.prepare(`
        INSERT INTO triggers (id, project_root, name, source_json, prompt, draft_json, start_json, max_at_once, max_waiting, waiting, priority, interval_min, state_labels_json,
          assign_on_pickup, done_when_finished, copied_from, paused, paused_reason, failures, last_error, blocked_until, last_checked_at, seeded_at, seen_json, created_at, updated_at, after_pause, active_hours, watch_only)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET project_root = excluded.project_root, name = excluded.name, source_json = excluded.source_json,
          prompt = excluded.prompt, draft_json = excluded.draft_json, start_json = excluded.start_json, max_at_once = excluded.max_at_once, max_waiting = excluded.max_waiting, waiting = excluded.waiting, priority = excluded.priority,
          interval_min = excluded.interval_min, state_labels_json = excluded.state_labels_json, assign_on_pickup = excluded.assign_on_pickup, done_when_finished = excluded.done_when_finished, copied_from = excluded.copied_from,
          paused = excluded.paused, paused_reason = excluded.paused_reason, failures = excluded.failures, last_error = excluded.last_error,
          blocked_until = excluded.blocked_until, last_checked_at = excluded.last_checked_at, seeded_at = excluded.seeded_at,
          seen_json = excluded.seen_json, created_at = excluded.created_at, updated_at = excluded.updated_at, after_pause = excluded.after_pause, active_hours = excluded.active_hours, watch_only = excluded.watch_only`),
      setPaused: db.prepare('UPDATE triggers SET paused = ?, paused_reason = ?, failures = ?, last_error = ?, blocked_until = NULL, seeded_at = ?, seen_json = ?, updated_at = ? WHERE id = ?'),
      setPriority: db.prepare('UPDATE triggers SET priority = ?, updated_at = ? WHERE id = ?'),
      rename: db.prepare('UPDATE triggers SET name = ?, updated_at = ? WHERE id = ?'),
      setCopiedFrom: db.prepare('UPDATE triggers SET copied_from = ? WHERE id = ?'),
      skip: db.prepare('UPDATE triggers SET skip_since = ?, skip_before = ? WHERE id = ?'),
      setPausedAt: db.prepare('UPDATE triggers SET paused_at = ? WHERE id = ?'),
      refreshEvent: db.prepare('UPDATE trigger_events SET title = ?, url = ?, fields_json = ?, context = COALESCE(?, context) WHERE id = ?'),
      // Per event: a start that failed and was tried again is one start of the day, not three.
      startsSince: db.prepare('SELECT COUNT(DISTINCT event_id) AS n FROM trigger_sessions WHERE at >= ?'),
      checked: db.prepare('UPDATE triggers SET last_checked_at = ?, failures = 0, last_error = NULL, blocked_until = NULL, seen_json = ?, seeded_at = COALESCE(seeded_at, ?), skip_since = NULL, skip_before = NULL WHERE id = ?'),
      failed: db.prepare('UPDATE triggers SET last_checked_at = ?, failures = failures + 1, last_error = ?, blocked_until = ? WHERE id = ?'),
      setSeen: db.prepare('UPDATE triggers SET seen_json = ? WHERE id = ?'),
      blocked: db.prepare('UPDATE triggers SET last_checked_at = ?, last_error = ?, blocked_until = ? WHERE id = ?'),
      setProfile: db.prepare("UPDATE triggers SET draft_json = json_set(draft_json, '$.profileId', ?) WHERE id = ?"),
      setVersionsProfile: db.prepare("UPDATE trigger_versions SET trigger_json = json_set(trigger_json, '$.draft.profileId', ?) WHERE trigger_id = ? AND json_extract(trigger_json, '$.draft.profileId') = ?"),
      remove: db.prepare('DELETE FROM triggers WHERE id = ?'),
      removeVersions: db.prepare('DELETE FROM trigger_versions WHERE trigger_id = ?'),
      markCleared: db.prepare('INSERT OR IGNORE INTO trigger_cleared_versions (version_id, trigger_id, cleared_at) SELECT id, trigger_id, ? FROM trigger_versions WHERE trigger_id = ?'),
      isCleared: db.prepare('SELECT 1 FROM trigger_cleared_versions WHERE version_id = ?'),
      versionsOf: db.prepare('SELECT * FROM trigger_versions WHERE trigger_id = ? ORDER BY rowid DESC'),
      allVersions: db.prepare('SELECT * FROM trigger_versions ORDER BY trigger_id, rowid DESC'),
      version: db.prepare('SELECT * FROM trigger_versions WHERE id = ?'),
      newestVersion: db.prepare('SELECT * FROM trigger_versions WHERE trigger_id = ? ORDER BY rowid DESC LIMIT 1'),
      addVersion: db.prepare('INSERT OR IGNORE INTO trigger_versions (id, trigger_id, at, made_by, trigger_json) VALUES (?, ?, ?, ?, ?)'),
      pruneVersions: db.prepare(`
        DELETE FROM trigger_versions WHERE trigger_id = ? AND id NOT IN (
          SELECT id FROM trigger_versions WHERE trigger_id = ? ORDER BY rowid DESC LIMIT ?
        )`),
      removeEvents: db.prepare('DELETE FROM trigger_events WHERE trigger_id = ?'),
      events: db.prepare('SELECT * FROM trigger_events ORDER BY created_at, rowid'),
      eventsOf: db.prepare('SELECT * FROM trigger_events WHERE trigger_id = ? ORDER BY created_at, rowid'),
      event: db.prepare('SELECT * FROM trigger_events WHERE id = ?'),
      eventByKey: db.prepare('SELECT * FROM trigger_events WHERE trigger_id = ? AND key = ?'),
      eventOfSession: db.prepare('SELECT * FROM trigger_events WHERE session_id = ?'),
      eventOfItem: db.prepare('SELECT * FROM trigger_events WHERE item_id = ?'),
      eventOfRun: db.prepare('SELECT * FROM trigger_events WHERE run_id = ?'),
      startedRefs: db.prepare("SELECT id, trigger_id, session_id, run_id FROM trigger_events WHERE status = 'started'"),
      insertEvent: db.prepare(`
        INSERT INTO trigger_events (id, trigger_id, key, kind, title, url, fields_json, context, status, reason, session_id, item_id, label, reassigned_to, created_at, started_at, item_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, NULL, ?)
        ON CONFLICT (trigger_id, key) DO UPDATE SET id = excluded.id, kind = excluded.kind, title = excluded.title, url = excluded.url,
          fields_json = excluded.fields_json, context = excluded.context, status = excluded.status, reason = excluded.reason, session_id = NULL,
          run_id = NULL, item_id = NULL, label = NULL, reassigned_to = NULL, done_at = NULL, created_at = excluded.created_at, started_at = NULL, item_at = excluded.item_at,
          queued_prompt = NULL, start_tries = 0, failed_at = NULL
        WHERE trigger_events.status NOT IN ('waiting', 'queued')`),
      setStatus: db.prepare("UPDATE trigger_events SET status = ?, reason = ?, session_id = COALESCE(?, session_id), run_id = COALESCE(?, run_id), item_id = ?, started_at = COALESCE(?, started_at), failed_at = CASE WHEN ? = 'failed' THEN ? ELSE failed_at END WHERE id = ?"),
      setLabel: db.prepare('UPDATE trigger_events SET label = ? WHERE id = ?'),
      setStartTries: db.prepare('UPDATE trigger_events SET start_tries = ? WHERE id = ?'),
      setQueuedPrompt: db.prepare('UPDATE trigger_events SET queued_prompt = ? WHERE id = ?'),
      setDone: db.prepare('UPDATE trigger_events SET done_at = ? WHERE id = ?'),
      setReassigned: db.prepare('UPDATE trigger_events SET reassigned_to = ? WHERE id = ?'),
      setFields: db.prepare('UPDATE trigger_events SET fields_json = ? WHERE id = ?'),
      pruneWatched: db.prepare(`
        DELETE FROM trigger_events WHERE trigger_id = ? AND status = 'watched' AND id NOT IN (
          SELECT id FROM trigger_events WHERE trigger_id = ? AND status = 'watched' ORDER BY created_at DESC, rowid DESC LIMIT ?
        )`),
      overflow: db.prepare(`SELECT * FROM trigger_events WHERE trigger_id = ? AND status NOT IN ('waiting', 'queued', 'watched') ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?`),
      deleteEvent: db.prepare('DELETE FROM trigger_events WHERE id = ?'),
      forgetSessions: db.prepare('DELETE FROM trigger_sessions WHERE trigger_id = ?'),
      sessions: db.prepare('SELECT session_id, trigger_id, event_id, trigger_name, kind, ref, url, at FROM trigger_sessions ORDER BY at, rowid'),
      sessionsOf: db.prepare('SELECT session_id, trigger_id, event_id, trigger_name, kind, ref, url, at FROM trigger_sessions WHERE trigger_id = ? AND at >= ? ORDER BY at, rowid'),
      // Events from before `failed_at` fall back to their start, then to when they were found.
      failedSince: db.prepare("SELECT id FROM trigger_events WHERE trigger_id = ? AND status = 'failed' AND COALESCE(failed_at, started_at, created_at) >= ?"),
      addSession: db.prepare(`INSERT INTO trigger_sessions (session_id, trigger_id, event_id, trigger_name, kind, ref, url, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (session_id) DO NOTHING`),
    };
  }

  list(): Trigger[] {
    return this.rows(this.statements.all.all() as unknown as Row[]);
  }

  /** The triggers of one project, oldest first. */
  inProject(root: string): Trigger[] {
    return this.rows(this.statements.inProject.all(root) as unknown as Row[]);
  }

  get(id: string): Trigger | null {
    const row = this.statements.one.get(id) as unknown as Row | undefined;
    return row ? toTrigger(row) : null;
  }

  /** What a trigger's last check saw: plain marks (rows from before), or marks with the review they were based on. */
  seen(id: string): SeenState {
    const row = this.statements.one.get(id) as unknown as Row | undefined;
    const value = row?.seen_json ? safeJson(row.seen_json) : null;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, SeenState[string]] => isSeenValue(entry[1])));
  }

  /**
   * Marks one key of what the trigger saw, without a check (a state label Seshboard took off). A plain mark keeps the
   * review the key was based on, so a pull request released this way still starts when it asks again after a review.
   */
  setSeen(id: string, key: string, state: SeenState[string]): void {
    if (!this.get(id)) return;
    const seen = this.seen(id);
    const before = seen[key];
    const value = typeof state === 'string' && typeof before === 'object' ? { mark: state, reviewedAt: before.reviewedAt } : state;
    this.statements.setSeen.run(JSON.stringify({ ...seen, [key]: value }), id);
  }

  /**
   * Creates a trigger or changes one. Bypassing permissions is refused (the schema has no such mode). In the project's
   * folder it allows one session at a time. A new trigger, or one whose source changed, looks again before it starts
   * anything: what matches then is marked as seen. Resuming it here clears the reason Seshboard paused it for, and
   * deals with what came in while it was paused as `setPaused` does (`defaults.onResume` for a trigger on `default`).
   * A save without `waiting`, `priority`, `afterPause`, `watchOnly`, `activeHours` or `copiedFrom` keeps the trigger's own; a new one gets
   * `defaults.waiting` (Triggers settings), else a list, is Normal, on `default`, runs for real, and no copy.
   */
  save(input: TriggerSave, defaults: { waiting?: Trigger['waiting']; onResume?: 'start' | 'skip' } = {}, by: TriggerVersionBy | null = 'you'): Trigger {
    const parsed = TriggerSave.parse(input);
    const before = parsed.id ? this.get(parsed.id) : null;
    const now = this.now();
    const sourceChanged = !before || JSON.stringify(before.source) !== JSON.stringify(parsed.source);
    const resumed = !!before?.paused && !parsed.paused;
    // Resumed with its source as it was and seen before: it keeps what it saw, as a resume does.
    const keepsSeen = resumed && !sourceChanged && before?.seededAt !== null;
    const fresh = sourceChanged || (resumed && !keepsSeen);
    const pausedSince = before ? this.pausedAt(before.id) : null;
    const trigger = Trigger.parse({
      ...parsed,
      id: parsed.id ?? randomUUID(),
      waiting: parsed.waiting ?? before?.waiting ?? defaults.waiting ?? 'list',
      priority: parsed.priority ?? before?.priority ?? 'normal',
      copiedFrom: parsed.copiedFrom !== undefined ? parsed.copiedFrom : (before?.copiedFrom ?? null),
      afterPause: parsed.afterPause ?? before?.afterPause ?? 'default',
      watchOnly: parsed.watchOnly ?? before?.watchOnly ?? false,
      activeHours: parsed.activeHours !== undefined ? parsed.activeHours : (before?.activeHours ?? null),
      maxAtOnce: effectiveMaxAtOnce({ maxAtOnce: parsed.maxAtOnce, draft: parsed.draft, start: parsed.start }),
      pausedReason: parsed.paused ? (before?.pausedReason ?? null) : null,
      failures: parsed.paused || resumed ? 0 : (before?.failures ?? 0),
      lastError: resumed ? null : (before?.lastError ?? null),
      blockedUntil: resumed ? null : (before?.blockedUntil ?? null),
      lastCheckedAt: fresh ? null : (before?.lastCheckedAt ?? null),
      seededAt: fresh ? null : (before?.seededAt ?? null),
      createdAt: before?.createdAt ?? now,
      updatedAt: now,
    });
    // One from before its history (or brought back after a restart) has none yet: what it was comes first, so this save can be undone.
    if (by && before) this.keepCurrent(before.id);
    this.write(trigger, fresh ? null : this.seen(trigger.id));
    if (trigger.paused !== !!before?.paused) this.statements.setPausedAt.run(trigger.paused ? now : null, trigger.id);
    if (keepsSeen && resumeChoice(trigger, defaults.onResume) === 'skip') this.skip(trigger.id, pausedSince, now);
    if (by) this.recordVersion(trigger.id, by);
    return trigger;
  }

  /**
   * The same profile under another id (device sync matched it here), in its versions too, so it is no change: nothing
   * is added to its history and it keeps what it has seen.
   */
  setProfile(id: string, profileId: string): void {
    const before = this.get(id)?.draft.profileId;
    if (!before || before === profileId) return;
    this.statements.setProfile.run(profileId, id);
    this.statements.setVersionsProfile.run(profileId, id, before);
  }

  /**
   * A trigger with no history yet keeps what it is now as its first version (by you, at its last change), before
   * something changes it. Nothing for a trigger that has a history, or is gone.
   */
  keepCurrent(id: string): void {
    const trigger = this.get(id);
    if (!trigger || this.statements.newestVersion.get(id)) return;
    this.statements.addVersion.run(randomUUID(), id, trigger.updatedAt, 'you', JSON.stringify(versionFields(trigger)));
  }

  /**
   * Keeps the trigger as it is now as a version in its history, with who made it. Nothing when it is gone, or when its
   * choices are the same as the newest version's (a save that changed nothing). Only the last `TRIGGER_VERSIONS_KEPT`
   * stay. Null when nothing was recorded.
   */
  recordVersion(id: string, by: TriggerVersionBy): TriggerVersion | null {
    const trigger = this.get(id);
    if (!trigger) return null;
    const fields = JSON.stringify(versionFields(trigger));
    const newest = this.statements.newestVersion.get(id) as unknown as VersionRow | undefined;
    if (newest?.trigger_json === fields) return null;
    const versionId = randomUUID();
    this.statements.addVersion.run(versionId, id, this.now(), by, fields);
    this.statements.pruneVersions.run(id, id, TRIGGER_VERSIONS_KEPT);
    return this.version(versionId);
  }

  /** A trigger's versions, newest first: by when they were made here, not by `at`, which is what a version says it was made at. */
  history(id: string): TriggerVersion[] {
    return (this.statements.versionsOf.all(id) as unknown as VersionRow[]).flatMap((row) => toVersion(row) ?? []);
  }

  /**
   * Removes every version of a trigger; the trigger stays as it is. Its next change keeps what it is then as the first.
   * The removed versions are remembered by id, so `addVersions` (an older backup's history) never brings them back.
   */
  clearHistory(id: string): void {
    this.atomically(() => {
      this.statements.markCleared.run(this.now(), id);
      this.statements.removeVersions.run(id);
    });
  }

  /** Every trigger's versions (for a backup), each trigger's newest first. */
  allVersions(): TriggerVersion[] {
    return (this.statements.allVersions.all() as unknown as VersionRow[]).flatMap((row) => toVersion(row) ?? []);
  }

  version(id: string): TriggerVersion | null {
    const row = this.statements.version.get(id) as unknown as VersionRow | undefined;
    return row ? toVersion(row) : null;
  }

  /**
   * Puts versions back (Undo of a delete, a backup's history): those already kept stay, and each trigger keeps its
   * newest `TRIGGER_VERSIONS_KEPT`. Given newest first, as `history` returns them; they go in oldest first, so a version
   * made after (an import's) comes before them in the history. Which is newest is the order they are added in here,
   * never their `at` (another computer's clock). The caller says which triggers they are for.
   */
  addVersions(versions: readonly TriggerVersion[]): void {
    const touched = new Set<string>();
    for (const v of [...versions].reverse()) {
      // A version Clear history removed stays removed, also when an older backup still has it.
      if (this.statements.isCleared.get(v.id)) continue;
      // Written as a save writes it (`versionFields`), so the next save that changes nothing matches it.
      this.statements.addVersion.run(v.id, v.triggerId, v.at, v.by, JSON.stringify(versionFields({ ...v.trigger, id: v.triggerId })));
      touched.add(v.triggerId);
    }
    for (const id of touched) this.statements.pruneVersions.run(id, id, TRIGGER_VERSIONS_KEPT);
  }

  /**
   * Puts a deleted trigger back as it was (Undo), with its events (and the prompt a queued one was queued with); it
   * looks again before it starts anything.
   */
  restore(trigger: Trigger, events: readonly StoredEvent[] = []): Trigger {
    const parsed = Trigger.parse({ ...trigger, seededAt: null, lastCheckedAt: null });
    // All or nothing: one event that can't go in leaves no trigger behind with some of its events.
    return this.atomically(() => {
      this.write(parsed, null);
      for (const { event, context, itemAt, queuedPrompt } of events) {
        if (event.triggerId !== parsed.id) continue;
        this.statements.insertEvent.run(event.id, event.triggerId, event.key, event.kind, event.title, event.url, JSON.stringify(event.fields), context, event.status, event.reason, event.createdAt, itemAt ?? null);
        this.statements.setStatus.run(event.status, event.reason, event.sessionId, event.runId, event.itemId, event.startedAt, event.status, null, event.id);
        if (event.label) this.statements.setLabel.run(event.label, event.id);
        if (event.startTries) this.statements.setStartTries.run(event.startTries, event.id);
        if (event.doneAt !== null) this.statements.setDone.run(event.doneAt, event.id);
        // A queued one keeps the prompt it was queued with, so an edit of its item is still told apart.
        if (queuedPrompt) this.statements.setQueuedPrompt.run(queuedPrompt, event.id);
      }
      return this.get(parsed.id)!;
    });
  }

  /**
   * Runs `fn` in one transaction: when it throws, none of its writes stay. Inside one already (a settings import's), it
   * runs as part of that one, which rolls back as a whole.
   */
  atomically<T>(fn: () => T): T {
    if (this.db.isTransaction) return fn();
    this.db.exec('BEGIN');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /**
   * Pauses (with Seshboard's reason, or null when you paused it) or resumes. Resumed, it keeps what it saw before the
   * pause. With `start` (the default) its next check finds what came in meanwhile; with `skip` that check marks what
   * changed while it was paused as seen (`skip`), so what was there before and never recorded, and what comes in from
   * now on, starts. A trigger whose `afterPause` is `start` or `skip` follows that instead of `onResume`, except on an
   * Undo (`undo`: as if it was never paused). `heldSince` turns when it was paused into when it was held off, when a
   * switch held it too (`TriggerWatcher.heldSince`). Resuming one that isn't paused changes nothing. Null when it is gone.
   */
  setPaused(
    id: string,
    paused: boolean,
    reason: string | null = null,
    onResume: 'start' | 'skip' = 'start',
    options: { undo?: boolean; heldSince?: (pausedAt: number | null) => number | null } = {},
  ): Trigger | null {
    const before = this.get(id);
    if (!before) return null;
    if (!paused && !before.paused) return before;
    const now = this.now();
    if (paused) {
      this.statements.setPaused.run(1, reason, before.failures, before.lastError, before.seededAt, JSON.stringify(this.seen(id)), now, id);
      // Paused again (a reason added): it was off since the first time.
      if (!before.paused) this.statements.setPausedAt.run(now, id);
      return this.get(id);
    }
    const pausedAt = this.pausedAt(id);
    const since = options.heldSince ? options.heldSince(pausedAt) : pausedAt;
    if (before.seededAt !== null) {
      this.statements.setPaused.run(0, null, 0, null, before.seededAt, JSON.stringify(this.seen(id)), now, id);
      if ((options.undo ? onResume : resumeChoice(before, onResume)) === 'skip') this.skip(id, since, now);
    } else this.statements.setPaused.run(0, null, 0, null, null, null, now, id);
    this.statements.setPausedAt.run(null, id);
    return this.get(id);
  }

  /** Changes only a trigger's priority: nothing about its checks, its pause or what it saw. Null when it is gone. */
  setPriority(id: string, priority: Trigger['priority']): Trigger | null {
    if (!this.get(id)) return null;
    this.statements.setPriority.run(priority, this.now(), id);
    return this.get(id);
  }

  /** Changes only a trigger's name (device sync brings a new one): nothing about its checks or its pause. */
  rename(id: string, name: string): Trigger | null {
    if (!this.get(id)) return null;
    this.statements.rename.run(name, this.now(), id);
    return this.get(id);
  }

  /**
   * Changes only where a copy came from (an import that brings nothing else new): nothing about its checks, its pause
   * or when it changed. Null when it is gone.
   */
  setCopiedFrom(id: string, copiedFrom: Trigger['copiedFrom']): Trigger | null {
    if (!this.get(id)) return null;
    this.statements.setCopiedFrom.run(copiedFrom ? JSON.stringify(copiedFrom) : null, id);
    return this.get(id);
  }

  /** When a paused trigger was paused; null when it isn't, or was paused before this was kept. */
  pausedAt(id: string): number | null {
    return (this.statements.one.get(id) as unknown as Row | undefined)?.paused_at ?? null;
  }

  /**
   * Skip, when a trigger (or a switch above it) goes on again: its next check that reads its source marks what changed
   * from `since` (when it went off; null: from the start) to `until` (when it went on) as seen, however long that check
   * is in coming (gh offline, outside active hours). What was there before it went off and never recorded (no slot
   * free) is still found. A Skip its check hasn't dealt with yet widens to cover both.
   */
  skip(id: string, since: number | null, until: number): void {
    const pending = this.skipRange(id);
    const from = pending ? (pending.since === null || since === null ? null : Math.min(pending.since, since)) : since;
    this.statements.skip.run(from, Math.max(pending?.until ?? until, until), id);
  }

  /** The time a Skip its next check still has to deal with covers, or null. */
  skipRange(id: string): { since: number | null; until: number } | null {
    const row = this.statements.one.get(id) as unknown as Row | undefined;
    return row && row.skip_before !== null ? { since: row.skip_since ?? null, until: row.skip_before } : null;
  }

  /** How many events triggers started sessions (or runs) for since `at`, also those of deleted triggers. */
  startsSince(at: number): number {
    return (this.statements.startsSince.get(at) as { n: number } | undefined)?.n ?? 0;
  }

  /** What an event says now, read again before it starts: its title, link and fields (and text, when read). */
  refreshEvent(id: string, found: Pick<FoundEvent, 'title' | 'url' | 'fields' | 'context'>): TriggerEvent | null {
    this.statements.refreshEvent.run(found.title.slice(0, 500), found.url.slice(0, 1000), JSON.stringify(clipFields(found.fields)), found.context?.slice(0, 20_000) ?? null, id);
    return this.event(id)?.event ?? null;
  }

  /** Records a check: one that worked (what it saw) or one that failed (counted, with its reason). */
  checked(id: string, result: CheckResult): Trigger | null {
    if (result.error !== undefined) this.statements.failed.run(result.at, result.error.slice(0, 300), result.blockedUntil ?? null, id);
    else this.statements.checked.run(result.at, JSON.stringify(result.seen ?? {}), result.seeded ? result.at : null, id);
    return this.get(id);
  }

  /** A rate limit: no checks until `until`. Not counted as a failure, so it never pauses the trigger. */
  blocked(id: string, at: number, until: number, message: string): void {
    this.statements.blocked.run(at, message.slice(0, 300), until, id);
  }

  /** Deletes a trigger, its events and its history. The sessions it started keep their bolt and their line. */
  remove(id: string): void {
    this.statements.remove.run(id);
    this.statements.removeEvents.run(id);
    this.statements.removeVersions.run(id);
  }

  /**
   * Every event, oldest first: the last `TRIGGER_EVENTS_KEPT` of each trigger, everything waiting or queued, busy ones,
   * and the last `TRIGGER_WATCHED_KEPT` watched.
   */
  events(): TriggerEvent[] {
    return (this.statements.events.all() as unknown as EventRow[]).flatMap((row) => toEvent(row)?.event ?? []);
  }

  /** A trigger's events with what Claude gets to read, oldest first (for Undo, and the watcher). */
  eventsOf(triggerId: string): StoredEvent[] {
    return (this.statements.eventsOf.all(triggerId) as unknown as EventRow[]).flatMap((row) => toEvent(row) ?? []);
  }

  event(id: string): StoredEvent | null {
    const row = this.statements.event.get(id) as unknown as EventRow | undefined;
    return row ? toEvent(row) : null;
  }

  eventByKey(triggerId: string, key: string): StoredEvent | null {
    const row = this.statements.eventByKey.get(triggerId, key) as unknown as EventRow | undefined;
    return row ? toEvent(row) : null;
  }

  /** The event a session works on. */
  eventOfSession(sessionId: string): StoredEvent | null {
    const row = this.statements.eventOfSession.get(sessionId) as unknown as EventRow | undefined;
    return row ? toEvent(row) : null;
  }

  /**
   * Every started event's session or run, without reading the events whole: what the cap over all triggers asks at
   * each start (`TriggerWatcher.capCounts`), cheap even with every trigger's last events kept.
   */
  startedRefs(): Array<{ id: string; triggerId: string; sessionId: string | null; runId: string | null }> {
    return (this.statements.startedRefs.all() as Array<{ id: string; trigger_id: string; session_id: string | null; run_id: string | null }>).map((row) => ({
      id: row.id,
      triggerId: row.trigger_id,
      sessionId: row.session_id,
      runId: row.run_id,
    }));
  }

  /** The event a pipeline run works on. */
  eventOfRun(runId: string): StoredEvent | null {
    const row = this.statements.eventOfRun.get(runId) as unknown as EventRow | undefined;
    return row ? toEvent(row) : null;
  }

  /** The event a queued item came from. */
  eventOfItem(itemId: string): StoredEvent | null {
    const row = this.statements.eventOfItem.get(itemId) as unknown as EventRow | undefined;
    return row ? toEvent(row) : null;
  }

  /**
   * Records an event a check found, as `status` (`waiting` or `skipped`). One row per key: a key that comes back
   * (an issue that matches again) takes its row over, starting fresh. Old events past the last
   * `TRIGGER_EVENTS_KEPT` go; waiting and queued ones stay, and so do those `busy` says still work (their labels, Done
   * and the count of what is busy follow them). Watched events have their own last `TRIGGER_WATCHED_KEPT`.
   */
  addEvent(triggerId: string, found: FoundEvent, status: TriggerEventStatus, reason: string | null = null, at = this.now(), busy: (event: TriggerEvent) => boolean = () => false): TriggerEvent {
    const id = randomUUID();
    this.statements.insertEvent.run(id, triggerId, found.key, found.kind, found.title.slice(0, 500), found.url.slice(0, 1000), JSON.stringify(clipFields(found.fields)), found.context?.slice(0, 20_000) ?? null, status, reason, at, found.at > 0 ? found.at : null);
    this.statements.pruneWatched.run(triggerId, triggerId, TRIGGER_WATCHED_KEPT);
    for (const row of this.statements.overflow.all(triggerId, TRIGGER_EVENTS_KEPT) as unknown as EventRow[]) {
      const old = toEvent(row)?.event;
      if (!old || !busy(old)) this.statements.deleteEvent.run(row.id);
    }
    // A key that still waits or is held in the queue is never taken over: it would start twice.
    return (this.event(id) ?? this.eventByKey(triggerId, found.key))!.event;
  }

  /** Moves an event on: started (with its session or run), queued (with its item), skipped or replaced (with why). */
  setStatus(id: string, status: TriggerEventStatus, extra: { reason?: string | null; sessionId?: string | null; runId?: string | null; itemId?: string | null; startedAt?: number | null } = {}): TriggerEvent | null {
    this.statements.setStatus.run(status, clipReason(extra.reason ?? null), extra.sessionId ?? null, extra.runId ?? null, extra.itemId ?? null, extra.startedAt ?? null, status, this.now(), id);
    return this.event(id)?.event ?? null;
  }

  /**
   * How many starts of the event failed, counted up by the watcher. A start that works keeps the count: its worktree can
   * still fail after the session opened. The item matching again counts from 0 (`addEvent`).
   */
  setStartTries(id: string, tries: number): void {
    this.statements.setStartTries.run(tries, id);
  }

  /** The filled prompt the event went on the queue with, to tell later whether the item's prompt was edited. */
  setQueuedPrompt(id: string, prompt: string): void {
    this.statements.setQueuedPrompt.run(prompt, id);
  }

  /** The state label Seshboard put on the event's issue last. */
  setLabel(id: string, label: string | null): void {
    this.statements.setLabel.run(label, id);
  }

  /** Seshboard moved the event's session (or run) to Done at `at`. */
  setDone(id: string, at: number): void {
    this.statements.setDone.run(at, id);
  }

  setReassigned(id: string, login: string | null): void {
    this.statements.setReassigned.run(login, id);
  }

  setFields(id: string, fields: Record<string, string>): void {
    this.statements.setFields.run(JSON.stringify(clipFields(fields)), id);
  }

  /** A trigger started this session for this event. */
  addSession(link: TriggerSession): void {
    this.statements.addSession.run(link.sessionId, link.triggerId, link.eventId, link.triggerName, link.kind, link.ref, link.url, link.at);
  }

  /** Forgets which sessions a trigger started (the screenshot tour's demo triggers, taken out again). */
  forgetSessions(triggerId: string): void {
    this.statements.forgetSessions.run(triggerId);
  }

  /** The sessions triggers started (also those of deleted triggers: they still came from one). */
  sessions(): TriggerSession[] {
    return this.links(this.statements.sessions.all());
  }

  /** The sessions and runs one trigger started since `since`, oldest first. */
  sessionsOf(triggerId: string, since: number): TriggerSession[] {
    return this.links(this.statements.sessionsOf.all(triggerId, since));
  }

  /**
   * The ids of a trigger's events whose start failed since `since` (by when it failed). Only what is still kept: a
   * trigger keeps its last `TRIGGER_EVENTS_KEPT` events.
   */
  failedSince(triggerId: string, since: number): string[] {
    return (this.statements.failedSince.all(triggerId, since) as Array<{ id: string }>).map((row) => row.id);
  }

  private links(rows: unknown[]): TriggerSession[] {
    return (rows as unknown as Array<{ session_id: string; trigger_id: string; event_id: string; trigger_name: string; kind: string; ref: string; url: string; at: number }>).flatMap((row) => {
      const parsed = TriggerSession.safeParse({ sessionId: row.session_id, triggerId: row.trigger_id, eventId: row.event_id, triggerName: row.trigger_name, kind: row.kind, ref: row.ref, url: row.url, at: row.at });
      return parsed.success ? [parsed.data] : [];
    });
  }

  private rows(rows: Row[]): Trigger[] {
    return rows.flatMap((row) => toTrigger(row) ?? []);
  }

  private write(trigger: Trigger, seen: SeenState | null): void {
    this.statements.upsert.run(
      trigger.id,
      trigger.projectRoot,
      trigger.name,
      JSON.stringify(trigger.source),
      trigger.prompt,
      JSON.stringify(trigger.draft),
      trigger.start.kind === 'session' ? null : JSON.stringify(trigger.start),
      trigger.maxAtOnce,
      trigger.maxWaiting,
      trigger.waiting,
      trigger.priority,
      trigger.intervalMinutes,
      JSON.stringify(trigger.stateLabels),
      trigger.assignOnPickUp ? 1 : 0,
      trigger.doneWhenFinished ? 1 : 0,
      trigger.copiedFrom ? JSON.stringify(trigger.copiedFrom) : null,
      trigger.paused ? 1 : 0,
      trigger.pausedReason,
      trigger.failures,
      trigger.lastError,
      trigger.blockedUntil,
      trigger.lastCheckedAt,
      trigger.seededAt,
      seen ? JSON.stringify(seen) : null,
      trigger.createdAt,
      trigger.updatedAt,
      trigger.afterPause,
      trigger.activeHours ? JSON.stringify(trigger.activeHours) : null,
      trigger.watchOnly ? 1 : 0,
    );
  }
}

/**
 * What a trigger does with what came in while it was off: its own `afterPause` when it has one, else `onResume` (the
 * turn-on's choice, or Triggers settings'), else start.
 */
export function resumeChoice(trigger: Pick<Trigger, 'afterPause'>, onResume: 'start' | 'skip' | undefined): 'start' | 'skip' {
  return trigger.afterPause === 'default' ? (onResume ?? 'start') : trigger.afterPause;
}

/** Fields as stored: each value within what the schema takes. */
const clipFields = (fields: Record<string, string>) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v).slice(0, 2000)]));

/** A row as a version; null for one a newer build wrote differently, skipped rather than failing the whole history. */
function toVersion(row: VersionRow): TriggerVersion | null {
  const parsed = TriggerVersion.safeParse({ id: row.id, triggerId: row.trigger_id, at: row.at, by: row.made_by, trigger: safeJson(row.trigger_json) });
  return parsed.success ? parsed.data : null;
}

/** Stored active hours; null (any time) for none, or for hours a newer build wrote differently. */
function readActiveHours(json: string | null): Trigger['activeHours'] {
  const parsed = json ? ActiveHours.safeParse(safeJson(json)) : null;
  return parsed?.success ? parsed.data : null;
}

/** A row as a trigger; null for one a newer build wrote differently, skipped rather than failing the whole list. */
function toTrigger(row: Row): Trigger | null {
  const source = TriggerSource.safeParse(safeJson(row.source_json));
  if (!source.success) return null;
  const draft = TriggerDraft.safeParse(safeJson(row.draft_json));
  const labels = StateLabels.safeParse(safeJson(row.state_labels_json));
  // Null before triggers could start pipelines: a session.
  const start = row.start_json ? TriggerStart.safeParse(safeJson(row.start_json)) : null;
  if (start && !start.success) return null;
  const trigger = Trigger.safeParse({
    id: row.id,
    projectRoot: row.project_root,
    name: row.name,
    source: source.data,
    prompt: row.prompt,
    draft: draft.success ? draft.data : TriggerDraft.parse({}),
    start: start?.data ?? { kind: 'session' },
    maxAtOnce: row.max_at_once,
    maxWaiting: row.max_waiting,
    waiting: row.waiting === 'none' ? 'none' : 'list',
    // One a newer build wrote with a priority this one doesn't know reads as Normal.
    priority: row.priority === 'high' || row.priority === 'low' ? row.priority : 'normal',
    afterPause: row.after_pause === 'start' || row.after_pause === 'skip' ? row.after_pause : 'default',
    activeHours: readActiveHours(row.active_hours),
    watchOnly: row.watch_only === 1,
    intervalMinutes: row.interval_min,
    stateLabels: labels.success ? labels.data : StateLabels.parse({}),
    assignOnPickUp: row.assign_on_pickup === 1,
    doneWhenFinished: row.done_when_finished === 1,
    copiedFrom: readCopiedFrom(row.copied_from),
    paused: row.paused === 1,
    pausedReason: row.paused_reason,
    failures: row.failures,
    lastError: row.last_error,
    blockedUntil: row.blocked_until,
    lastCheckedAt: row.last_checked_at,
    seededAt: row.seeded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
  return trigger.success ? trigger.data : null;
}

/** A copy's original as stored; null for no copy, or one written in a form this build doesn't read. */
function readCopiedFrom(text: string | null): Trigger['copiedFrom'] {
  if (!text) return null;
  const parsed = Trigger.shape.copiedFrom.safeParse(safeJson(text));
  return parsed.success ? parsed.data : null;
}

function toEvent(row: EventRow): StoredEvent | null {
  const fields = safeJson(row.fields_json);
  const event = TriggerEvent.safeParse({
    id: row.id,
    triggerId: row.trigger_id,
    key: row.key,
    kind: row.kind,
    title: row.title,
    url: row.url,
    fields: fields && typeof fields === 'object' && !Array.isArray(fields) ? fields : {},
    status: row.status,
    reason: clipReason(row.reason),
    startTries: row.start_tries ?? 0,
    sessionId: row.session_id,
    runId: row.run_id,
    itemId: row.item_id,
    label: row.label,
    reassignedTo: row.reassigned_to,
    doneAt: row.done_at,
    createdAt: row.created_at,
    startedAt: row.started_at,
  });
  return event.success ? { event: event.data, context: row.context, itemAt: row.item_at ?? null, queuedPrompt: row.queued_prompt ?? null } : null;
}

/** A reason that fits an event (git's output can be long): an event with a longer one wouldn't read back at all. */
export function clipReason(reason: string | null): string | null {
  if (reason === null || reason.length <= TRIGGER_REASON_MAX) return reason;
  return `${reason.slice(0, TRIGGER_REASON_MAX - 1).trimEnd()}…`;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
