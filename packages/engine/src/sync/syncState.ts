import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { SyncGroup } from '@seshboard/protocol';
import type { BackMode, BaseEntry } from './reconcile.ts';

/** Where sync goes on this device, as Settings › Sync and backup set it up. */
export type SyncBackendConfig = { kind: 'folder'; path: string } | { kind: 'git'; url: string };

/** What this device syncs (Settings › Sync and backup › What to sync): each group on or off, and each profile's "Sync as" name. */
export interface SyncWhat {
  groups: Record<SyncGroup, boolean>;
  /** Profile id → its "Sync as" name; null leaves the profile out. Profiles not listed sync as their own name. */
  profiles: Record<string, string | null>;
  /** What to sync's lines turned off, by part key (`seshboard:trigger`, `codex:memories`); a line not listed is on. */
  parts: Record<string, boolean>;
  /** Seshboard's lines on Own, by part key (`syncLines.ts`): this device's version syncs under this device. Their `parts` say off. */
  own: Record<string, true>;
}

export const DEFAULT_WHAT: SyncWhat = { groups: { claude: true, codex: true, copilot: true, memory: true, projectMemory: true, seshboard: true, canvases: true }, profiles: {}, parts: {}, own: {} };

/** A canvas that changed on two devices: the other device's version, by whom and when, and when this device saw it. */
export interface CanvasConflict {
  version: string;
  device: string;
  updatedAt: number;
  since: number;
}

/** Seshboard's preferences and imported themes as the renderer reports them, each with when it last changed here. */
export interface AppSettings {
  preferences: unknown;
  themes: unknown[];
  preferencesAt: number;
  themesAt: number;
}

/** How a project id came to point at a folder here. */
export type LinkHow = 'auto' | 'manual' | 'local-only';

export interface ProjectLink {
  projectId: string;
  /** The folder on this device; null for a synced project chosen not to be here. */
  path: string | null;
  how: LinkHow;
  linkedAt: number;
}

export interface ActivityRow {
  id: number;
  at: number;
  kind: 'exported' | 'imported' | 'deleted' | 'removed' | 'conflict' | 'merged' | 'restored' | 'held' | 'error' | 'setup';
  itemId: string | null;
  label: string;
  device: string | null;
  detail: string | null;
}

const ACTIVITY_KEPT = 500;

/**
 * What sync keeps on this device (the v70 tables): its settings and id, the project map, the base of each item and the
 * activity list. Never synced, and never dropped with the cache.
 */
export class SyncStateStore {
  private readonly s;

  constructor(private readonly db: DatabaseSync) {
    this.s = {
      get: db.prepare('SELECT value FROM sync_settings WHERE key = ?'),
      set: db.prepare('INSERT INTO sync_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'),
      del: db.prepare('DELETE FROM sync_settings WHERE key = ?'),
      links: db.prepare('SELECT project_id, path, how, linked_at FROM sync_projects ORDER BY project_id'),
      link: db.prepare('INSERT INTO sync_projects (project_id, path, how, linked_at) VALUES (?, ?, ?, ?) ON CONFLICT (project_id) DO UPDATE SET path = excluded.path, how = excluded.how, linked_at = excluded.linked_at'),
      unlink: db.prepare('DELETE FROM sync_projects WHERE project_id = ?'),
      base: db.prepare('SELECT item_id, version, hash FROM sync_base'),
      setBase: db.prepare('INSERT INTO sync_base (item_id, version, hash, synced_at) VALUES (?, ?, ?, ?) ON CONFLICT (item_id) DO UPDATE SET version = excluded.version, hash = excluded.hash, synced_at = excluded.synced_at'),
      clearBase: db.prepare('DELETE FROM sync_base'),
      forgetBase: db.prepare('DELETE FROM sync_base WHERE item_id = ?'),
      log: db.prepare('INSERT INTO sync_activity (at, kind, item_id, label, device, detail) VALUES (?, ?, ?, ?, ?, ?)'),
      trim: db.prepare('DELETE FROM sync_activity WHERE id <= (SELECT id FROM sync_activity ORDER BY id DESC LIMIT 1 OFFSET ?)'),
      activity: db.prepare('SELECT id, at, kind, item_id, label, device, detail FROM sync_activity ORDER BY id DESC LIMIT ?'),
    };
  }

