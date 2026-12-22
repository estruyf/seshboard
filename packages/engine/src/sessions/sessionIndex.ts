import { existsSync, mkdirSync, readdirSync, statSync, watch, type FSWatcher } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { BUILTIN_PROFILE_ID, withoutContext, type LogLevel, type SessionHighlights, type SessionsChanged, type SessionSummary } from '@seshboard/protocol';
import { EMPTY_HEAD, originFromEntrypoint, readHead, readLastActivity, type TranscriptHead } from '../claude/origin.ts';
import type { ProjectResolver } from '../claude/projectResolver.ts';
import type { RawSessionInfo, SessionSource } from '../claude/sessionSource.ts';
import type { ProviderFiles } from '../providers/provider.ts';
import { coalesce } from '../util/coalesce.ts';

/** What the index derives from disk; user flags are added on the way out (see `decorate`). */
type RawSummary = Omit<SessionSummary, 'pinned' | 'archivedAt' | 'restoredAt' | 'viewedAt' | 'unread' | 'inApp' | 'parentId' | 'startedBy' | 'assignedTo' | 'startedByAgent' | 'startedByCompanion'>;

interface Flags {
  pinned: boolean;
  archivedAt: number | null;
  restoredAt: number | null;
  viewedAt: number | null;
  /** Taken out of Seshboard with its pipeline run (#179): left out of the list until it has new activity. */
  hiddenAt: number | null;
  /** What's left, in your words (`cleanNote`). */
  note: string | null;
  /** The pull request whose merge moved it to Done (`mergedDone.ts`); kept after Reopen, so the merge stays handled. */
  donePr: number | null;
  /** The `archivedAt` the merge set: "Merged #…" shows only while the session is still in Done from that moment. */
  mergedAt: number | null;
  /** Remind me later: when it comes back, and when that reminder came due (it shows under Reminders then). */
  remindAt: number | null;
  remindedAt: number | null;
}

const NO_FLAGS: Flags = { pinned: false, archivedAt: null, restoredAt: null, viewedAt: null, hiddenAt: null, note: null, donePr: null, mergedAt: null, remindAt: null, remindedAt: null };
/** Writes that land right after the user looked are not "new" for them. */
const UNREAD_SLACK_MS = 2_000;
/**
 * How long a newer time and size may wait to go out while a session is being written. Both change on nearly every
 * write, and the sidebar shows the time by the minute, so a busy session is sent (and stored) about this often instead.
 */
export const ACTIVITY_DELAY_MS = 15_000;

/** True when two summaries differ in nothing but what every write moves: the last activity and the file's size. */
export function onlyActivity(a: RawSummary, b: RawSummary): boolean {
  const { updatedAt: _a, fileSize: _b, ...restA } = a;
  const { updatedAt: _c, fileSize: _d, ...restB } = b;
  return JSON.stringify(restA) === JSON.stringify(restB);
}

interface Entry {
  summary: RawSummary;
  path: string | null;
  mtime: number | null;
  /** The file's size when it was read; null for an entry loaded from the cache, which stores only the mtime. */
  size: number | null;
  entrypoint: string | null;
}

interface TranscriptFile {
  path: string;
  mtime: number;
  size: number;
  profileId: string;
}

/** One profile's `projects` folder, or another provider's sessions folder (`~/.copilot/session-state`). */
export interface ProjectsRoot {
  profileId: string;
  dir: string;
  /** Set for another provider's folder: how its files map to sessions (Claude Code's layout is the index's own). */
  provider?: ProviderFiles;
}

export interface SessionIndexOptions {
  db: DatabaseSync;
  source: SessionSource;
  /** Every profile's `projects` folder (`~/.claude/projects` and the like); read again by `rootsChanged`. */
  projectsDirs: () => ProjectsRoot[];
  resolver: ProjectResolver;
  onChange: (change: SessionsChanged) => void;
  /** A transcript file was written (its summary may or may not have changed). */
  onTranscriptChanged: (sessionId: string) => void;
  log: (level: LogLevel, message: string) => void;
  /**
   * Sessions that changed after this moment and were never opened in the app
   * count as unread (so a first launch doesn't mark every old session unread).
   */
  baseline: number;
  /** Sessions this app created; they get the `app` origin whatever Claude Code recorded. */
  isOwned?: (sessionId: string) => boolean;
  /** Sessions started elsewhere that the user continued in this app. */
  isContinued?: (sessionId: string) => boolean;
  /** The session (or pipeline run) a session sits under: a pipeline's sub-sessions (#179). Else a fork's source. */
  parentOf?: (sessionId: string) => string | null;
  /** The paired device that started it from afar (`SessionSummary.startedBy`); null when it was started here. */
  startedBy?: (sessionId: string) => string | null;
  /** The paired device that added it to its own sessions (`SessionSummary.assignedTo`); also asked of its parent. */
  assignedTo?: (sessionId: string) => string | null;
  /** The session on that device whose agent started it (`SessionSummary.startedByAgent`). */
  startedByAgent?: (sessionId: string) => string | null;
  /**
   * The companion that started it (`SessionSummary.startedByCompanion`). Such a session turns unread when its turn ends
   * like any other (To review), but sends no notification of its own: the companion reports back.
   */
  startedByCompanion?: (sessionId: string) => string | null;
  /**
   * The newest card a companion put in its own chat by itself, when the session is that chat (`companionNewsOf`). Such a
   * card comes from a run of its own, so the chat's transcript never changes for it: it makes the chat unread here.
   */
  companionNews?: (sessionId: string) => { at: number; decisionAt: number | null } | null;
  /** What its replies left for its row (Highlights in replies: `HighlightTracker.of`); null for none. */
  highlights?: (sessionId: string) => SessionHighlights | null;
  /** Safety-net full rescan, in case file events were missed. */
  refreshIntervalMs?: number;
  /** How long a change of only the time and size may wait (`ACTIVITY_DELAY_MS`; tests shorten it). */
  activityDelayMs?: number;
}

