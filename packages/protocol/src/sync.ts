import { z } from 'zod';
import { SYNC_GROUPS } from './syncConstants.ts';

export { SYNC_GROUPS, SYNC_PASSPHRASE_MIN } from './syncConstants.ts';

/**
 * Device sync (docs/device-sync.md): what the engine says about it and what Settings › Sync and backup sends. The engine owns the
 * format and the loop; the UI only asks and shows.
 */

export const SyncGroupSchema = z.enum(SYNC_GROUPS);
export type SyncGroup = z.infer<typeof SyncGroupSchema>;

/**
 * Where sync goes: a private Git repository (any URL `git clone` takes). The engine also has a Folder backend (a folder
 * a cloud drive syncs), which the app doesn't offer yet: nothing here reaches it.
 */
export const SyncBackendInput = z.object({ kind: z.literal('git'), url: z.string().trim().min(1).max(2048) });
export type SyncBackendInput = z.infer<typeof SyncBackendInput>;

/** What opens an encrypted sync: its passphrase, or the recovery key shown at setup. */
export const SyncUnlock = z.union([z.object({ passphrase: z.string().min(1).max(1024) }), z.object({ recoveryKey: z.string().min(1).max(200) })]);
export type SyncUnlock = z.infer<typeof SyncUnlock>;

/** Something on this device that sync needs the person for (the "Sync needs you" list). */
export const SyncIssue = z.object({
  key: z.string(),
  kind: z.enum(['heldItem', 'missingToken', 'projectNotHere', 'projectMoved', 'chooseClone', 'signIn', 'signing', 'appTooOld', 'unreadable', 'canvasConflict']),
  label: z.string(),
  detail: z.string().nullable(),
  /** The item or project it is about, for the link to fix it. */
  itemId: z.string().nullable().default(null),
  projectId: z.string().nullable().default(null),
  /** A held item: where its text looks like a secret (the file, its line, the match with the value hidden). */
  hits: z.array(z.object({ path: z.string(), file: z.string(), line: z.number().int(), label: z.string(), excerpt: z.string() })).optional(),
});
export type SyncIssue = z.infer<typeof SyncIssue>;

export const SyncState = z.enum(['off', 'idle', 'syncing', 'offline', 'paused', 'locked', 'needsUpdate']);
export type SyncState = z.infer<typeof SyncState>;

export const SyncStatus = z.object({
  /**
   * `off`; `idle` (all synced); `syncing`; `offline` (Git can't reach the repository: changes wait); `paused` (sync
   * itself failed: `lastError`); `locked` (an encrypted sync whose key this device doesn't have: unlock it);
   * `needsUpdate` (the sync was written by a newer Seshboard).
   */
  state: SyncState,
  backend: z.object({ kind: z.enum(['folder', 'git']), location: z.string() }).nullable(),
  encrypted: z.boolean(),
  deviceId: z.string(),
  deviceName: z.string(),
  lastSyncAt: z.number().nullable(),
  /** Where Seshboard keeps its Git clone of the sync (`~/.seshboard/sync`), whether or not sync is on. */
  cloneDir: z.string(),
  lastError: z.string().nullable(),
  /** Git: commits made here that haven't reached the repository yet. */
  waiting: z.number().int(),
  /** Items in the sync. */
  items: z.number().int(),
  issues: z.array(SyncIssue),
});
export type SyncStatus = z.infer<typeof SyncStatus>;

/** Settings › Sync and backup's check of a Git repository before it is used. */
export const SyncGitCheck = z.object({
  url: z.string(),
  reachable: z.boolean(),
  empty: z.boolean(),
  hasSync: z.boolean(),
  encrypted: z.boolean(),
  /** `public` is refused unless the sync is encrypted. */
  visibility: z.enum(['public', 'private', 'local', 'unknown']),
  problem: z.string().nullable(),
});
export type SyncGitCheck = z.infer<typeof SyncGitCheck>;

const PreviewEntry = z.object({ id: z.string(), label: z.string() });

/** The first sync on a device with its own setup: what Merge or Replace would do, grouped. */
export const SyncPreview = z.object({
  encrypted: z.boolean(),
  /** `merged`: a JSON settings file, whose two sides Merge combines key by key. */
  different: z.array(PreviewEntry.extend({ newer: z.enum(['here', 'synced', 'merged']) })),
  incoming: z.array(PreviewEntry),
  onlyHere: z.array(PreviewEntry),
  same: z.array(PreviewEntry),
  /** Items here held back (a token in them): they stay here until fixed. */
  held: z.array(PreviewEntry.extend({ reason: z.string() })),
  devices: z.array(z.string()),
});
export type SyncPreview = z.infer<typeof SyncPreview>;

const ComingBackEntry = z.object({ id: z.string(), name: z.string() });