  private getJson<T>(key: string): T | null {
    const row = this.s.get.get(key) as { value: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return null;
    }
  }

  private setJson(key: string, value: unknown): void {
    if (value === null) this.s.del.run(key);
    else this.s.set.run(key, JSON.stringify(value));
  }

  /** This device's id in the sync, made once and kept (also across turning sync off and on). */
  deviceId(): string {
    let id = this.getJson<string>('deviceId');
    if (!id) this.setJson('deviceId', (id = randomUUID()));
    return id;
  }

  deviceName(): string | null {
    return this.getJson<string>('deviceName');
  }

  setDeviceName(name: string): void {
    this.setJson('deviceName', name);
  }

  backend(): SyncBackendConfig | null {
    return this.getJson<SyncBackendConfig>('backend');
  }

  setBackend(config: SyncBackendConfig | null): void {
    this.setJson('backend', config);
  }

  what(): SyncWhat {
    const stored = this.getJson<Partial<SyncWhat>>('what');
    return { groups: { ...DEFAULT_WHAT.groups, ...(stored?.groups ?? {}) }, profiles: { ...(stored?.profiles ?? {}) }, parts: { ...(stored?.parts ?? {}) }, own: { ...(stored?.own ?? {}) } };
  }

  setWhat(what: SyncWhat): void {
    this.setJson('what', what);
  }

  /**
   * Your canvases changed here and on another device since their last sync, by item id: the other device's version
   * (and who made it, when) waits until you choose. Never synced: each device has its own.
   */
  canvasConflicts(): Record<string, CanvasConflict> {
    return this.getJson<Record<string, CanvasConflict>>('canvasConflicts') ?? {};
  }

  setCanvasConflicts(conflicts: Record<string, CanvasConflict>): void {
    this.setJson('canvasConflicts', conflicts);
  }

  /**
   * Items that look like they hold a secret, synced anyway because you said so, by item id: the hash of their files
   * then. A change to the files holds the item back again until you look. Never synced: each device decides its own.
   */
  includedHeld(): Record<string, string> {
    return this.getJson<Record<string, string>>('includedHeld') ?? {};
  }

  setIncludedHeld(included: Record<string, string>): void {
    this.setJson('includedHeld', included);
  }

  /**
   * Items whose line in What to sync was off or on Own and is Shared again, until a sync has settled each, with how
   * (`comingBack` in reconcile.ts).
   */
  comingBack(): Record<string, BackMode> {
    const stored = this.getJson<Record<string, BackMode> | string[]>('comingBack') ?? {};
    return Array.isArray(stored) ? Object.fromEntries(stored.map((id) => [id, 'merge' as const])) : stored;
  }

  setComingBack(ids: Readonly<Record<string, BackMode>>): void {
    this.setJson('comingBack', Object.keys(ids).length ? ids : null);
  }

  /** Whether you were asked once about keeping lines that are off as this device's own (or chose with Own there). */
  ownOffered(): boolean {
    return this.getJson<boolean>('ownOffered') === true;
  }

  setOwnOffered(): void {
    this.setJson('ownOffered', true);
  }

  /** Whether every profile got its match once (the names they synced as before): from then on a match only changes by hand. */
  profilesSettled(): boolean {
    return this.getJson<boolean>('profilesSettled') === true;
  }

  setProfilesSettled(settled: boolean): void {
    this.setJson('profilesSettled', settled ? true : null);
  }

  /** The folder each profile's items (by prefix) were last synced with; null before this was kept. */
  profileFolders(): Record<string, string> | null {
    return this.getJson<Record<string, string>>('profileFolders');
  }