const SESSION_FILE = /^([^\\/]+)[\\/]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;

/** A transcript file of a session, and the profile whose folder holds it. */
interface SessionFile {
  path: string;
  profileId: string;
}

/**
 * Which of a session's transcript files holds its conversation, or null when none of them exists. A session can have a
 * file in more than one project folder: when it moved to another worktree, Claude Code appends its bookkeeping lines
 * (`last-prompt`, `custom-title`, `cost-state`) to a file in the new folder, while the conversation stays in the first.
 * The SDK's reader takes the first file it finds, which can be that one. A file with a message in its tail wins over one
 * without, and of two with messages the newest wins. Of two without (none at all, or a last record over 1 MB), the
 * bigger wins. A tie keeps the earlier one.
 */
function conversationFile<T extends SessionFile>(files: readonly T[]): T | null {
  const existing = files.filter((f, i) => files.findIndex((o) => o.path === f.path) === i && statSync(f.path, { throwIfNoEntry: false })?.isFile());
  if (existing.length < 2) return existing[0] ?? null;
  let best: { file: T; at: number | null; size: number } | null = null;
  for (const file of existing) {
    const next = { file, at: readLastActivity(file.path), size: statSync(file.path, { throwIfNoEntry: false })?.size ?? 0 };
    if (!best || beats(next, best)) best = next;
  }
  return best!.file;
}

/** Whether a transcript file ranks above another for `conversationFile`. */
function beats(a: { at: number | null; size: number }, b: { at: number | null; size: number }): boolean {
  if (a.at !== null && b.at !== null) return a.at > b.at;
  if (a.at !== null || b.at !== null) return a.at !== null;
  return a.size > b.size;
}

const TITLE_MAX = 300;

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/**
 * The sidebar's source of truth inside the engine. Starts from the SQLite cache
 * (instant), reconciles with ~/.claude through the SDK, then follows file
 * changes. Every change is persisted and emitted as a `sessions.changed` delta.
 */
export class SessionIndex {
  private readonly entries = new Map<string, Entry>();
  private readonly flags = new Map<string, Flags>();
  private complete = false;
  private refreshing: Promise<void> | undefined;
  private readonly watchers = new Map<string, FSWatcher>();
  private started = false;
  /** The engine closed: its database and profiles are gone, so a scan still on its way must not read them. */
  private stopped = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly perFile = new Map<string, ReturnType<typeof coalesce>>();
  /**
   * The files (and profiles) a session's changes were reported for since its last update. Another provider's file can
   * move (Codex compresses a rollout to `.jsonl.zst`), so only its latest counts. A Claude Code session's are all
   * candidates for `fileFor`.
   */
  private readonly changed = new Map<string, { files: SessionFile[]; provider: boolean }>();
  /** Sessions changed or forgotten while a full scan awaited the source; that scan's older view must not undo them. */
  private touchedDuringScan: Set<string> | undefined;
  /** A newer summary that differs only in its time and size (`onlyActivity`), sent when its timer runs out. */
  private readonly deferred = new Map<string, { entry: Entry; timer: ReturnType<typeof setTimeout> }>();
  /** When each session's transcript was last written, as the file watcher saw it. */
  private readonly written = new Map<string, number>();
  private readonly statements;

  constructor(private readonly options: SessionIndexOptions) {
    const { db } = options;
    this.statements = {
      all: db.prepare('SELECT id, jsonl_path, jsonl_mtime, entrypoint, summary_json FROM sessions'),
      upsert: db.prepare(`
        INSERT INTO sessions (id, project_root, updated_at, jsonl_path, jsonl_mtime, entrypoint, summary_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET
          project_root = excluded.project_root, updated_at = excluded.updated_at,
          jsonl_path = excluded.jsonl_path, jsonl_mtime = excluded.jsonl_mtime,
          entrypoint = excluded.entrypoint, summary_json = excluded.summary_json`),
      remove: db.prepare('DELETE FROM sessions WHERE id = ?'),
      flagsAll: db.prepare('SELECT id, pinned, archived_at, restored_at, viewed_at, hidden_at, note, done_pr, merged_at, remind_at, reminded_at FROM session_flags'),
      flagsDelete: db.prepare('DELETE FROM session_flags WHERE id = ?'),
      flagsUpsert: db.prepare(`
        INSERT INTO session_flags (id, pinned, archived_at, restored_at, viewed_at, hidden_at, note, done_pr, merged_at, remind_at, reminded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET
          pinned = excluded.pinned, archived_at = excluded.archived_at, restored_at = excluded.restored_at, viewed_at = excluded.viewed_at,
          hidden_at = excluded.hidden_at, note = excluded.note, done_pr = excluded.done_pr, merged_at = excluded.merged_at, remind_at = excluded.remind_at, reminded_at = excluded.reminded_at`),
    };
    this.loadFlags();
    this.loadCache();
  }

