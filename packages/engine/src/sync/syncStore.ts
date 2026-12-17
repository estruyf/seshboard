import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ITEM_FORMAT, STORE_FORMAT, isNewer, parseItem, plainFileName, serializeItem, type ParseProblem, type SyncItem } from './itemFormat.ts';
import { parseDeviceProfiles, type DeviceProfile } from './profileMap.ts';
import { CryptoError, decryptBlob, encryptBlob, encryptedFileId, parseKeyfile, type Keyfile } from './syncCrypto.ts';

/**
 * The files in a sync location (a folder a cloud drive syncs, or Seshboard's own Git clone):
 *
 * ```
 * seshboard-sync.json            the manifest: format, whether it is encrypted
 * keyfile.json                   the wrapped data key (encrypted only)
 * devices/<device id>.json       each device: name, OS, Seshboard version, last sync
 * items/<name>.json              the current version of each item (a tombstone once deleted)
 * history/<name>/<version>.json  older versions, the newest few
 * ```
 *
 * Only Seshboard writes here, each file whole (written aside, then renamed), so a reader never sees half a file. A
 * file that is missing is never read as a delete: only a tombstone deletes.
 */

export const MANIFEST = 'seshboard-sync.json';
export const KEYFILE = 'keyfile.json';
/** Older versions kept per item. */
export const HISTORY_KEPT = 20;

export interface Manifest {
  kind: 'seshboard-sync';
  format: number;
  encrypted: boolean;
  createdAt: number;
}

/** One device, as it writes itself into `devices/`. */
export interface DeviceRecord {
  format: number;
  id: string;
  name: string;
  os: 'macos' | 'windows' | 'linux';
  appVersion: string;
  /** The newest item format this device reads: an older device says it needs an update. */
  readsFormat: number;
  /** When this device last finished a sync (ms). */
  lastSyncedAt: number;
  /** How many tool profiles it syncs (for "macOS · 4 profiles"); null from a record written before it said. */
  profiles: number | null;
  /**
   * When this device ran the schedules that have no computer yet, by schedule id. Being there at all says its Seshboard
   * knows where a schedule runs; null from one that doesn't (1.6.0 and older), which runs every schedule that is on.
   */
  scheduleRuns: Record<string, number[]> | null;
  /**
   * Which shared profile each of its profiles stands for (`profileMap.ts`). Null in a record an older Seshboard wrote:
   * that device goes by names alone.
   */
  profileMap: DeviceProfile[] | null;
  /**
   * How each of Seshboard's lines syncs there, by part key: `shared`, `own` or `off`. Any other word is a newer
   * Seshboard's. Null from an older one, which doesn't say.
   */
  lines: Record<string, string> | null;
}

/** How files are named and sealed: readable JSON, or encrypted with the data key. */
export interface Codec {
  encrypted: boolean;
  /** The file name (without `.json`) of an item's current version and its history folder. */
  name(id: string): string;
  encode(aad: string, text: string): string;
  /** Throws `CryptoError` for a file that doesn't open. */
  decode(aad: string, fileText: string): string;
}

export const plainCodec: Codec = {
  encrypted: false,
  name: plainFileName,
  encode: (_aad, text) => text,
  decode: (_aad, text) => text,
};

export function encryptedCodec(dataKey: Buffer): Codec {
  return {
    encrypted: true,
    name: (id) => encryptedFileId(dataKey, id),
    encode: (aad, text) => `${JSON.stringify({ encrypted: encryptBlob(dataKey, aad, text) })}\n`,
    decode: (aad, text) => {
      let raw: { encrypted?: unknown };
      try {
        raw = JSON.parse(text) as { encrypted?: unknown };
      } catch {
        throw new CryptoError('damaged', 'Not JSON');
      }
      return decryptBlob(dataKey, aad, raw?.encrypted);
    },
  };
}

/** Writes a file whole: aside under a hidden name (cloud drives and readers skip it), then renamed into place. */
export function writeWhole(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const aside = join(dirname(path), `.${randomBytes(6).toString('hex')}.tmp`);
  writeFileSync(aside, text);
  renameSync(aside, path);
}

const readText = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

const jsonFiles = (dir: string): string[] => {
  try {
    // Hidden files: our own half-written ones, iCloud's placeholders for files it hasn't downloaded yet.
    return readdirSync(dir).filter((name) => name.endsWith('.json') && !name.startsWith('.'));
  } catch {
    return [];
  }
};

