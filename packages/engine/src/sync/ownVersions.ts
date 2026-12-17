import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contentHash, newVersion, type SyncItem } from './itemFormat.ts';
import type { LocalItem } from './reconcile.ts';
import { SyncStore, writeWhole, type Codec } from './syncStore.ts';

/*
 * Own versions (docs/device-sync.md, Shared, Own or Off): a line of What to sync on Own keeps this device's version in
 * the sync, under this device, where it is backed up and other devices can copy it:
 *
 * ```
 * scopes/<scope>/scope.json                      whose it is
 * scopes/<scope>/items/<name>.json               its items, in the same format as the shared ones
 * scopes/<scope>/history/<name>/<version>.json   their older versions
 * ```
 *
 * A folder of its own, beside `items/`: a Seshboard from before this (1.6.0 and older) reads only `items/`, `devices/`
 * and `history/`, so it never takes an own version for a shared one, and never changes or deletes it.
 *
 * Only the device itself writes its scope, so there are no clashes in it: the scope follows what is on the device. The
 * scope's name says its kind (`device-<id>`), so a group of devices (`group-<id>`) can get one later.
 */

const SCOPES = 'scopes';
const SCOPE_FORMAT = 1;

export const deviceScope = (deviceId: string) => `device-${deviceId}`;

export interface ScopeOwner {
  format: number;
  kind: 'device';
  id: string;
  name: string;
}

/** The sync's codec for one scope: a file moved to another scope by hand doesn't open there in an encrypted sync. */
const scopedCodec = (codec: Codec, scope: string): Codec => ({
  encrypted: codec.encrypted,
  name: (id) => codec.name(id),
  encode: (aad, text) => codec.encode(`${scope}/${aad}`, text),
  decode: (aad, text) => codec.decode(`${scope}/${aad}`, text),
});

/** One scope of a sync, as a store of its own. */
export const scopeStore = (store: SyncStore, scope: string): SyncStore => new SyncStore(join(store.root, SCOPES, scope), scopedCodec(store.codec, scope));

function readOwner(scope: SyncStore): ScopeOwner | null {
  try {
    const raw = JSON.parse(scope.codec.decode('scope', readFileSync(join(scope.root, 'scope.json'), 'utf8'))) as Partial<ScopeOwner>;
    if (raw.kind !== 'device' || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
    return { format: typeof raw.format === 'number' ? raw.format : SCOPE_FORMAT, kind: 'device', id: raw.id, name: raw.name };
  } catch {
    return null;
  }
}

/** The devices that keep own versions in this sync, also one that left the device list (a computer that was reinstalled). */
export function readScopes(store: SyncStore): Array<{ owner: ScopeOwner; items: SyncItem[] }> {
  let names: string[];
  try {
    names = readdirSync(join(store.root, SCOPES));
  } catch {
    return [];
  }
  return names.sort().flatMap((name) => {
    const scope = scopeStore(store, name);
    const owner = readOwner(scope);
    return owner && deviceScope(owner.id) === name ? [{ owner, items: [...scope.readItems().items.values()].filter((i) => !i.deleted) }] : [];
  });
}

/**
 * Brings this device's scope up to what is on the device. `covers`: the ids this says something about (its line is on
 * Own, and its source could be read): one that is covered and not here was deleted, the rest stays as it is. Answers how
 * many items changed; nothing is written when nothing did.
 */
export function writeOwn(input: { store: SyncStore; device: { id: string; name: string }; local: ReadonlyMap<string, LocalItem>; covers(id: string): boolean; same?(mine: LocalItem, theirs: SyncItem): boolean; now: number }): number {
  const { store, device, local, covers, now } = input;
  const scope = scopeStore(store, deviceScope(device.id));
  const { items, problems } = scope.readItems();
  // A file that doesn't read now (a newer Seshboard's, or not whole yet) is never written over.
  const unreadable = new Set(problems.map((p) => p.file.replace(/\.json$/, '')));
  let changes = 0;
  const write = (id: string, label: string, files: LocalItem['files'] | null, modified: number, previous: SyncItem | null) => {
    scope.writeItem(newVersion({ id, files, updatedAt: Math.max(modified || now, (previous?.updatedAt ?? 0) + 1), deviceId: device.id, label, parent: previous?.version ?? null }), previous);
    changes++;
  };
  for (const [id, item] of local) {
    if (!covers(id) || unreadable.has(scope.codec.name(id))) continue;
    const there = items.get(id) ?? null;
    if (there && !there.deleted && (there.hash === contentHash(item.files) || input.same?.(item, there))) continue;
    write(id, item.label, item.files, item.modified, there);
  }
  for (const there of items.values()) if (!there.deleted && !local.has(there.id) && covers(there.id)) write(there.id, there.label, null, now, there);
  if (changes || items.size) {
    const owner = readOwner(scope);
    if (!owner || owner.name !== device.name) {
      mkdirSync(scope.root, { recursive: true });
      writeWhole(join(scope.root, 'scope.json'), scope.codec.encode('scope', `${JSON.stringify({ format: SCOPE_FORMAT, kind: 'device', id: device.id, name: device.name } satisfies ScopeOwner, null, 1)}\n`));
      changes ||= 1;
    }
  }
  return changes;
}