  private loadFlags(): void {
    this.flags.clear();
    for (const row of this.statements.flagsAll.all() as Array<{ id: string; pinned: number; archived_at: number | null; restored_at: number | null; viewed_at: number | null; hidden_at: number | null; note: string | null; done_pr: number | null; merged_at: number | null; remind_at: number | null; reminded_at: number | null }>) {
      this.flags.set(row.id, { pinned: row.pinned === 1, archivedAt: row.archived_at, restoredAt: row.restored_at, viewedAt: row.viewed_at, hiddenAt: row.hidden_at, note: row.note, donePr: row.done_pr, mergedAt: row.merged_at, remindAt: row.remind_at, remindedAt: row.reminded_at });
    }
  }

  /** Reads the flags again after they were written elsewhere (a settings import), and sends every session again. */
  reloadFlags(): void {
    this.loadFlags();
    if (this.entries.size === 0) return;
    this.publish([...this.entries.values()].map((e) => e.summary), []);
  }

  private loadCache(): void {
    for (const row of this.statements.all.all() as Array<Record<string, unknown>>) {
      try {
        const summary = JSON.parse(String(row.summary_json)) as RawSummary;
        // Summaries cached before profiles existed came from the built-in profile.
        summary.profileId ??= BUILTIN_PROFILE_ID;
        this.entries.set(String(row.id), {
          summary,
          path: (row.jsonl_path as string | null) ?? null,
          mtime: (row.jsonl_mtime as number | null) ?? null,
          size: null,
          entrypoint: (row.entrypoint as string | null) ?? null,
        });
      } catch {
        // A bad row only costs us a cache miss; the refresh rebuilds it.
      }
    }
  }

  get(sessionId: string): SessionSummary | null {
    const entry = this.entries.get(sessionId);
    return entry ? this.decorate(entry.summary) : null;
  }

  /** Sessions newest first (without the hidden ones), plus whether the first full scan has finished. */
  snapshot(): { sessions: SessionSummary[]; complete: boolean } {
    const sessions = [...this.entries.values()].filter((e) => !this.hidden(e.summary)).map((e) => this.decorate(e.summary)).sort((a, b) => b.updatedAt - a.updatedAt);
    return { sessions, complete: this.complete };
  }

  /** Taken out with its pipeline run, and quiet since: a new turn (resumed in Claude Code) brings it back. */
  private hidden(raw: RawSummary): boolean {
    const at = this.flags.get(raw.id)?.hiddenAt ?? null;
    return at !== null && at >= raw.updatedAt;
  }

  /** Tells every window, once: hidden sessions go out as removed. */
  private publish(summaries: RawSummary[], removed: string[]): void {
    const shown = summaries.filter((s) => !this.hidden(s));
    const gone = [...removed, ...summaries.filter((s) => this.hidden(s)).map((s) => s.id)];
    this.options.onChange({ upserted: shown.map((s) => this.decorate(s)), removed: gone, complete: this.complete });
  }

  private decorate(raw: RawSummary): SessionSummary {
    const { hiddenAt: _hidden, mergedAt, ...flags } = this.flags.get(raw.id) ?? NO_FLAGS;
    const seen = flags.viewedAt ?? this.options.baseline;
    const inApp = raw.origin === 'app' || (this.options.isContinued?.(raw.id) ?? false);
    const startedByCompanion = this.options.startedByCompanion?.(raw.id) ?? null;
    // donePr stays after Reopen (the merge is handled); the label needs the merge's own move to Done to still stand.
    const mergedPr = flags.donePr !== null && flags.archivedAt !== null && flags.archivedAt === mergedAt ? flags.donePr : null;
    const turnUnread = raw.updatedAt > seen + UNREAD_SLACK_MS;
    const news = this.options.companionNews?.(raw.id) ?? null;
    const cardUnread = news !== null && news.at > seen;
    const card = cardUnread ? { companionNews: (news.decisionAt ?? 0) > seen ? ('decision' as const) : ('new' as const), ...(turnUnread ? {} : { unreadCardOnly: true }) } : {};
    const highlights = this.options.highlights?.(raw.id) ?? null;
    const parentId = this.parentIdOf(raw);
    // One level up, as `isMine` and the list other computers get (`remoteSessions`), so they all name the same device.
    const assignedTo = this.options.assignedTo?.(raw.id) ?? (parentId ? this.options.assignedTo?.(parentId) : null) ?? null;
    return { ...raw, ...flags, ...card, ...(highlights ? { highlights } : {}), mergedPr, unread: turnUnread || cardUnread, inApp, parentId, startedBy: this.options.startedBy?.(raw.id) ?? null, assignedTo, startedByAgent: this.options.startedByAgent?.(raw.id) ?? null, startedByCompanion };
  }

