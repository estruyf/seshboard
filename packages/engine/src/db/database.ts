import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CACHE_RESET_KEY, type CacheReset } from '@seshboard/protocol';
import { createAppStateStore } from './appState.ts';
import { migrations } from './migrations.ts';
import { checkChoices, copyChoices, failsForGood, isCorruptionError, mayPass, openDamaged, RESCUED, turnOffAfterLoss, type Copied } from './rescue.ts';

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
   * build (`newerSchema` holds its version), opening or migrating it failed for another reason, or it is damaged and
   * your choices couldn't be copied now (`CacheReset.state` `temporary`: this file is not kept). This run
   * uses a side file instead, so the user's choices in the cache are still there for the next build that can open it.
   */
  readonly fallback: { reason: string; newerSchema: number | null } | null;
  /** The engine started on it: whatever was damaged before is dealt with. */
  started(): void;
  /**
   * Hears once when a query finds the file damaged in a place opening it doesn't look at. The next open then makes a new
   * one; when that one is damaged too before the engine started on it, it stays, so a start never goes round.
   */
  onDamaged(listener: () => void): void;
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

/** Damaged. `aside` is where it is now; null when it couldn't be moved (on Windows, another program has it open). */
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
  remove(...SIDE_FILES.map((suffix) => `${aside}${suffix}`));
  markDamaged(path);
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

/** What an earlier start left to do: make a new cache because this one is damaged (`aside` empty), or finish the rescue from that file, tried `tries` times (a line each). Null: nothing. */
function readNote(path: string): { aside: string; tries: number } | null {
  try {
    const [aside = '', ...tries] = readFileSync(noteName(path), 'utf8').split('\n');
    return { aside, tries: tries.length };
  } catch {
    return null;
  }
}

/** The damaged file an earlier start moved aside to make a new cache from; null when there is none. */
function pendingAside(path: string): string | null {
  const name = readNote(path)?.aside;
  const aside = name ? join(dirname(path), name) : null;
  return aside && existsSync(aside) ? aside : null;
}

