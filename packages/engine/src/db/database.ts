import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CACHE_RESET_KEY, type CacheReset } from '@seshboard/protocol';
import { createAppStateStore } from './appState.ts';
import { migrations } from './migrations.ts';
import { checkChoices, copyChoices, openDamaged, pauseAfterLoss, RESCUED } from './rescue.ts';

export interface CacheDatabase {
  readonly db: DatabaseSync;
  /** The file in use: the cache itself, or the side file when the cache was left alone (see `fallback`). */
  readonly path: string;
  readonly sqliteVersion: string;
  /** True when a corrupt cache file was replaced on open, with your choices from it (`CACHE_RESET_KEY` in the app state says which). */
  readonly recovered: boolean;
  /**
   * Set when the cache file could be read but not used, and was left untouched: it was written by a newer
   * build (`newerSchema` holds its version), or opening or migrating it failed for another reason. This run
   * uses a side file instead, so the user's choices in the cache are still there for the next build that can open it.
   */
  readonly fallback: { reason: string; newerSchema: number | null } | null;
  close(): void;
}

export function schemaVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  return row?.user_version ?? 0;
}

/** The cache was written by a newer build. Not corruption: the file must be kept as it is. */
class NewerSchemaError extends Error {
  constructor(readonly version: number) {
    super(`Cache schema v${version} is newer than this build (v${migrations.length})`);
  }
}

/** SQLite says the file is damaged. `aside` is where it is now; null when it couldn't be moved (on Windows, another program has it open). */
class DamagedError extends Error {
  constructor(cause: unknown, readonly aside: string | null) {
    super((cause as Error).message, { cause });
  }
}