  /** The transcript file behind a session, when known. */
  pathFor(sessionId: string): string | null {
    return this.entries.get(sessionId)?.path ?? null;
  }

  /**
   * Every transcript file of a Claude Code session, in each profile's project folders: the one `pathFor` gives, and any
   * other folder's (`conversationFile`). What deleting the session moves to the Trash.
   */
  filesOf(sessionId: string): string[] {
    return this.claudeFiles(sessionId).map((f) => f.path);
  }

  private claudeFiles(sessionId: string): SessionFile[] {
    const files: SessionFile[] = [];
    for (const { dir: root, profileId, provider } of this.options.projectsDirs()) {
      if (provider) continue;
      let dirs: string[];
      try {
        dirs = readdirSync(root);
      } catch {
        continue;
      }
      for (const dir of dirs) {
        const path = join(root, dir, `${sessionId}.jsonl`);
        if (statSync(path, { throwIfNoEntry: false })?.isFile()) files.push({ path, profileId });
      }
    }
    return files;
  }

  /**
   * The session's latest time and size, including a change still held back (`ACTIVITY_DELAY_MS`): what search compares
   * against, so a turn's end is indexed without waiting for it to be sent.
   */
  latestActivity(sessionId: string): { updatedAt: number; fileSize: number | null } | null {
    const summary = (this.deferred.get(sessionId)?.entry ?? this.entries.get(sessionId))?.summary;
    return summary ? { updatedAt: summary.updatedAt, fileSize: summary.fileSize } : null;
  }

  /** When the file watcher last saw the session's transcript written (this run), or null. */
  writtenAt(sessionId: string): number | null {
    return this.written.get(sessionId) ?? null;
  }

  /** Drops a deleted session from the index and its flags, and tells every window. */
  forget(sessionId: string): void {
    this.touchedDuringScan?.add(sessionId);
    this.flags.delete(sessionId);
    this.statements.flagsDelete.run(sessionId);
    if (this.entries.has(sessionId)) this.apply([], [sessionId]);
    this.perFile.get(sessionId)?.stop();
    this.perFile.delete(sessionId);
    this.changed.delete(sessionId);
    this.undefer(sessionId);
    this.written.delete(sessionId);
  }

  /** Whether a session is pinned, whether or not its transcript is listed yet. */
  isPinned(sessionId: string): boolean {
    return this.flags.get(sessionId)?.pinned ?? false;
  }

  /**
   * Pins or archives a session (or undoes it) and tells every window. Unarchiving keeps the session in the main
   * list until it has new activity: one quiet for longer than the archive days would otherwise stay under Archived.
   */
  setFlags(sessionId: string, change: { pinned?: boolean; archived?: boolean }): void {
    const current = this.flags.get(sessionId) ?? NO_FLAGS;
    const now = Date.now();
    const next: Flags = {
      ...current,
      ...(change.pinned !== undefined ? { pinned: change.pinned } : {}),
      // Reopen ends the merge's move to Done: its moment goes, so Done by hand later never reads "Merged #…" again.
      ...(change.archived === true ? { archivedAt: this.archiveStamp(sessionId, current, now), restoredAt: null } : {}),
      ...(change.archived === false ? { archivedAt: null, restoredAt: now, mergedAt: null } : {}),
      // Done takes the reminder away: it is settled.
      ...(change.archived === true ? { remindAt: null, remindedAt: null } : {}),
    };
    this.writeFlags(sessionId, next);
  }

  /**
   * The time to store when archiving: a session still in Done because of its merge (no activity since) keeps its
   * moment, so Done again, by a trigger or a pipeline run, does not drop "Merged #…". `now` otherwise.
   */
  private archiveStamp(sessionId: string, flags: Flags, now: number): number {
    const updatedAt = this.entries.get(sessionId)?.summary.updatedAt ?? 0;
    return flags.archivedAt !== null && flags.archivedAt === flags.mergedAt && flags.archivedAt >= updatedAt ? flags.archivedAt : now;
  }

  /**
   * Archives or unarchives several sessions at once (a pipeline run's tree, #179), and tells every window in one
   * change. Archiving takes the pin away, so nothing stays up under Pinned.
   */
  setArchivedMany(sessionIds: readonly string[], archived: boolean): void {
    const at = Date.now();
    for (const id of sessionIds) {
      const current = this.flags.get(id) ?? NO_FLAGS;
      this.storeFlags(id, { ...current, ...(archived ? { pinned: false, archivedAt: this.archiveStamp(id, current, at), restoredAt: null } : { archivedAt: null, restoredAt: at, mergedAt: null }) });
    }
    this.publish(this.known(sessionIds), []);
  }

