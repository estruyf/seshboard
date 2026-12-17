import { syncedWinsFirst } from './itemIds.ts';
import { contentHash, isNewer, type ItemFiles, type SyncItem } from './itemFormat.ts';

/**
 * What one sync does with each item, from three views of it: this device's files (`local`), the sync location's
 * current version (`remote`) and what both were the last time this device synced it (`base`). Pure, so every case is
 * a unit test: an edit here, an edit there, both, a delete on either side, a first sync with Merge or Replace.
 *
 * - Only one side changed since the base: that side's version goes to the other.
 * - Both changed: the newer change wins (`isNewer`, the same answer on every device), the other goes to history.
 * - Both have it and this device never synced it: the same, except Seshboard's preferences and themes, where the synced
 *   ones win (`syncedWinsFirst`), so a device that joins never writes its own over every other device's.
 * - An edit beats a delete: a tombstone never removes a change made after the base, and a change made here is
 *   exported again over a tombstone.
 * - A file missing from the sync location is never a delete: the local version is written again.
 * - A line of What to sync turned on again (`comingBack`): the sync's version wins, whatever happened here meanwhile.
 */

/** An item as it is on this device. */
export interface LocalItem {
  id: string;
  label: string;
  files: ItemFiles;
  /** When it last changed here (the newest file's modified time). */
  modified: number;
}

/** What this device last synced for an item: the version, and the hash of its files (null: a tombstone). */
export interface BaseEntry {
  version: string;
  hash: string | null;
}

export type FirstSync = 'merge' | 'replace';

/**
 * How a line of What to sync goes Shared again. `merge`: the sync's version wins where both have an item, and what is
 * only here goes to the others. `replace`: what is only here leaves this device. `mine`: this device's version wins
 * where it has one. None of them deletes anything on another device.
 */
export type BackMode = 'merge' | 'replace' | 'mine';

export type SyncAction =
  /** Write this device's version (a tombstone when `files` is null) as the new current one. */
  | { type: 'export'; id: string; label: string; files: ItemFiles | null; updatedAt: number; previous: SyncItem | null; lost?: SyncItem }
  /** Bring the sync's version here (a tombstone: take the item off this device). `localLost` is this device's version that lost a clash. */
  | { type: 'import'; item: SyncItem; localLost: LocalItem | null }
  /** Both sides are the same already: only the base moves. */
  | { type: 'settle'; item: SyncItem }
  /** Replace with synced: an item only this device has is taken off it (after the backup). */
  | { type: 'remove'; local: LocalItem; item: SyncItem | null }
  /**
   * Both sides of a JSON settings file changed (or it is new on both, a first sync with Merge): the two are merged key by
   * key (`jsonMerge.ts`) against the base (null: none), written here, and sent as the new version.
   */
  | { type: 'merge'; local: LocalItem; item: SyncItem; base: BaseEntry | null }
  /**
   * Code changed on both sides (one of your canvases): nothing is written and the base stays, so it is the same clash on
   * every sync until you choose. This device keeps running its own version.
   */
  | { type: 'conflict'; local: LocalItem; item: SyncItem };