  setProfileFolders(folders: Record<string, string>): void {
    this.setJson('profileFolders', folders);
  }

  /** Prefixes whose profile was matched anew and that still sync for the first time, with how that goes. */
  prefixFirstSync(): Record<string, 'merge' | 'replace'> {
    return this.getJson<Record<string, 'merge' | 'replace'>>('prefixFirstSync') ?? {};
  }

  setPrefixFirstSync(pending: Record<string, 'merge' | 'replace'>): void {
    this.setJson('prefixFirstSync', Object.keys(pending).length ? pending : null);
  }

  /**
   * Files in the folder of a profile that was matched anew that only came with the shared profile it left, with the hash
   * they came with: until the new match's first sync is over, the synced version wins over them.
   */
  matchCopies(): Record<string, string> {
    return this.getJson<Record<string, string>>('matchCopies') ?? {};
  }

  setMatchCopies(copies: Record<string, string>): void {
    this.setJson('matchCopies', Object.keys(copies).length ? copies : null);
  }

  /** What each profile here stood for at the last sync, by profile id: an item still names one that was removed since. */
  profileRefs(): Record<string, string> {
    return this.getJson<Record<string, string>>('profileRefs') ?? {};
  }

  setProfileRefs(refs: Record<string, string>): void {
    this.setJson('profileRefs', refs);
  }

  /** Whether the plain profile ids older Seshboards synced were gone through once (`ProfileMatches.adopt`). */
  profilesAdopted(): boolean {
    return this.getJson<boolean>('profilesAdopted') === true;
  }

  setProfilesAdopted(adopted: boolean): void {
    this.setJson('profilesAdopted', adopted ? true : null);
  }

  /**
   * Items whose profile another device chose, with the profile they have here: they mean the shared profile, so they
   * stay with it when this device matches its own profile to another one. Items you set here follow the profile.
   */
  profilePickedElsewhere(): Record<string, string> {
    return this.getJson<Record<string, string>>('profilePickedElsewhere') ?? {};
  }

  setProfilePickedElsewhere(picked: Record<string, string>): void {
    this.setJson('profilePickedElsewhere', Object.keys(picked).length ? picked : null);
  }

  /** Warnings about two accounts on one shared profile that you said are fine. */
  accountsKept(): string[] {
    return this.getJson<string[]>('accountsKept') ?? [];
  }

  setAccountsKept(keys: string[]): void {
    this.setJson('accountsKept', keys.length ? keys : null);
  }

  /** How the first sync with the current location settles what both sides have; cleared once it is done. */
  pendingFirstSync(): 'merge' | 'replace' | null {
    return this.getJson<'merge' | 'replace'>('firstSync');
  }

  setPendingFirstSync(mode: 'merge' | 'replace' | null): void {
    this.setJson('firstSync', mode);
  }

  /** Whether the location is encrypted (and so the data key must be at hand). */
  encrypted(): boolean {
    return this.getJson<boolean>('encrypted') === true;
  }

  setEncrypted(on: boolean): void {
    this.setJson('encrypted', on);
  }

  lastSync(): { at: number; error: string | null } | null {
    return this.getJson<{ at: number; error: string | null }>('lastSync');
  }

  setLastSync(value: { at: number; error: string | null }): void {
    this.setJson('lastSync', value);
  }

  /**
   * The Seshboard preferences and themes the renderer last reported, for the `seshboard` items, each with when it last
   * really changed on this device (0: not known, the first report: a first sync then takes the synced ones).
   */
  appSettings(): AppSettings | null {
    const stored = this.getJson<Partial<AppSettings> & { at?: number }>('appSettings');
    if (!stored) return null;
    // Stored before each had its own time: one time for both.
    return { preferences: stored.preferences ?? {}, themes: stored.themes ?? [], preferencesAt: stored.preferencesAt ?? stored.at ?? 0, themesAt: stored.themesAt ?? stored.at ?? 0 };
  }

