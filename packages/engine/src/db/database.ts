import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CACHE_RESET_KEY, type CacheReset } from '@seshboard/protocol';
import { createAppStateStore } from './appState.ts';
import { migrations } from './migrations.ts';
import { checkChoices, copyChoices, failsForGood, isCorruptionError, openDamaged, RESCUED, turnOffAfterLoss, type Copied } from './rescue.ts';

export { isCorruptionError };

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
  /** The engine started on it: whatever was damaged is dealt with. */
  started(): void;
  /**
   * The engine couldn't start on it. Closes it; when the file turns out to be damaged in a place opening it doesn't look
   * at, the next open makes a new one. Once: if that one fails too, it stays.
   */
  startFailed(error: unknown): void;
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
 * closing (which writes the WAL into it). Null when it couldn't be moved.
 */
function setAside(path: string, db: DatabaseSync | null): string | null {
  const aside = `${path}.broken-${Date.now()}`;
  try {
    // Until the engine started on the new cache, a start that finds no cache goes on with the rescue from this one.
    writeFileSync(noteName(path), basename(aside));
    if (db && process.platform === 'win32') {
      for (const suffix of SIDE_FILES) if (existsSync(`${path}${suffix}`)) copyFileSync(`${path}${suffix}`, `${aside}${suffix}`);
      db.close();
    }
    renameSync(path, aside);
    moveSideFiles(path, aside);
  } catch {
    // Below: what counts is whether the file itself moved.
  }
  if (db?.isOpen) db.close();
  if (existsSync(aside)) return aside;
  remove(noteName(path), ...SIDE_FILES.map((suffix) => `${aside}${suffix}`));
  return null;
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
/** Where the new cache is made, before it takes the place of a damaged one. */
const replacementName = (path: string) => `${path}.new`;
/** What `readNote` reads. */
const noteName = (path: string) => `${path}.damaged`;

/** What an earlier start left to do: nothing (null), make a new cache because the engine couldn't start on this one (''), or finish the rescue from the file named. */
function readNote(path: string): string | null {
  try {
    return readFileSync(noteName(path), 'utf8');
  } catch {
    return null;
  }
}

/** Puts the new cache in its place. On Windows a virus scanner can have a new file open for a moment. */
function moveIntoPlace(made: string, path: string): void {
  for (let tries = 1; ; tries++) {
    try {
      return renameSync(made, path);
    } catch (error) {
      if (tries === 20) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

/**
 * Makes a new cache at `path` with what can be read of your choices in the `damaged` one, which is kept. It is made next
 * to it and moved into place when it is done, so going down on the way starts it again on the next launch. So does a
 * failure that may pass, such as a full disk: only what can't be read is given up.
 */
function rebuild(path: string, damaged: string): DatabaseSync {
  // Whatever went wrong before, never leave the old WAL here: SQLite would read it into the new cache.
  moveSideFiles(path, damaged);
  const made = replacementName(path);
  const make = (fill: (db: DatabaseSync) => Omit<CacheReset, 'file'>) => {
    // Emptied: SQLite then drops a WAL an earlier attempt left beside it.
    writeFileSync(made, '');
    openAndMigrate(made, (db) => {
      const reset: CacheReset = { file: damaged, ...fill(db) };
      createAppStateStore(db).set(CACHE_RESET_KEY, { ...reset });
    }).close();
  };
  try {
    make((db) => {
      const old = openDamaged(damaged);
      let copied: Copied;
      try {
        // Rows go into the schema they came from; the migrations after it then change them as they would have.
        const version = schemaVersion(old);
        migrate(db, version > 0 && version < migrations.length ? version : migrations.length);
        copied = copyChoices(old, db);
      } finally {
        old.close();
      }
      migrate(db);
      return { kept: copied.kept, lost: copied.lost, off: turnOffAfterLoss(db, copied) };
    });
  } catch (error) {
    if (!failsForGood(error)) throw error;
    // Nothing in it can be read (it is no database at all), or its rows don't survive the migrations.
    make((db) => (migrate(db), { kept: false, lost: Object.keys(RESCUED), off: [] }));
  }
  moveIntoPlace(made, path);
  return openAndMigrate(path);
}

/** Opens the cache at `path`, or a new one with your choices when it is corrupt. */
function openOrRebuild(path: string): { db: DatabaseSync; recovered: boolean } {
  const note = readNote(path);
  if (existsSync(path)) {
    // SQLite takes an empty file for a new database, but only one that was cut off is ever empty here.
    if (note === '' || statSync(path).size === 0) {
      const aside = setAside(path, null);
      if (!aside) throw new DamagedError(new Error('The cache is damaged and could not be moved aside'), null);
      return { db: rebuild(path, aside), recovered: true };
    }
  } else if (note && existsSync(join(dirname(path), note))) {
    return { db: rebuild(path, join(dirname(path), note)), recovered: true };
  }
  try {
    return { db: openAndMigrate(path), recovered: false };
  } catch (error) {
    if (!(error instanceof DamagedError) || !error.aside) throw error;
    return { db: rebuild(path, error.aside), recovered: true };
  }
}

/** Checks all of the file, which takes seconds for a big one. */
function isDamaged(db: DatabaseSync): boolean {
  try {
    return (db.prepare('PRAGMA quick_check(1)').get() as { quick_check: string }).quick_check !== 'ok';
  } catch (error) {
    return isCorruptionError(error);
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
    ({ db, recovered } = error instanceof DamagedError && !existsSync(usedPath) ? { db: rebuild(usedPath, error.aside ?? path), recovered: true } : openOrRebuild(usedPath));
    fallback = { reason: (error as Error).message, newerSchema: error instanceof NewerSchemaError ? error.version : null };
  }
  const { version } = db.prepare('SELECT sqlite_version() AS version').get() as { version: string };
  const startFailed = (error: unknown) => {
    const note = readNote(usedPath);
    const rebuilt = !!note && existsSync(join(dirname(usedPath), note));
    // An error like it can come from another program's database, so the whole file is checked first.
    if (isCorruptionError(error) && !rebuilt && isDamaged(db)) writeFileSync(noteName(usedPath), '');
    db.close();
  };
  return {
    db,
    path: usedPath,
    sqliteVersion: version,
    recovered,
    fallback,
    started: () => remove(noteName(usedPath)),
    startFailed,
    close: () => db.close(),
  };
}