export interface ReconcileInput {
  local: ReadonlyMap<string, LocalItem>;
  remote: ReadonlyMap<string, SyncItem>;
  base: ReadonlyMap<string, BaseEntry>;
  /** Whether an id belongs to what this device syncs now (its tools, profiles, linked projects). */
  inScope(id: string): boolean;
  /**
   * This device's first sync with this location: how to settle items both sides have without a base. A function when it
   * differs by item (a profile matched to another shared one syncs for the first time, the rest doesn't).
   */
  firstSync: FirstSync | ((id: string) => FirstSync);
  deviceId: string;
  now: number;
  /** Whether a clash on this item merges the two sides (JSON settings files) instead of the newer winning whole. */
  mergeable?(id: string, local: LocalItem, remote: SyncItem): boolean;
  /** Whether a clash on this item waits for you (code: your canvases) instead of the newer winning whole. */
  holds?(id: string, local: LocalItem, remote: SyncItem): boolean;
  /**
   * Whether the sync's version of an item that waits for you was made without this device's last one (two devices
   * pushed at once, and Git kept the other): a clash, though this device changed nothing since.
   */
  diverged?(item: SyncItem, base: BaseEntry): boolean;
  /**
   * Whether this device's files hold the same content as the sync's version though the bytes differ (a JSON settings
   * file in another key order or spacing): then it is no change on either side.
   */
  equivalent?(local: LocalItem, remote: SyncItem): boolean;
  /**
   * Whether this device didn't sync the item for a while (its line in What to sync was off) and does again: the sync's
   * version wins, also its delete of an item this device synced before, and this device's own goes to history. What was
   * changed, paused or deleted here meanwhile was for this device only. With `mine` this device's version wins instead.
   */
  comingBack?(id: string): BackMode | undefined;
}

const hashOf = (item: LocalItem) => contentHash(item.files);

/**
 * Whether this device's version wins where both sides have the item and this device never synced it. A time of 0 is a
 * version whose history isn't known (preferences reported for the first time): it never wins.
 */
const localWinsFirst = (local: LocalItem, remote: SyncItem, deviceId: string) => !syncedWinsFirst(local.id) && local.modified > 0 && isNewer({ updatedAt: local.modified, deviceId, version: '' }, remote);

export function reconcile(input: ReconcileInput): SyncAction[] {
  const { local, remote, base } = input;
  const ids = new Set([...local.keys(), ...remote.keys(), ...base.keys()]);
  const actions: SyncAction[] = [];
  for (const id of [...ids].sort()) {
    if (!input.inScope(id)) continue;
    const L = local.get(id) ?? null;
    const R = remote.get(id) ?? null;
    const B = base.get(id) ?? null;
    const lHash = L ? hashOf(L) : null;
    const rHash = R && !R.deleted ? R.hash : null;
    // A new version is always later than the one it replaces, whatever the file's modified time says (a file copied
    // in with an old time, a clock behind), so the next clash anywhere still picks it.
    const exportLocal = (lost?: SyncItem): SyncAction => ({ type: 'export', id, label: L?.label ?? R?.label ?? id, files: L?.files ?? null, updatedAt: Math.max(L ? L.modified : input.now, R ? R.updatedAt + 1 : 0), previous: R, ...(lost ? { lost } : {}) });
    const replace = (typeof input.firstSync === 'function' ? input.firstSync(id) : input.firstSync) === 'replace';

    if (lHash === rHash || (L && R && !R.deleted && input.equivalent?.(L, R))) {
      // The same on both sides (or gone on both). A base that differs is moved up; nothing is written.
      if (R && (!B || B.version !== R.version)) actions.push({ type: 'settle', item: R });
      // A file missing from the sync location while this device has the item: written again.
      if (!R && L) actions.push(exportLocal());
      continue;
    }

    const back = input.comingBack?.(id);
    if (back) {
      const localLost = L && lHash !== B?.hash ? L : null;
      // Only here (a tombstone of something this device never synced is no delete of this one): it goes to the others.
      if (!R || (R.deleted && !B)) {
        actions.push(back === 'replace' && L ? { type: 'remove', local: L, item: R } : exportLocal());
      } else if (back === 'mine' && L) actions.push(exportLocal());
      else actions.push({ type: 'import', item: R, localLost });
      continue;
    }

    if (!B) {
      // Never synced here: a first sync, or an item new on one side.
      if (!R) {
        // Only here: Merge keeps it and syncs it, Replace takes it off this device.
        if (L) actions.push(replace ? { type: 'remove', local: L, item: null } : exportLocal());
        continue;
      }
      if (!L) {
        actions.push(R.deleted ? { type: 'settle', item: R } : { type: 'import', item: R, localLost: null });
        continue;
      }
      // Both have it, and it differs.
      if (R.deleted) {
        actions.push(replace ? { type: 'remove', local: L, item: R } : exportLocal());
        continue;
      }
      if (!replace && input.mergeable?.(id, L, R)) {
        actions.push({ type: 'merge', local: L, item: R, base: null });
        continue;
      }
      if (!replace && input.holds?.(id, L, R)) {
        actions.push({ type: 'conflict', local: L, item: R });
        continue;
      }
      const localWins = !replace && localWinsFirst(L, R, input.deviceId);
      actions.push(localWins ? exportLocal() : { type: 'import', item: R, localLost: L });
      continue;
    }

    const localChanged = lHash !== B.hash;
    // A missing remote file isn't a change there (see above): the local side is written again.
    const remoteChanged = R !== null && R.version !== B.version;
    if (!R) {
      if (L) actions.push(exportLocal());
      continue;
    }
    if (localChanged && !remoteChanged) {
      // A delete here over a tombstone there is no change; over a version, it writes a tombstone.
      if (L || !R.deleted) actions.push(exportLocal());
      continue;
    }
    if (!localChanged && remoteChanged) {
      if (L && !R.deleted && input.holds?.(id, L, R) && input.diverged?.(R, B)) {
        actions.push({ type: 'conflict', local: L, item: R });
        continue;
      }
      if (R.deleted ? L !== null : true) actions.push({ type: 'import', item: R, localLost: null });
      else actions.push({ type: 'settle', item: R });
      continue;
    }
    if (!localChanged && !remoteChanged) continue;
    // Both changed since the base.
    if (!L) {
      // Deleted here, changed there: the change wins.
      if (!R.deleted) actions.push({ type: 'import', item: R, localLost: null });
      else actions.push({ type: 'settle', item: R });
      continue;
    }
    if (R.deleted) {
      // Changed here, deleted there: the change is written over the tombstone.
      actions.push(exportLocal());
      continue;
    }
    if (input.mergeable?.(id, L, R)) {
      actions.push({ type: 'merge', local: L, item: R, base: B });
      continue;
    }
    if (input.holds?.(id, L, R)) {
      actions.push({ type: 'conflict', local: L, item: R });
      continue;
    }
    const localWins = isNewer({ updatedAt: L.modified, deviceId: input.deviceId, version: '' }, R);
    actions.push(localWins ? exportLocal(R) : { type: 'import', item: R, localLost: L });
  }
  return actions;
}