  /** Takes sessions out of Seshboard (Delete… on a pipeline run, #179): their transcripts stay, in one change. */
  hide(sessionIds: readonly string[]): void {
    const now = Date.now();
    for (const id of sessionIds) this.storeFlags(id, { ...(this.flags.get(id) ?? NO_FLAGS), hiddenAt: now });
    this.publish(this.known(sessionIds), []);
  }

  private known(sessionIds: readonly string[]): RawSummary[] {
    return sessionIds.flatMap((id) => {
      const entry = this.entries.get(id);
      return entry ? [entry.summary] : [];
    });
  }

  /**
   * Brings an archived session back to the main list because the user wrote to it.
   * Its activity alone wouldn't: an archived session stays archived while it works.
   */
  wake(sessionId: string): void {
    const current = this.flags.get(sessionId);
    if (!current || current.archivedAt === null) return;
    this.writeFlags(sessionId, { ...current, archivedAt: null, mergedAt: null });
  }

  /** Remind me later (`at`), or no reminder (null), for several sessions in one change. A new time starts over. */
  setReminder(sessionIds: readonly string[], at: number | null): void {
    for (const id of sessionIds) this.storeFlags(id, { ...(this.flags.get(id) ?? NO_FLAGS), remindAt: at, remindedAt: null });
    this.publish(this.known(sessionIds), []);
  }

  /** Reminders due by `now` that haven't come yet, in the order they were for. */
  dueReminders(now: number): Array<{ sessionId: string; remindAt: number }> {
    return [...this.flags]
      .filter(([, f]) => f.remindAt !== null && f.remindedAt === null && f.remindAt <= now)
      .map(([sessionId, f]) => ({ sessionId, remindAt: f.remindAt! }))
      .sort((a, b) => a.remindAt - b.remindAt);
  }

  /** The sessions snoozed now (a reminder set and not due yet). */
  snoozed(): string[] {
    return [...this.flags].filter(([, f]) => f.remindAt !== null && f.remindedAt === null).map(([id]) => id);
  }

  /** These reminders came due at `now`: the sessions go under Reminders, in one change. */
  markReminded(sessionIds: readonly string[], now = Date.now()): void {
    if (sessionIds.length === 0) return;
    for (const id of sessionIds) this.storeFlags(id, { ...(this.flags.get(id) ?? NO_FLAGS), remindedAt: now });
    this.publish(this.known(sessionIds), []);
  }

  /** Moves sessions whose pull request merged to Done (`mergedDone.ts` decided), in one change. */
  markMerged(moves: readonly { sessionId: string; pr: number }[], now = Date.now()): void {
    if (moves.length === 0) return;
    for (const { sessionId, pr } of moves) this.storeFlags(sessionId, { ...(this.flags.get(sessionId) ?? NO_FLAGS), archivedAt: now, restoredAt: null, donePr: pr, mergedAt: now });
    this.publish(this.known(moves.map((m) => m.sessionId)), []);
  }

  /** Sets what's left in a session (`cleanNote` first), or clears it with null. Done keeps it. */
  setNote(sessionId: string, note: string | null): void {
    this.writeFlags(sessionId, { ...(this.flags.get(sessionId) ?? NO_FLAGS), note });
  }

  markViewed(sessionId: string): void {
    this.writeFlags(sessionId, { ...(this.flags.get(sessionId) ?? NO_FLAGS), viewedAt: Date.now() });
  }

  /** Unread again (Undo after Mark as read on a phone): seen last just before its latest activity. */
  markUnviewed(sessionId: string): void {
    const updatedAt = this.entries.get(sessionId)?.summary.updatedAt;
    if (updatedAt === undefined) return;
    this.writeFlags(sessionId, { ...(this.flags.get(sessionId) ?? NO_FLAGS), viewedAt: updatedAt - UNREAD_SLACK_MS - 1 });
  }

  private writeFlags(sessionId: string, flags: Flags): void {
    this.storeFlags(sessionId, flags);
    this.republish(sessionId);
  }

  private storeFlags(sessionId: string, flags: Flags): void {
    this.flags.set(sessionId, flags);
    this.statements.flagsUpsert.run(sessionId, flags.pinned ? 1 : 0, flags.archivedAt, flags.restoredAt, flags.viewedAt, flags.hiddenAt, flags.note, flags.donePr, flags.mergedAt, flags.remindAt, flags.remindedAt);
  }

  /** Reads one session again now, rather than when the file watcher notices (after a rename). */
  async reread(sessionId: string): Promise<void> {
    const entry = this.entries.get(sessionId);
    if (entry?.path) await this.updateOne(sessionId, entry.path, entry.summary.profileId);
  }

  /** Sends sessions again in one change (their parents changed). */
  republishMany(sessionIds: readonly string[]): void {
    this.publish(this.known(sessionIds), []);
  }

  /** As `republishMany`, with the sessions directly under them: what they inherit (`assignedTo`) changed too. */
  republishWithChildren(sessionIds: readonly string[]): void {
    const ids = new Set(sessionIds);
    const summaries = [...this.entries.values()].map((e) => e.summary).filter((s) => ids.has(s.id) || ids.has(this.parentIdOf(s) ?? ''));
    if (summaries.length) this.publish(summaries, []);
  }