/** The next open makes a new cache. */
function markDamaged(path: string): void {
  try {
    writeFileSync(noteName(path), '');
  } catch {
    // A full disk: the damage shows again on the next start.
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

/** How many starts try a rescue that fails for a reason nobody knows, before what can't be read then is given up. */
const RESCUE_TRIES = 3;

/**
 * Makes a new cache at `path` with what can be read of your choices in the `damaged` one, which is kept. It is made next
 * to it and moved into place when it is done, so going down on the way starts it again on the next launch. So does a
 * failure that passes, such as a full disk (`mayPass`), and any other one up to `RESCUE_TRIES` times.
 */
function rebuild(path: string, damaged: string): DatabaseSync {
  // Whatever went wrong before, never leave the old WAL here: SQLite would read it into the new cache.
  moveSideFiles(path, damaged);
  const tries = (readNote(path)?.tries ?? 0) + 1;
  // Added to it: writing it again on a full disk could leave it empty, and with it nothing that names the damaged file.
  appendFileSync(noteName(path), '\n');
  const lastTry = tries >= RESCUE_TRIES;
  const made = replacementName(path);
  const make = (fill: (db: DatabaseSync) => Copied) => {
    // Emptied: SQLite then drops a WAL an earlier attempt left beside it.
    writeFileSync(made, '');
    openAndMigrate(made, (db) => {
      const copied = fill(db);
      migrate(db);
      const appState = createAppStateStore(db);
      // A notice you haven't dismissed came over with the rest: what it named is still gone.
      const before = appState.get(CACHE_RESET_KEY) as unknown as CacheReset | null;
      const both = (key: 'lost' | 'off', now: string[]) => [...new Set([...(before?.[key] ?? []), ...now])];
      const off = turnOffAfterLoss(db, copied);
      appState.set(CACHE_RESET_KEY, { file: damaged, kept: copied.kept && before?.kept !== false, lost: both('lost', copied.lost), off: both('off', off) });
    }).close();
  };
  try {
    make((db) => {
      const old = openDamaged(damaged);
      try {
        // Rows go into the schema they came from; the migrations after it then change them as they would have.
        const version = schemaVersion(old);
        migrate(db, version > 0 && version < migrations.length ? version : migrations.length);
        return copyChoices(old, db, lastTry);
      } finally {
        old.close();
      }
    });
  } catch (error) {
    if (mayPass(error)) {
      // This try doesn't count, and what it wrote makes room for the temporary cache.
      truncateSync(noteName(path), basename(damaged).length);
      remove(made, ...SIDE_FILES.map((suffix) => `${made}${suffix}`));
      throw error;
    }
    if (!lastTry && !failsForGood(error)) throw error;
    // Nothing in it can be read (it is no database at all), or its rows don't survive the migrations.
    make(nothingKept);
  }
  moveIntoPlace(made, path);
  return openAndMigrate(path);
}

const nothingKept = (): Copied => ({ kept: false, lost: Object.keys(RESCUED), tables: [] });

/** Opens the cache at `path`, or a new one with your choices when it is corrupt. */
function openOrRebuild(path: string): { db: DatabaseSync; recovered: boolean } {
  const rescue = (aside: string | null) => {
    if (!aside) throw new RescueLater(new Error('it is damaged, and another program has it open'), path);
    try {
      return { db: rebuild(path, aside), recovered: true };
    } catch (error) {
      throw new RescueLater(error, aside);
    }
  };
  // SQLite takes an empty file for a new database, but only one that was cut off is ever empty here.
  if (existsSync(path)) {
    if (readNote(path)?.aside === '' || statSync(path).size === 0) return rescue(setAside(path, null));
  } else if (pendingAside(path)) return rescue(pendingAside(path));
  try {
    return { db: openAndMigrate(path), recovered: false };
  } catch (error) {
    if (!(error instanceof DamagedError)) throw error;
    return rescue(error.aside);
  }
}

/** Your choices couldn't be copied from the damaged `file` now; a later start tries again. */
class RescueLater extends Error {
  constructor(cause: unknown, readonly file: string) {
    super(`your choices could not be copied from the damaged one: ${(cause as Error).message}`, { cause });
  }
}

/**
 * An empty cache for this run only. Nothing of the damaged one goes in: a queued prompt would start now, and again once
 * it is rescued.
 */
function openTemporary(path: string, damaged: string): DatabaseSync {
  writeFileSync(path, '');
  return openAndMigrate(path, (db) => {
    migrate(db);
    turnOffAfterLoss(db, nothingKept());
    createAppStateStore(db).set(CACHE_RESET_KEY, { file: damaged, kept: false, lost: Object.keys(RESCUED), off: [], state: 'temporary' });
  });
}

/** Calls `damaged` when a query finds the file damaged, wherever in the engine it runs and whoever catches the error. */
function watchDamage(db: DatabaseSync, damaged: () => void): void {
  const watched = <A extends unknown[], T>(call: (...args: A) => T) => (...args: A): T => {
    try {
      return call(...args);
    } catch (error) {
      if (isCorruptionError(error)) damaged();
      throw error;
    }
  };
  const prepare = db.prepare.bind(db);
  db.exec = watched(db.exec.bind(db));
  db.prepare = watched((...args: Parameters<DatabaseSync['prepare']>) => {
    const statement = prepare(...args);
    statement.get = watched(statement.get.bind(statement)) as typeof statement.get;
    statement.all = watched(statement.all.bind(statement)) as typeof statement.all;
    statement.run = watched(statement.run.bind(statement)) as typeof statement.run;
    return statement;
  });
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
  let fallback: CacheDatabase['fallback'] = null;
  const temporary = `${path}.temporary`;
  const openOrTemporary = (file: string) => {
    try {
      const opened = { ...openOrRebuild(file), usedPath: file };
      remove(temporary, ...SIDE_FILES.map((suffix) => `${temporary}${suffix}`));
      return opened;
    } catch (error) {
      if (!(error instanceof RescueLater)) throw error;
      fallback = { reason: error.message, newerSchema: fallback?.newerSchema ?? null };
      return { db: openTemporary(temporary, error.file), recovered: false, usedPath: temporary };
    }
  };
  let opened: ReturnType<typeof openOrTemporary>;
  try {
    opened = openOrTemporary(path);
  } catch (error) {
    fallback = { reason: (error as Error).message, newerSchema: error instanceof NewerSchemaError ? error.version : null };
    // One side file per schema version, so going back to an older build keeps its own choices between launches.
    opened = openOrTemporary(`${path}.v${migrations.length}`);
  }
  const { db, recovered, usedPath } = opened;
  const { version } = db.prepare('SELECT sqlite_version() AS version').get() as { version: string };
  let running = false;
  let damaged = false;
  const listeners: Array<() => void> = [];
  watchDamage(db, () => {
    // One just made that is damaged already: another would be too, and the engine would start over and over.
    if (damaged || (!running && pendingAside(usedPath))) return;
    damaged = true;
    markDamaged(usedPath);
    listeners.splice(0).forEach((listener) => listener());
  });
  return {
    db,
    path: usedPath,
    sqliteVersion: version,
    recovered,
    fallback,
    started: () => {
      running = true;
      if (!damaged) remove(noteName(usedPath));
    },
    onDamaged: (listener) => void (damaged ? listener() : listeners.push(listener)),
    close: () => db.close(),
  };
}