function migrate(db: DatabaseSync, to = migrations.length): void {
  const current = schemaVersion(db);
  if (current > migrations.length) throw new NewerSchemaError(current);
  for (let version = current; version < to; version++) {
    db.exec('BEGIN');
    try {
      db.exec(migrations[version]!);
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

function openAndMigrate(path: string, fill?: (db: DatabaseSync) => void): DatabaseSync {
  const db = new DatabaseSync(path);
  try {
    // First, so switching to WAL waits for another process instead of failing at once.
    db.exec('PRAGMA busy_timeout = 2000');
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA foreign_keys = ON');
    fill?.(db);
    migrate(db);
    checkChoices(db);
    return db;
  } catch (error) {
    if (!fill && isCorruptionError(error)) throw new DamagedError(error, setAside(path, db));
    db.close();
    throw error;
  }
}

/**
 * Moves a corrupt file aside while SQLite still has it open: closing the connection deletes its WAL. Windows can't
 * rename an open file, so there the WAL and shared memory are copied aside first, and the database is moved after
 * closing. Null when it couldn't be moved.
 */
function setAside(path: string, db: DatabaseSync): string | null {
  const aside = asideName(path);
  try {
    // From here until `rebuild` is done, a start that finds this file and no cache goes on with the rescue.
    writeFileSync(replacementName(path), '');
    if (process.platform === 'win32') {
      for (const suffix of SIDE_FILES) if (existsSync(`${path}${suffix}`)) copyFileSync(`${path}${suffix}`, `${aside}${suffix}`);
      db.close();
    }
    renameSync(path, aside);
    moveSideFiles(path, aside);
  } catch {
    // Below: what counts is whether the file itself moved.
  }
  if (db.isOpen) db.close();
  if (existsSync(aside)) return aside;
  remove(replacementName(path), ...SIDE_FILES.map((suffix) => `${aside}${suffix}`));
  return null;
}

/** SQLite's own verdict that the file is damaged or not a database (SQLITE_CORRUPT, SQLITE_NOTADB), as opposed to busy, read-only or a failed migration. */
export function isCorruptionError(error: unknown): boolean {
  const { errcode, message } = (error ?? {}) as { errcode?: unknown; message?: unknown };
  // Extended result codes keep the primary code in the low byte.
  if (typeof errcode === 'number' && ((errcode & 0xff) === 11 || (errcode & 0xff) === 26)) return true;
  return typeof message === 'string' && /file is not a database|database disk image is malformed/i.test(message);
}

/** The WAL and shared-memory files move along with the cache, so the copy keeps its last commits. */
function moveSideFiles(path: string, aside: string): void {
  for (const suffix of SIDE_FILES) {
    if (existsSync(`${path}${suffix}`)) renameSync(`${path}${suffix}`, `${aside}${suffix}`);
  }
}

/** Removes files Seshboard made itself. One that is in use stays, which does no harm. */
function remove(...paths: string[]): void {
  for (const path of paths) {
    try {
      rmSync(path, { force: true });
    } catch {
      // See above.
    }
  }
}

const SIDE_FILES = ['-wal', '-shm'];
const asideName = (path: string) => `${path}.broken-${Date.now()}`;
/** Where the new cache is made, before it takes the place of a damaged one. */
const replacementName = (path: string) => `${path}.new`;

/** The file moved aside last. */
function lastAside(path: string): string | null {
  const prefix = `${basename(path)}.broken-`;
  const times = readdirSync(dirname(path)).flatMap((name) => (name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)) ? [Number(name.slice(prefix.length))] : []));
  return times.length ? join(dirname(path), `${prefix}${Math.max(...times)}`) : null;
}

/**
 * Makes a new cache at `path` with what can be read of your choices in the `damaged` one, which stays as it is. It is
 * made next to it and moved into place when it is done, so going down on the way starts it again on the next launch.
 */
function rebuild(path: string, damaged: string): DatabaseSync {
  const made = replacementName(path);
  const make = (fill: (db: DatabaseSync) => { kept: boolean; lost: string[] }) => {
    remove(...SIDE_FILES.map((suffix) => `${made}${suffix}`));
    writeFileSync(made, '');
    openAndMigrate(made, (db) => {
      const { kept, lost } = fill(db);
      migrate(db);
      const reset: CacheReset = { file: damaged, kept, lost, paused: pauseAfterLoss(db, lost) };
      createAppStateStore(db).set(CACHE_RESET_KEY, { ...reset });
    }).close();
  };
  try {
    make((db) => {
      const old = openDamaged(damaged);
      try {
        // Rows go into the schema they came from; the migrations after it then change them as they would have.
        const version = schemaVersion(old);
        migrate(db, version > 0 && version < migrations.length ? version : migrations.length);
        return copyChoices(old, db);
      } finally {
        old.close();
      }
    });
  } catch {
    // Nothing in it can be read (it is no database at all), or its rows don't survive the migrations.
    make(() => ({ kept: false, lost: Object.keys(RESCUED) }));
  }
  try {
    renameSync(made, path);
  } catch {
    // Something (a virus scanner on Windows) has the new file open for a moment: a copy can still read it.
    copyFileSync(made, path);
    remove(made);
  }
  return openAndMigrate(path);
}

/** Opens the cache at `path`, or a new one with your choices when it is corrupt. */
function openOrRebuild(path: string): { db: DatabaseSync; recovered: boolean } {
  const interrupted = !existsSync(path) && existsSync(replacementName(path)) ? lastAside(path) : null;
  if (interrupted) {
    moveSideFiles(path, interrupted);
    return { db: rebuild(path, interrupted), recovered: true };
  }
  try {
    return { db: openAndMigrate(path), recovered: false };
  } catch (error) {
    if (!(error instanceof DamagedError) || !error.aside) throw error;
    return { db: rebuild(path, error.aside), recovered: true };
  }
}

/**
 * Opens (or creates) the cache database. Most of it can be rebuilt from ~/.claude, but some tables hold user
 * choices (pins, projects, actions, profiles), so a file is only replaced when SQLite says it is corrupt; it is
 * then moved aside, never deleted, and what can still be read of those tables is copied from it. A file this build
 * can't use for another reason (written by a newer build, a failed migration, a lock) stays as it is, and this run
 * works on a side file next to it instead of blocking startup. Opening a newer schema in place is not an option:
 * migrations rename and drop columns (v13), so an older build's queries could fail or write rows the newer build
 * misreads.
 */
export function openCacheDatabase(path: string): CacheDatabase {
  mkdirSync(dirname(path), { recursive: true });
  let db: DatabaseSync;
  let usedPath = path;
  let recovered: boolean;
  let fallback: CacheDatabase['fallback'] = null;
  try {
    ({ db, recovered } = openOrRebuild(path));
  } catch (error) {
    // One side file per schema version, so going back to an older build keeps its own choices between launches.
    usedPath = `${path}.v${migrations.length}`;
    // Corrupt, but in use by another program: a new side file starts with what can be read of it.
    ({ db, recovered } = error instanceof DamagedError && !existsSync(usedPath) ? { db: rebuild(usedPath, path), recovered: true } : openOrRebuild(usedPath));
    fallback = { reason: (error as Error).message, newerSchema: error instanceof NewerSchemaError ? error.version : null };
  }
  const { version } = db.prepare('SELECT sqlite_version() AS version').get() as { version: string };
  return {
    db,
    path: usedPath,
    sqliteVersion: version,
    recovered,
    fallback,
    close: () => db.close(),
  };
}