  private parentIdOf(raw: RawSummary): string | null {
    return this.options.parentOf?.(raw.id) ?? raw.forkedFrom ?? null;
  }

  /** Sends a session again after something `decorate` reads changed (flags, continued). */
  republish(sessionId: string): void {
    const entry = this.entries.get(sessionId);
    if (entry) this.publish([entry.summary], []);
  }

  start(): void {
    this.started = true;
    this.stopped = false;
    void this.refresh();
    this.watch();
    this.timer = setInterval(() => void this.refresh(), this.options.refreshIntervalMs ?? 120_000);
    this.timer.unref?.();
  }

  /** Profiles were added or removed: watch their folders and rescan (sessions of removed ones drop out). */
  rootsChanged(): Promise<void> {
    if (this.started) this.watch();
    // A scan already running read the old folders: scan again after it.
    return (this.refreshing ?? Promise.resolve()).then(() => this.refresh());
  }

  /** Watches every profile's projects folder, and stops watching folders no longer listed. */
  private watch(): void {
    const roots = this.options.projectsDirs();
    for (const [dir, watcher] of this.watchers) {
      if (!roots.some((r) => r.dir === dir)) {
        watcher.close();
        this.watchers.delete(dir);
      }
    }
    for (const { dir, profileId, provider } of roots) {
      if (this.watchers.has(dir)) continue;
      try {
        // A new profile has no projects folder until its first session. Create it when the profile's own
        // folder exists, so that first session shows up at once; otherwise the next refresh tries again.
        // Another provider's folder is never made: Seshboard only reads it.
        if (!provider && !existsSync(dir) && existsSync(dirname(dir))) mkdirSync(dir);
        if (!existsSync(dir)) continue;
        const watcher = watch(dir, { recursive: true }, (_event, filename) => {
          if (!filename) return;
          if (provider) {
            const session = provider.sessionOf(filename.toString());
            if (session) this.fileChanged(session.sessionId, session.file, profileId, true);
            return;
          }
          const match = SESSION_FILE.exec(filename.toString());
          if (match) this.fileChanged(match[2]!, join(dir, filename.toString()), profileId);
        });
        watcher.on('error', (error) => {
          this.options.log('warn', `Watching ${dir} failed: ${error.message}`);
          // Dropped, so the next refresh watches the folder again (it may have been removed and made again).
          watcher.close();
          if (this.watchers.get(dir) === watcher) this.watchers.delete(dir);
        });
        this.watchers.set(dir, watcher);
      } catch (error) {
        this.options.log('warn', `Cannot watch ${dir}: ${(error as Error).message}`);
      }
    }
  }

  stop(): void {
    this.stopped = true;
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
    if (this.timer) clearInterval(this.timer);
    for (const c of this.perFile.values()) c.stop();
    this.perFile.clear();
    this.changed.clear();
    for (const id of [...this.deferred.keys()]) this.undefer(id);
  }

  /** Full reconcile with ~/.claude. Concurrent calls share one run. */
  refresh(): Promise<void> {
    // `rootsChanged` scans again after the running scan, which can end after `stop`.
    if (this.stopped) return Promise.resolve();
    this.refreshing ??= this.runRefresh().finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }

  private async runRefresh(): Promise<void> {
    const started = performance.now();
    // Folders that could not be watched before (not made yet, or a watcher that failed) get another try.
    if (this.started) this.watch();
    const touched = new Set<string>();
    this.touchedDuringScan = touched;
    try {
      const files = this.scanFiles();
      const infos = await this.options.source.list();
      if (this.stopped) return;
      this.touchedDuringScan = undefined;
      this.options.resolver.clear();
      const seen = new Set<string>();
      const upserted: Entry[] = [];
      for (const info of infos) {
        seen.add(info.sessionId);
        // Written or forgotten meanwhile: what the file watcher or a delete did is newer than this list.
        if (touched.has(info.sessionId)) continue;
        const previous = this.entries.get(info.sessionId);
        const entry = this.build(info, files.get(info.sessionId) ?? null, previous);
        if (!previous || JSON.stringify(previous.summary) !== JSON.stringify(entry.summary) || previous.path !== entry.path) {
          upserted.push(entry);
        }
      }
      const removed = [...this.entries.keys()].filter((id) => !seen.has(id) && !touched.has(id));
      const firstCompletion = !this.complete;
      this.complete = true;
      if (upserted.length || removed.length || firstCompletion) this.apply(upserted, removed);
      this.options.log(
        'debug',
        `Indexed ${infos.length} sessions in ${Math.round(performance.now() - started)}ms (${upserted.length} changed, ${removed.length} removed)`,
      );
    } catch (error) {
      this.options.log('error', `Session scan failed: ${(error as Error).message}`);
    } finally {
      if (this.touchedDuringScan === touched) this.touchedDuringScan = undefined;
    }
  }