/** How a first sync would go, item by item, for the preview (Different, New, Only here, Same). */
export interface FirstSyncGroups {
  /** `merged`: a JSON settings file, whose two sides Merge combines key by key. */
  different: Array<{ id: string; label: string; newer: 'here' | 'synced' | 'merged' }>;
  incoming: Array<{ id: string; label: string }>;
  onlyHere: Array<{ id: string; label: string }>;
  same: Array<{ id: string; label: string }>;
}

export function firstSyncGroups(local: ReadonlyMap<string, LocalItem>, remote: ReadonlyMap<string, SyncItem>, inScope: (id: string) => boolean, deviceId: string, mergeable: (id: string) => boolean = () => false, equivalent: (local: LocalItem, remote: SyncItem) => boolean = () => false): FirstSyncGroups {
  const groups: FirstSyncGroups = { different: [], incoming: [], onlyHere: [], same: [] };
  const ids = [...new Set([...local.keys(), ...remote.keys()])].filter(inScope).sort();
  for (const id of ids) {
    const L = local.get(id);
    const R = remote.get(id);
    const live = R && !R.deleted ? R : null;
    if (L && live) {
      if (hashOf(L) === live.hash || equivalent(L, live)) groups.same.push({ id, label: L.label });
      else groups.different.push({ id, label: L.label, newer: mergeable(id) ? 'merged' : localWinsFirst(L, live, deviceId) ? 'here' : 'synced' });
    } else if (L) groups.onlyHere.push({ id, label: L.label });
    else if (live) groups.incoming.push({ id, label: live.label });
  }
  return groups;
}
