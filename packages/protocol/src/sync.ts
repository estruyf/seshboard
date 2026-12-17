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
  kind: z.enum(['heldItem', 'missingToken', 'projectNotHere', 'projectMoved', 'chooseClone', 'signIn', 'signing', 'appTooOld', 'unreadable', 'canvasConflict', 'profileMatch', 'accountsDiffer', 'profileFolder', 'profileNotHere']),
  label: z.string(),
  detail: z.string().nullable(),
  /** The item or project it is about, for the link to fix it. */
  itemId: z.string().nullable().default(null),
  projectId: z.string().nullable().default(null),
  /** The profile on this device it is about. */
  profileId: z.string().nullable().optional(),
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
  /** The shared profiles' names by their reference in an item (`profileRef.ts`), for an item whose profile isn't matched here. */
  profileNames: z.record(z.string(), z.string()).default({}),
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

/**
 * How one of Seshboard's lines in What to sync goes on a device: `shared` (every device on Shared has the same), `own`
 * (this device's version, in the sync under this device) or `off` (it stays here, not in the sync).
 */
export const SyncLineMode = z.enum(['shared', 'own', 'off']);
export type SyncLineMode = z.infer<typeof SyncLineMode>;

/**
 * What happens to this device's version when a line goes Shared again: `replace` (only the shared version stays here),
 * `merge` (the shared version wins, and what is only here goes to the other devices) or `mine` (this device's version
 * becomes the shared one; nothing is deleted on another device).
 */
export const SyncLineBack = z.enum(['replace', 'merge', 'mine']);
export type SyncLineBack = z.infer<typeof SyncLineBack>;

/** One device in Settings › Sync and backup › Shared or own. */
export const SyncLineDevice = z.object({
  id: z.string(),
  name: z.string(),
  thisDevice: z.boolean(),
  /** False: it left the device list, and only its own version is still in the sync. */
  listed: z.boolean(),
  /** How each line syncs there, by line key: a `SyncLineMode`, or another word from a newer Seshboard. Null: an older Seshboard, which doesn't say. */
  modes: z.record(z.string(), z.string()).nullable(),
  /** The own versions the sync has of it, by line key, also of a line it shares now. */
  own: z.record(z.string(), z.object({ items: z.number().int(), at: z.number() })),
});
export type SyncLineDevice = z.infer<typeof SyncLineDevice>;

/** Settings › Sync and backup › Shared or own: Seshboard's lines, and how each device syncs them. */
export const SyncLinesInfo = z.object({
  /** `count`: the items it holds on this device. `suggest`: why Own fits it better on most devices. */
  lines: z.array(z.object({ key: z.string(), label: z.string(), count: z.number().int(), mode: SyncLineMode, suggest: z.string().nullable() })),
  devices: z.array(SyncLineDevice),
  /** Lines that are off here, to ask once whether to keep them as this device's own. Empty once you answered. */
  offer: z.array(z.string()),
});
export type SyncLinesInfo = z.infer<typeof SyncLinesInfo>;

const ComingBackEntry = z.object({ id: z.string(), name: z.string() });

/** What a line that goes Shared again changes on this device, when the shared version wins. */
export const SyncComingBack = z.object({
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

/** What going Shared again changes on this device, for each line. */
export const SyncLinesShared = z.object({
  /** The sync answered. If not, this is from its last copy here. */
  reached: z.boolean(),
  lines: z.array(SyncComingBack.extend({ key: z.string() })),
});
export type SyncLinesShared = z.infer<typeof SyncLinesShared>;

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
      parts: z.array(z.object({ key: z.string(), label: z.string(), count: z.number().int(), bytes: z.number().int(), enabled: z.boolean(), /** One of Seshboard's lines: how it syncs here. */ mode: SyncLineMode.optional() })),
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

/** What a profile can be matched to: a shared profile that is in the sync, a new one by this name, or nothing (Don't sync). */
export const SyncMatchTarget = z.union([z.object({ kind: z.literal('shared'), name: z.string().trim().min(1).max(100) }), z.object({ kind: z.literal('new'), name: z.string().trim().min(1).max(60) }), z.object({ kind: z.literal('none') })]);
export type SyncMatchTarget = z.infer<typeof SyncMatchTarget>;

const SyncTool = z.enum(['claude', 'codex', 'copilot', 'antigravity', 'vibe']);

/**
 * Settings › Sync and backup › Profiles: the shared profiles, and which profile of each device stands for which. The
 * same folder can hold another account on another device, so each device says it for itself.
 */
export const SyncProfilesInfo = z.object({
  shared: z.array(z.object({ tool: SyncTool, /** The shared profile's id (its name without case). */ id: z.string(), name: z.string(), /** Items in the sync under it. */ items: z.number().int() })),
  devices: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      thisDevice: z.boolean(),
      lastSyncedAt: z.number(),
      /** False: an older Seshboard, which matches its profiles by name and doesn't say which. */
      reports: z.boolean(),
      profiles: z.array(
        z.object({
          /** This device's profile id; '' for another device's. */
          profileId: z.string(),
          tool: SyncTool,
          name: z.string(),
          folder: z.string(),
          /** The shared profile it stands for; null: it doesn't sync. */
          sharedId: z.string().nullable(),
          /** No match picked yet: it waits for you. */
          open: z.boolean(),
          /** Who is signed in: on this device the account itself, on another only whether it is one of this device's. */
          account: z.string().nullable(),
        }),
      ),
    }),
  ),
  /** What a profile here could be matched to, best first: the same account, then the same name. Never done by itself. */
  suggestions: z.array(z.object({ profileId: z.string(), sharedId: z.string(), name: z.string(), why: z.enum(['account', 'name']), device: z.string().nullable() })),
  /** Two devices signed in to different accounts on one shared profile. `key` is for Keep it. */
  accounts: z.array(z.object({ key: z.string(), profileId: z.string(), sharedId: z.string(), text: z.string() })),
});
export type SyncProfilesInfo = z.infer<typeof SyncProfilesInfo>;

/** What matching a profile to another shared one would do, before it is done. */
export const SyncMatchPreview = SyncPreview.omit({ devices: true, encrypted: true }).extend({
  /** Files that came here with the shared profile it leaves, and weren't changed here: Merge takes them off this folder, as they stay with that one. */
  leaving: z.array(z.object({ id: z.string(), label: z.string() })),
  /** Schedules, triggers and queued prompts here with this profile: those that keep it, those that stay with the shared one it leaves, and those that were waiting for the new one. */
  uses: z.object({ follow: z.array(z.string()), stay: z.array(z.string()), arrive: z.array(z.string()) }),
});
export type SyncMatchPreview = z.infer<typeof SyncMatchPreview>;
