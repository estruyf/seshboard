import { createHash, randomUUID } from 'node:crypto';

/**
 * The sync format (docs/device-sync.md): one file per item in the sync location, each a JSON record with its id, the
 * moment of the change, the device that made it and the format it is written in. Plain module, no I/O, so both
 * devices of a test and every backend agree on it.
 */

/** The item format this build writes. A newer one is never overwritten: this device says it needs an update. */
export const ITEM_FORMAT = 1;
/** The store's own format (`seshboard-sync.json`): the layout of folders and files. */
export const STORE_FORMAT = 1;

/** What an item belongs to; the first part of its id. */
export const SYNC_KINDS = ['claude', 'codex', 'copilot', 'memory', 'project-memory', 'seshboard', 'canvas', 'shared-schedule', 'persona'] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];

/** An item's files: path inside the item (with `/`) → text. A one-file item has one entry, named after the file. */
export type ItemFiles = Record<string, string>;

/** One version of an item, as the sync location holds it (after decryption). */
export interface SyncItem {
  format: number;
  id: string;
  kind: SyncKind;
  /** Random per version: what the device map's base and history name. */
  version: string;
  /** When the change was made (ms), on the device that made it. Newest wins. */
  updatedAt: number;
  deviceId: string;
  /** A tombstone: the item was deleted on `deviceId` at `updatedAt`. */
  deleted: boolean;
  /** sha256 of the files (`contentHash`), null for a tombstone. */
  hash: string | null;
  files: ItemFiles | null;
  /** What to call it in lists ("skills/review", "settings.json"). */
  label: string;
  /**
   * The version this one was made from (the one it replaced in the sync), when known: the base of a three-way merge
   * when two devices changed a JSON settings file at once. Missing in records written before it was kept.
   */
  parent?: string;
}

/** The kind an id belongs to, from its first part; null for an id this build doesn't know. */
export function kindOf(id: string): SyncKind | null {
  const first = id.split('/')[0] ?? '';
  return (SYNC_KINDS as readonly string[]).includes(first) ? (first as SyncKind) : null;
}

/** The files in a fixed order, so the same files give the same hash on every device. */
export function contentHash(files: ItemFiles): string {
  const sorted = Object.keys(files)
    .sort()
    .map((path) => [path, files[path]]);
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

/** How many bytes an item's files hold (UTF-8). */
export const itemBytes = (files: ItemFiles | null) => (files ? Object.values(files).reduce((n, text) => n + Buffer.byteLength(text, 'utf8'), 0) : 0);

/** A new version of an item. */
export function newVersion(input: { id: string; files: ItemFiles | null; updatedAt: number; deviceId: string; label: string; parent?: string | null }): SyncItem {
  const kind = kindOf(input.id);
  if (!kind) throw new Error(`Unknown sync item: ${input.id}`);
  return {
    format: ITEM_FORMAT,
    id: input.id,
    kind,
    version: randomUUID(),
    updatedAt: Math.round(input.updatedAt),
    deviceId: input.deviceId,
    deleted: input.files === null,
    hash: input.files === null ? null : contentHash(input.files),
    files: input.files,
    label: input.label,
    ...(input.parent ? { parent: input.parent } : {}),
  };
}

/**
 * Whether `a` wins over `b`: the later change, then (the same millisecond on two devices) the larger device id, then
 * the larger version. Every device decides a clash the same way, without asking.
 */
export function isNewer(a: Pick<SyncItem, 'updatedAt' | 'deviceId' | 'version'>, b: Pick<SyncItem, 'updatedAt' | 'deviceId' | 'version'>): boolean {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
  if (a.deviceId !== b.deviceId) return a.deviceId > b.deviceId;
  return a.version > b.version;
}

/** Why a record can't be used: written by a newer Seshboard, or not a record at all. */
export type ParseProblem = 'newer' | 'damaged';

/** Reads an item record (decrypted JSON), checking every field; a newer format is reported, never guessed at. */
export function parseItem(raw: unknown): { item: SyncItem } | { problem: ParseProblem } {
  if (!raw || typeof raw !== 'object') return { problem: 'damaged' };
  const r = raw as Record<string, unknown>;
  if (typeof r.format !== 'number') return { problem: 'damaged' };
  if (r.format > ITEM_FORMAT) return { problem: 'newer' };
  const kind = typeof r.id === 'string' ? kindOf(r.id) : null;
  // A kind this build doesn't know is a newer Seshboard's: left as it is, never read as damaged.
  if (typeof r.id === 'string' && !kind && /^[a-z][a-z-]*\//.test(r.id)) return { problem: 'newer' };
  if (!kind || typeof r.version !== 'string' || typeof r.updatedAt !== 'number' || typeof r.deviceId !== 'string' || typeof r.deleted !== 'boolean') return { problem: 'damaged' };
  let files: ItemFiles | null = null;
  if (!r.deleted) {
    if (!r.files || typeof r.files !== 'object' || Array.isArray(r.files)) return { problem: 'damaged' };
    files = {};
    for (const [path, text] of Object.entries(r.files as Record<string, unknown>)) {
      if (typeof text !== 'string') return { problem: 'damaged' };
      files[path] = text;
    }
  }
  return {
    item: {
      format: r.format,
      id: r.id as string,
      kind,
      version: r.version,
      updatedAt: r.updatedAt,
      deviceId: r.deviceId,
      deleted: r.deleted,
      // The hash is worked out again rather than trusted: a hand-edited file still compares right.
      hash: files ? contentHash(files) : null,
      files,
      label: typeof r.label === 'string' ? r.label : (r.id as string),
      ...(typeof r.parent === 'string' ? { parent: r.parent } : {}),
    },
  };
}

/** The record as it is written (before encryption). */
export function serializeItem(item: SyncItem): string {
  const { hash: _hash, ...rest } = item;
  return `${JSON.stringify(rest, null, 1)}\n`;
}

/**
 * The readable file name of an item when the sync isn't encrypted: its id made safe for every file system (letters,
 * digits, `.`, `_`, `-`), shortened, with a hash of the exact id so two ids that differ only in case or in a
 * character that was replaced never share a file on a Mac or Windows disk.
 */
export function plainFileName(id: string): string {
  const slug = id
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80)
    .toLowerCase();
  const hash = createHash('sha256').update(id).digest('hex').slice(0, 10);
  return `${slug || 'item'}-${hash}`;
}