  /** Maps session id → transcript file for every top-level transcript under each profile's projects/. */
  private scanFiles(): Map<string, TranscriptFile> {
    const files = new Map<string, TranscriptFile>();
    for (const { dir: root, profileId, provider } of this.options.projectsDirs()) {
      if (provider) {
        for (const [id, path] of provider.files()) {
          const stat = statSync(path, { throwIfNoEntry: false });
          if (stat?.isFile()) files.set(id, { path, mtime: Math.round(stat.mtimeMs), size: stat.size, profileId });
        }
        continue;
      }
      let projectDirs: string[];
      try {
        projectDirs = readdirSync(root);
      } catch {
        continue;
      }
      for (const dir of projectDirs) {
        let names: string[];
        try {
          names = readdirSync(join(root, dir));
        } catch {
          continue;
        }
        for (const name of names) {
          const match = SESSION_FILE.exec(`${dir}/${name}`);
          if (!match) continue;
          const path = join(root, dir, name);
          const stat = statSync(path, { throwIfNoEntry: false });
          if (!stat?.isFile()) continue;
          // The same session in two folders (a moved project, or a session that moved to another worktree): the file
          // with the conversation, not the first one found.
          const known = files.get(match[2]!);
          if (!known || conversationFile<SessionFile>([known, { path, profileId }]) !== known) files.set(match[2]!, { path, mtime: Math.round(stat.mtimeMs), size: stat.size, profileId });
        }
      }
    }
    return files;
  }

  private build(info: RawSessionInfo, file: TranscriptFile | null, previous: Entry | undefined): Entry {
    // Read the head ourselves only when needed: the SDK misses the folder when the first prompt is
    // huge (a pasted image), and the session would then be filed under "Unknown folder".
    let head: TranscriptHead | undefined;
    // Another provider's source read its own files: none of Claude Code's format is read for it.
    const readOnce = () => (head ??= file && !info.provider ? readHead(file.path) : EMPTY_HEAD);
    const entrypoint = previous?.entrypoint ?? readOnce().entrypoint;
    // Read once per session; a summary cached before Seshboard read it has none (undefined) and reads it now.
    // A session that moved to the file with its conversation reads it again: the other file may not have had it.
    const samePath = !file || previous?.path === file.path;
    const forkedFrom = previous && samePath && previous.summary.forkedFrom !== undefined ? previous.summary.forkedFrom : readOnce().forkedFrom;
    const cwd = info.cwd ?? previous?.summary.cwd ?? readOnce().cwd;
    const location = cwd ? this.options.resolver.resolve(cwd) : null;
    // A linked session's brief is part of the first message, but not what you asked (session linking).
    const firstPrompt = info.firstPrompt ? withoutContext(info.firstPrompt) : '';
    const title = oneLine(info.customTitle || info.summary || firstPrompt || 'Untitled session', TITLE_MAX);
    // The SDK's lastModified is the file's mtime, which moves when Claude Code merely exits or
    // reopens the session; use the last message instead. Read again only when the file changed: two writes
    // can share an mtime (the same millisecond, or the same clock tick on Linux), so the size counts too.
    const unchanged = previous && file && samePath && previous.mtime === file.mtime && (previous.size === null || previous.size === file.size);
    const updatedAt = info.provider ? info.lastModified : unchanged ? previous.summary.updatedAt : ((file && readLastActivity(file.path)) ?? info.lastModified);
    const summary: RawSummary = {
      id: info.sessionId,
      title,
      firstPrompt: firstPrompt ? oneLine(firstPrompt, 500) : null,
      customTitle: info.customTitle ?? null,
      cwd,
      projectRoot: location?.root ?? cwd ?? 'Unknown folder',
      gitBranch: info.gitBranch ?? null,
      worktree: location?.worktree
        ? { name: location.worktree.name, branch: this.options.resolver.branch(location) }
        : null,
      origin: info.provider ? (info.origin ?? 'unknown') : this.options.isOwned?.(info.sessionId) ? 'app' : originFromEntrypoint(entrypoint),
      createdAt: info.createdAt ?? null,
      updatedAt,
      fileSize: info.fileSize ?? null,
      tag: info.tag ?? null,
      profileId: info.profileId ?? file?.profileId ?? previous?.summary.profileId ?? BUILTIN_PROFILE_ID,
      forkedFrom: forkedFrom && forkedFrom !== info.sessionId ? forkedFrom : null,
      ...(info.provider ? { provider: info.provider } : {}),
    };
    return { summary, path: file?.path ?? previous?.path ?? null, mtime: file?.mtime ?? previous?.mtime ?? null, size: file?.size ?? previous?.size ?? null, entrypoint };
  }