/** The manifest of a sync location; null when there is none (a new location), or it isn't readable. */
export function readManifest(root: string): Manifest | null {
  const text = readText(join(root, MANIFEST));
  if (text === null) return null;
  try {
    const raw = JSON.parse(text) as Partial<Manifest>;
    if (raw.kind !== 'seshboard-sync' || typeof raw.format !== 'number') return null;
    return { kind: 'seshboard-sync', format: raw.format, encrypted: raw.encrypted === true, createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0 };
  } catch {
    return null;
  }
}

export function writeManifest(root: string, encrypted: boolean, now = Date.now()): Manifest {
  const manifest: Manifest = { kind: 'seshboard-sync', format: STORE_FORMAT, encrypted, createdAt: now };
  writeWhole(join(root, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

export function readKeyfile(root: string): Keyfile | null {
  const text = readText(join(root, KEYFILE));
  if (text === null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new CryptoError('damaged', 'keyfile.json is damaged.');
  }
  return parseKeyfile(raw);
}

export const writeKeyfile = (root: string, keyfile: Keyfile) => writeWhole(join(root, KEYFILE), `${JSON.stringify(keyfile, null, 2)}\n`);

/**
 * The file a cloud drive's second copy stands for, as `conflictBase` does for memory files: Dropbox's
 * `name (… conflicted copy …).json`, iCloud's `name 2.json`, OneDrive's and Google Drive's `name (1).json` or
 * `name-DEVICE.json`, when `name.json` is there too. Null for any other file.
 */
export function copyBase(file: string, exists: (name: string) => boolean): string | null {
  for (const pattern of [/^(.+?) \([^)]*conflicted copy[^)]*\)\.json$/i, /^(.+?) \d+\.json$/, /^(.+?) \(\d+\)\.json$/, /^(.+?)-[A-Za-z0-9_-]+\.json$/]) {
    const base = pattern.exec(file)?.[1];
    if (base && exists(`${base}.json`)) return `${base}.json`;
  }
  return null;
}

export interface StoreRead {
  items: Map<string, SyncItem>;
  /** Files that couldn't be used this time: written by a newer Seshboard, or damaged (or not synced whole yet). */
  problems: Array<{ file: string; problem: ParseProblem }>;
}

/** The items, devices and history of one sync location, read and written through its codec. */
export class SyncStore {
  constructor(
    readonly root: string,
    readonly codec: Codec,
  ) {}

  private itemPath(name: string) {
    return join(this.root, 'items', `${name}.json`);
  }

  private decodeItem(name: string, text: string): { item: SyncItem } | { problem: ParseProblem } {
    let plain: string;
    try {
      plain = this.codec.decode(`item:${name}`, text);
    } catch (error) {
      return { problem: error instanceof CryptoError && error.reason === 'newer' ? 'newer' : 'damaged' };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(plain);
    } catch {
      return { problem: 'damaged' };
    }
    return parseItem(raw);
  }

  /**
   * Every item's current version. A second copy of a file that a cloud drive made in a clash (`name 2.json`,
   * `name (conflicted copy …).json`) is folded in: the newer of the two stays, the other goes to history, and the copy
   * is taken out.
   */
  readItems(): StoreRead {
    const items = new Map<string, SyncItem>();
    const problems: StoreRead['problems'] = [];
    const dir = join(this.root, 'items');
    const names = jsonFiles(dir);
    const present = new Set(names);
    const copies: Array<{ file: string; item: SyncItem }> = [];
    for (const file of names) {
      const base = copyBase(file, (n) => present.has(n));
      const name = (base ?? file).slice(0, -'.json'.length);
      const text = readText(join(dir, file));
      if (text === null) continue;
      const read = this.decodeItem(name, text);
      if ('problem' in read) {
        problems.push({ file, problem: read.problem });
        continue;
      }
      // A record must be in its own file: one moved or copied under another item's name is not used.
      if (this.codec.name(read.item.id) !== name) {
        problems.push({ file, problem: 'damaged' });
        continue;
      }
      if (base) copies.push({ file, item: read.item });
      else items.set(read.item.id, read.item);
    }
    for (const { file, item } of copies) {
      const current = items.get(item.id);
      if (!current || isNewer(item, current)) {
        if (current) this.saveHistory(current);
        this.writeItem(item, null);
        items.set(item.id, item);
      } else this.saveHistory(item);
      rmSync(join(dir, file), { force: true });
    }
    return { items, problems };
  }

  /** Writes an item's new current version; the one it replaces (when given) goes to history. */
  writeItem(item: SyncItem, previous: SyncItem | null): void {
    if (previous && previous.version !== item.version) this.saveHistory(previous);
    const name = this.codec.name(item.id);
    writeWhole(this.itemPath(name), this.codec.encode(`item:${name}`, serializeItem(item)));
  }

  /** Keeps a version in the item's history (the newest `HISTORY_KEPT`). */
  saveHistory(item: SyncItem): void {
    const name = this.codec.name(item.id);
    const dir = join(this.root, 'history', name);
    const path = join(dir, `${item.version.replace(/[^A-Za-z0-9-]/g, '')}.json`);
    if (existsSync(path)) return;
    writeWhole(path, this.codec.encode(`item:${name}`, serializeItem(item)));
    const versions = this.history(item.id);
    for (const old of versions.slice(HISTORY_KEPT)) rmSync(join(dir, `${old.version.replace(/[^A-Za-z0-9-]/g, '')}.json`), { force: true });
  }

  /** An item's older versions, newest first. */
  history(id: string): SyncItem[] {
    const name = this.codec.name(id);
    const dir = join(this.root, 'history', name);
    const out: SyncItem[] = [];
    for (const file of jsonFiles(dir)) {
      const text = readText(join(dir, file));
      if (text === null) continue;
      const read = this.decodeItem(name, text);
      if ('item' in read && read.item.id === id) out.push(read.item);
    }
    return out.sort((a, b) => (isNewer(a, b) ? -1 : 1));
  }

  /** Decodes one item file's text (a Git clash's two sides), checking it belongs to `name`. */
  decodeFile(name: string, text: string): SyncItem | null {
    const read = this.decodeItem(name, text);
    return 'item' in read && this.codec.name(read.item.id) === name ? read.item : null;
  }

  /** The text of an item file, sealed for `name`. */
  encodeFile(item: SyncItem): string {
    return this.codec.encode(`item:${this.codec.name(item.id)}`, serializeItem(item));
  }

  readDevices(): DeviceRecord[] {
    const dir = join(this.root, 'devices');
    return jsonFiles(dir).flatMap((file) => {
      const id = file.slice(0, -'.json'.length);
      const text = readText(join(dir, file));
      if (text === null) return [];
      try {
        const raw = JSON.parse(this.codec.decode(`device:${id}`, text)) as Partial<DeviceRecord>;
        if (raw.id !== id || typeof raw.name !== 'string') return [];
        return [
          {
            format: typeof raw.format === 'number' ? raw.format : 1,
            id,
            name: raw.name,
            os: raw.os === 'windows' || raw.os === 'linux' ? raw.os : 'macos',
            appVersion: typeof raw.appVersion === 'string' ? raw.appVersion : 'unknown',
            readsFormat: typeof raw.readsFormat === 'number' ? raw.readsFormat : ITEM_FORMAT,
            lastSyncedAt: typeof raw.lastSyncedAt === 'number' ? raw.lastSyncedAt : 0,
            profiles: typeof raw.profiles === 'number' ? raw.profiles : null,
            scheduleRuns: readRuns(raw.scheduleRuns),
            profileMap: parseDeviceProfiles(raw.profileMap),
            lines: readLines(raw.lines),
          },
        ];
      } catch {
        return [];
      }
    });
  }

  writeDevice(record: DeviceRecord): void {
    writeWhole(join(this.root, 'devices', `${record.id}.json`), this.codec.encode(`device:${record.id}`, `${JSON.stringify(record, null, 1)}\n`));
  }

  /** Takes a device's record out (a device that is gone). Its items stay: they are the sync's, not the device's. */
  removeDevice(id: string): boolean {
    const path = join(this.root, 'devices', `${id}.json`);
    if (!existsSync(path)) return false;
    rmSync(path, { force: true });
    return true;
  }

  /** How many item files there are and how many bytes they take (for the status line). */
  size(): { files: number; bytes: number } {
    let files = 0;
    let bytes = 0;
    for (const file of jsonFiles(join(this.root, 'items'))) {
      try {
        bytes += statSync(join(this.root, 'items', file)).size;
        files++;
      } catch {
        // Gone since the listing.
      }
    }
    return { files, bytes };
  }
}

function readLines(raw: unknown): DeviceRecord['lines'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

function readRuns(raw: unknown): DeviceRecord['scheduleRuns'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return Object.fromEntries(Object.entries(raw).map(([id, times]) => [id, Array.isArray(times) ? times.filter((t): t is number => typeof t === 'number') : []]));
}