/** What ticking Schedules again in What to sync changes on this device (the synced version wins). */
export const SyncComingBack = z.object({
  /** The sync answered. If not, this is from its last copy here. */
  reached: z.boolean(),
  /** Differs from the synced one, which replaces it. `pause`: what the synced one does to its pause here. */
  replaced: z.array(ComingBackEntry.extend({ pause: z.enum(['paused', 'resumed']).nullable() })),
  /** Deleted on another device meanwhile: it goes here too. */
  removed: z.array(ComingBackEntry),
  /** In the sync and not here, also one deleted here meanwhile. */
  added: z.array(ComingBackEntry),
  /** Only here: it goes to the other devices. */
  sent: z.array(ComingBackEntry),
});
export type SyncComingBack = z.infer<typeof SyncComingBack>;

export const SyncDevice = z.object({
  id: z.string(),
  name: z.string(),
  os: z.enum(['macos', 'windows', 'linux']),
  appVersion: z.string(),
  /** When that device last finished a sync (it writes this itself). */
  lastSyncedAt: z.number(),
  /** How many tool profiles it syncs; null when its record doesn't say. */
  profiles: z.number().int().nullable(),
  thisDevice: z.boolean(),
  /** It reads an older format than the sync now has: it needs a Seshboard update to read the newer items. */
  needsUpdate: z.boolean(),
});
export type SyncDevice = z.infer<typeof SyncDevice>;

export const SyncProject = z.object({
  /** '' for a folder without a remote that isn't synced yet. */
  projectId: z.string(),
  label: z.string(),
  path: z.string().nullable(),
  state: z.enum(['linked', 'choose', 'notHere', 'moved', 'localOnly', 'noRemote']),
  /** Two clones here: the folders to pick from. */
  candidates: z.array(z.string()),
  how: z.enum(['auto', 'manual', 'local-only']).nullable(),
});
export type SyncProject = z.infer<typeof SyncProject>;

export const SyncActivityEntry = z.object({
  id: z.number(),
  at: z.number(),
  kind: z.enum(['exported', 'imported', 'deleted', 'removed', 'conflict', 'merged', 'restored', 'held', 'error', 'setup']),
  itemId: z.string().nullable(),
  label: z.string(),
  /** The device the change came from, by name. */
  device: z.string().nullable(),
  detail: z.string().nullable(),
});
export type SyncActivityEntry = z.infer<typeof SyncActivityEntry>;

export const SyncHistoryEntry = z.object({
  version: z.string(),
  updatedAt: z.number(),
  device: z.string(),
  deleted: z.boolean(),
  bytes: z.number().int(),
  /** The version in the sync now. */
  current: z.boolean(),
});
export type SyncHistoryEntry = z.infer<typeof SyncHistoryEntry>;

/** Settings › Sync and backup › What to sync: each group with what it holds here, and each profile's "Sync as" name. */
export const SyncWhatInfo = z.object({
  groups: z.array(
    z.object({
      group: SyncGroupSchema,
      enabled: z.boolean(),
      items: z.number().int(),
      bytes: z.number().int(),
      held: z.number().int(),
      /** What the group holds, by kind ("Skills", "settings.json"), with how many and their size. */
      /** Each line can be turned off on its own (`enabled`): an item of a line that is off isn't sent or brought in. */
      parts: z.array(z.object({ key: z.string(), label: z.string(), count: z.number().int(), bytes: z.number().int(), enabled: z.boolean() })),
    }),
  ),
  profiles: z.array(z.object({ profileId: z.string(), provider: z.enum(['claude', 'codex', 'copilot', 'antigravity', 'vibe']), name: z.string(), syncAs: z.string().nullable(), folder: z.string().nullable(), builtIn: z.boolean() })),
  /** Items held back on this device: a token in their text. */
  held: z.array(z.object({ id: z.string(), label: z.string(), reason: z.string() })),
  /** Settings files whose tokens stay on this device (they sync without them). */
  tokens: z.array(z.object({ id: z.string(), label: z.string(), servers: z.array(z.string()) })),
});
export type SyncWhatInfo = z.infer<typeof SyncWhatInfo>;

/** What a sync brought in, for the restart banner and notices (slice 5). */
export const SyncApplied = z.object({
  /** The devices the changes came from, by name. */
  devices: z.array(z.string()),
  items: z.array(z.object({ id: z.string(), label: z.string() })),
  /** Sessions that use these need a restart: by provider and profile (null: every profile), and project (null: every project). */
  restart: z.array(z.object({ provider: z.enum(['claude', 'codex', 'copilot']), profileId: z.string().nullable(), projectRoot: z.string().nullable(), labels: z.array(z.string()) })),
});
export type SyncApplied = z.infer<typeof SyncApplied>;