  setAppSettings(value: AppSettings): void {
    this.setJson('appSettings', value);
  }

  /**
   * The renderer reported the preferences and themes as they are now. Each gets the time it changed: now, when it
   * differs from the last report; its old time when it doesn't; 0 on the first report, whose history isn't known (so a
   * device joining with its defaults never counts as newer than the sync). Answers whether anything changed.
   */
  reportAppSettings(preferences: unknown, themes: unknown[], now = Date.now()): boolean {
    const current = this.appSettings();
    if (!current) {
      this.setAppSettings({ preferences, themes, preferencesAt: 0, themesAt: 0 });
      return true;
    }
    const preferencesChanged = JSON.stringify(current.preferences) !== JSON.stringify(preferences);
    const themesChanged = JSON.stringify(current.themes) !== JSON.stringify(themes);
    if (!preferencesChanged && !themesChanged) return false;
    this.setAppSettings({ preferences, themes, preferencesAt: preferencesChanged ? now : current.preferencesAt, themesAt: themesChanged ? now : current.themesAt });
    return true;
  }

  /** Preferences or themes another device synced, kept as this device's own with the time of that change. */
  applySyncedAppSettings(change: { preferences?: unknown; themes?: unknown[] }, at: number): void {
    const current = this.appSettings() ?? { preferences: {}, themes: [], preferencesAt: 0, themesAt: 0 };
    this.setAppSettings({
      preferences: change.preferences ?? current.preferences,
      themes: change.themes ?? current.themes,
      preferencesAt: change.preferences !== undefined ? at : current.preferencesAt,
      themesAt: change.themes !== undefined ? at : current.themesAt,
    });
  }

  links(): ProjectLink[] {
    return (this.s.links.all() as Array<{ project_id: string; path: string | null; how: string; linked_at: number }>).map((r) => ({
      projectId: r.project_id,
      path: r.path,
      how: r.how === 'manual' || r.how === 'local-only' ? r.how : 'auto',
      linkedAt: r.linked_at,
    }));
  }

  link(projectId: string, path: string | null, how: LinkHow, now = Date.now()): void {
    this.s.link.run(projectId, path, how, now);
  }

  unlink(projectId: string): void {
    this.s.unlink.run(projectId);
  }

  base(): Map<string, BaseEntry> {
    return new Map((this.s.base.all() as Array<{ item_id: string; version: string; hash: string | null }>).map((r) => [r.item_id, { version: r.version, hash: r.hash }]));
  }

  setBase(entries: Array<{ id: string; version: string; hash: string | null }>, now = Date.now()): void {
    if (entries.length === 0) return;
    this.db.exec('BEGIN');
    try {
      for (const e of entries) this.s.setBase.run(e.id, e.version, e.hash, now);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Forgets the bases of the items under these prefixes: their next sync is a first sync, and nothing reads as deleted. */
  clearBaseOf(prefixes: readonly string[]): void {
    for (const id of this.base().keys()) if (prefixes.some((prefix) => id.startsWith(prefix))) this.s.forgetBase.run(id);
  }

  /** Forgets every base (turning sync off, or a new location): the next sync is a first sync. */
  clearBase(): void {
    this.s.clearBase.run();
    this.setComingBack({});
  }

  log(row: Omit<ActivityRow, 'id' | 'at'> & { at?: number }): void {
    this.s.log.run(row.at ?? Date.now(), row.kind, row.itemId, row.label, row.device, row.detail);
    this.s.trim.run(ACTIVITY_KEPT);
  }

  activity(limit = 100): ActivityRow[] {
    return (this.s.activity.all(limit) as Array<{ id: number; at: number; kind: ActivityRow['kind']; item_id: string | null; label: string; device: string | null; detail: string | null }>).map((r) => ({
      id: r.id,
      at: r.at,
      kind: r.kind,
      itemId: r.item_id,
      label: r.label,
      device: r.device,
      detail: r.detail,
    }));
  }
}