  private apply(upserted: Entry[], removed: string[]): void {
    for (const entry of upserted) this.touchedDuringScan?.add(entry.summary.id);
    for (const id of removed) this.touchedDuringScan?.add(id);
    // What goes out now is newer than what waited.
    for (const entry of upserted) this.undefer(entry.summary.id);
    const { db } = this.options;
    db.exec('BEGIN');
    try {
      for (const entry of upserted) {
        const s = entry.summary;
        this.statements.upsert.run(s.id, s.projectRoot, s.updatedAt, entry.path, entry.mtime, entry.entrypoint, JSON.stringify(s));
        this.entries.set(s.id, entry);
      }
      for (const id of removed) {
        this.statements.remove.run(id);
        this.entries.delete(id);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    this.publish(upserted.map((e) => e.summary), removed);
  }

  private fileChanged(sessionId: string, path: string, profileId: string, provider = false): void {
    // Every file written since the last update stays a candidate until it runs, so a write to one file can't hide a
    // change to another: Claude Code appends its bookkeeping lines to each file of a session when it exits.
    const pending = this.changed.get(sessionId);
    const files = !provider && pending && !pending.provider ? [...pending.files.filter((f) => f.path !== path), { path, profileId }] : [{ path, profileId }];
    this.changed.set(sessionId, { files, provider });
    this.written.set(sessionId, Date.now());
    let runner = this.perFile.get(sessionId);
    if (!runner) {
      runner = coalesce(() => {
        const latest = this.changed.get(sessionId);
        if (!latest) return undefined;
        this.changed.delete(sessionId);
        const file = latest.provider ? latest.files[0]! : this.fileFor(sessionId, latest.files);
        return this.updateOne(sessionId, file.path, file.profileId);
      }, 200);
      this.perFile.set(sessionId, runner);
    }
    runner.trigger();
  }

  /**
   * The file a Claude Code session is read from after a write or a removal: the one with the conversation, of the files
   * just changed and the one it was on. When none of those is left, another folder can still hold a listed session (not
   * one that was just deleted). When no file is left at all, the changed one, so `updateOne` removes the session.
   */
  private fileFor(sessionId: string, changed: readonly SessionFile[]): SessionFile {
    const known = this.entries.get(sessionId);
    const candidates = known?.path ? [{ path: known.path, profileId: known.summary.profileId }, ...changed] : changed;
    return conversationFile(candidates) ?? (known ? conversationFile(this.claudeFiles(sessionId)) : null) ?? changed.at(-1)!;
  }

  /**
   * Whether a change can wait (`ACTIVITY_DELAY_MS`): only the time and size moved, in the same file, and the session
   * neither turns unread nor comes back from hidden by it.
   */
  private mayWait(previous: Entry, next: Entry): boolean {
    if (previous.path !== next.path || !onlyActivity(previous.summary, next.summary)) return false;
    if (this.hidden(previous.summary) !== this.hidden(next.summary)) return false;
    // Done until new activity, or back in the list until then: the new time can move the session between lists.
    const flags = this.flags.get(next.summary.id) ?? NO_FLAGS;
    const crosses = (at: number | null) => at !== null && at >= previous.summary.updatedAt !== at >= next.summary.updatedAt;
    if (crosses(flags.archivedAt) || crosses(flags.restoredAt)) return false;
    return this.decorate(previous.summary).unread === this.decorate(next.summary).unread;
  }

  /** Keeps the newest summary that may wait, and sends it once the delay since the first one runs out. */
  private defer(entry: Entry): void {
    const id = entry.summary.id;
    // A full scan in flight read the session before this change: it must not undo it.
    this.touchedDuringScan?.add(id);
    const waiting = this.deferred.get(id);
    if (waiting) {
      waiting.entry = entry;
      return;
    }
    const timer = setTimeout(() => {
      const latest = this.deferred.get(id)?.entry;
      this.deferred.delete(id);
      if (latest && this.entries.has(id)) this.apply([latest], []);
    }, this.options.activityDelayMs ?? ACTIVITY_DELAY_MS);
    timer.unref?.();
    this.deferred.set(id, { entry, timer });
  }

  private undefer(sessionId: string): void {
    const waiting = this.deferred.get(sessionId);
    if (!waiting) return;
    clearTimeout(waiting.timer);
    this.deferred.delete(sessionId);
  }

  private async updateOne(sessionId: string, path: string, profileId: string): Promise<void> {
    try {
      if (!existsSync(path)) {
        if (this.entries.has(sessionId)) this.apply([], [sessionId]);
        this.options.onTranscriptChanged(sessionId);
        return;
      }
      const info = await this.options.source.info(sessionId);
      // A brand-new transcript has no prompt yet, so no summary; the next write will bring it in.
      if (info) {
        const stat = statSync(path, { throwIfNoEntry: false });
        const previous = this.entries.get(sessionId);
        const entry = this.build(info, { path, mtime: Math.round(stat?.mtimeMs ?? Date.now()), size: stat?.size ?? 0, profileId }, previous);
        // A move to another file of the session counts too: the summary can stay the same.
        if (!previous || previous.path !== entry.path || JSON.stringify(previous.summary) !== JSON.stringify(entry.summary)) {
          if (previous && this.mayWait(previous, entry)) this.defer(entry);
          else this.apply([entry], []);
        }
      }
      this.options.onTranscriptChanged(sessionId);
    } catch (error) {
      this.options.log('warn', `Updating session ${sessionId} failed: ${(error as Error).message}`);
    }
  }
}
