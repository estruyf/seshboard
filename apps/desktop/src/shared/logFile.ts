import { appendFileSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { format } from 'node:util';

/** The folder in the app's data folder that holds `main.log` and `engine.log`. */
export const LOGS_FOLDER = 'logs';
/** Past this size a log moves to `<file>.1` and starts again. */
export const LOG_MAX_BYTES = 5 * 1024 * 1024;
/** Older files kept next to the current one (`.1` to `.3`), so one log never takes more than 20 MB. */
export const LOG_KEEP = 3;
/** A log file not written for this long goes, the current one too: an app that runs rarely keeps no old lines. */
export const LOG_MAX_AGE_DAYS = 14;

export interface LogFileOptions {
  maxBytes?: number;
  keep?: number;
  maxAgeDays?: number;
  now?: () => number;
}

/**
 * A log on disk that stays small: it rolls over to `<file>.1` … `<file>.<keep>` at `maxBytes`, and drops files that
 * were not written for `maxAgeDays`. One line per entry, `<ISO time> <message>`. It never throws, since a log that
 * can't be written mustn't take the app down. Main and the engine each keep one, so a hang or a crash leaves a trace
 * after a force quit (their console goes nowhere when the app is opened from the Dock).
 */
export class LogFile {
  private size: number | null = null;

  constructor(
    readonly file: string,
    private readonly options: LogFileOptions = {},
  ) {}

  write(message: string): void {
    const line = `${new Date(this.now()).toISOString()} ${message}\n`;
    try {
      if (this.size === null) {
        mkdirSync(dirname(this.file), { recursive: true });
        this.prune();
        this.size = fileSize(this.file);
      }
      const bytes = Buffer.byteLength(line);
      if (this.size > 0 && this.size + bytes > (this.options.maxBytes ?? LOG_MAX_BYTES)) {
        this.rotate();
        this.size = 0;
      }
      appendFileSync(this.file, line, { mode: 0o600 });
      this.size += bytes;
    } catch {
      // Measured again next time: the folder may have come back.
      this.size = null;
    }
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** `.2` becomes `.3`, `.1` becomes `.2`, the current file `.1`; what was the oldest goes. */
  private rotate(): void {
    const keep = this.options.keep ?? LOG_KEEP;
    rmSync(`${this.file}.${keep}`, { force: true });
    for (let i = keep - 1; i >= 1; i--) moveIfThere(`${this.file}.${i}`, `${this.file}.${i + 1}`);
    if (keep > 0) renameSync(this.file, `${this.file}.1`);
    else rmSync(this.file, { force: true });
  }

  /** Removes this log's files that are too old, and numbered ones past `keep` (left by a larger `keep` before). */
  private prune(): void {
    const keep = this.options.keep ?? LOG_KEEP;
    const oldest = this.now() - (this.options.maxAgeDays ?? LOG_MAX_AGE_DAYS) * 24 * 60 * 60 * 1000;
    const name = basename(this.file);
    for (const entry of readdirSync(dirname(this.file))) {
      if (entry !== name && !entry.startsWith(`${name}.`)) continue;
      const suffix = entry.slice(name.length + 1);
      if (entry !== name && !/^\d+$/.test(suffix)) continue;
      const path = join(dirname(this.file), entry);
      try {
        if (Number(suffix) > keep || statSync(path).mtimeMs < oldest) rmSync(path, { force: true });
      } catch {
        // Gone already, or not ours to remove: the next start tries again.
      }
    }
  }
}

const LEVELS = { log: 'info', info: 'info', debug: 'info', warn: 'warn', error: 'error' } as const;

/**
 * Copies everything the process writes with `console.*` into `log`, as `<level> <message>`, and still writes it to the
 * console as before. Returns a function that puts the console back.
 */
export function teeConsole(log: LogFile, target: Pick<Console, keyof typeof LEVELS> = console): () => void {
  const originals = new Map<keyof typeof LEVELS, (...args: unknown[]) => void>();
  for (const method of Object.keys(LEVELS) as (keyof typeof LEVELS)[]) {
    const original = target[method];
    originals.set(method, original);
    target[method] = (...args: unknown[]) => {
      original.apply(target, args);
      log.write(`${LEVELS[method]} ${format(...args)}`);
    };
  }
  return () => {
    for (const [method, original] of originals) target[method] = original;
  };
}

function moveIfThere(from: string, to: string): void {
  try {
    renameSync(from, to);
  } catch {
    // Not there: fewer files than `keep` so far.
  }
}

function fileSize(file: string): number {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}
