import { createHash } from 'node:crypto';
import { createReadStream, existsSync, realpathSync } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream';
import { createZstdDecompress } from 'node:zlib';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { longPromptOver, type SessionProvider } from '@seshboard/protocol';
import { ANTIGRAVITY_USAGE_MARKERS, antigravityUsage, CODEX_USAGE_MARKERS, codexUsage, COPILOT_USAGE_MARKERS, copilotUsage } from './providerUsage.ts';
import { hourOf, parsePromptLine, parseUsageLine, PROMPT_MARKER, PROMPT_NOT, USAGE_MARKER, type PromptLine, type UsageLine } from './transcriptUsage.ts';

/** A config folder to read: its `projects/` transcripts count for `scope`, or another provider's session files in its folder. */
export interface ScanTarget {
  scope: string;
  configDir: string;
  /** Whose folder it is (Claude Code's when left out). */
  provider?: SessionProvider;
}

/** Where each provider keeps its session files in its folder, and which of the files under them to read. */
const LAYOUT: Record<SessionProvider, { dirs: string[]; file: (name: string) => boolean }> = {
  claude: { dirs: ['projects'], file: (name) => name.endsWith('.jsonl') },
  copilot: { dirs: ['session-state'], file: (name) => name === 'events.jsonl' },
  // Codex compresses old rollouts to `.jsonl.zst`; one is read whole, as every rollout is. A thread that is archived moves to `archived_sessions/`: its responses are already counted, by their ids.
  codex: { dirs: ['sessions', 'archived_sessions'], file: (name) => name.startsWith('rollout-') && (name.endsWith('.jsonl') || name.endsWith('.jsonl.zst')) },
  // Each conversation's step log; the reader takes only the one in `.system_generated/logs/`, not a file the agent wrote.
  antigravity: { dirs: [join('antigravity-cli', 'brain')], file: (name) => name === 'transcript.jsonl' },
  // Vibe's journal files are its own format and are never parsed: nothing of its usage is read from them.
  vibe: { dirs: [join('logs', 'session', 'unified')], file: () => false },
};

/**
 * Another provider's reader: the lines with one of `markers`, of a whole file, as usage. Read whole because a line's
 * meaning depends on earlier ones; responses already counted stay counted once.
 */
const READERS: Partial<Record<SessionProvider, { markers: Buffer[]; read: (lines: string[], path: string) => UsageLine[] }>> = {
  copilot: { markers: COPILOT_USAGE_MARKERS.map((m) => Buffer.from(m)), read: (lines, path) => copilotUsage(lines, basename(dirname(path))) },
  codex: { markers: CODEX_USAGE_MARKERS.map((m) => Buffer.from(m)), read: (lines) => codexUsage(lines) },
  antigravity: { markers: ANTIGRAVITY_USAGE_MARKERS.map((m) => Buffer.from(m)), read: (lines, path) => antigravityUsage(lines, path) },
};

/** The scope a config folder counts under: its real path, so two profiles on one folder (or a link to it) count once. */
export function scopeOf(configDir: string): string {
  try {
    return realpathSync(configDir);
  } catch {
    return resolve(configDir);
  }
}

const CHUNK = 1 << 20;
/** How many bytes before the read offset are hashed to notice a rewritten file: lines end alike (`"speed":"standard"}}}`), so enough to span a few. */
const TAIL = 1024;
const MARKER = Buffer.from(USAGE_MARKER);
const USER_MARKER = Buffer.from(PROMPT_MARKER);
const NOT_USER_MARKER = Buffer.from(PROMPT_NOT);

/** Whether a response's prompt was over its model's long-prompt size, where all of its tokens cost more (`costEstimate.ts`). */
// A line whose cost the provider gave needs no price, and its totals may stand for several requests.
const isLong = (line: UsageLine) => line.usd == null && line.input + line.cacheRead + line.cacheWrite > (longPromptOver(line.model) ?? Infinity);

const hashOf = (bytes: Buffer) => createHash('sha1').update(bytes).digest('hex');

/** Every session file under a folder: for Claude Code, session transcripts and subagent transcripts in `<session>/subagents/`. */
async function transcripts(dir: string, file: (name: string) => boolean, depth = 0): Promise<string[]> {
  if (depth > 4) return [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await transcripts(path, file, depth + 1)));
    else if (entry.isFile() && file(entry.name)) found.push(path);
  }
  return found;
}

export interface ScanProgress {
  done: number;
  total: number;
}

/**
 * Reads token usage from Claude Code's transcripts (and other providers' session files, `READERS`) into `session_usage`. Transcripts are append-only, so each file is
 * read from where the last scan stopped (its last complete line); a file that shrank or whose bytes before that point
 * changed is read again from the start. Every response is counted once (`usage_messages`), however many lines and
 * files repeat it. Reading yields between files, so the engine keeps answering during a long first scan.
 */
export class UsageScanner {
  private readonly statements: Record<'file' | 'saveFile' | 'seen' | 'add' | 'split' | 'addHour' | 'long' | 'addLong' | 'cwd' | 'prompt', StatementSync>;
  private running: Promise<boolean> | null = null;
  /** Scopes read completely at least once. */
  private readonly scanned = new Set<string>();

  constructor(private readonly db: DatabaseSync) {
    this.statements = {
      file: db.prepare('SELECT size, mtime, offset, tail_hash FROM usage_files WHERE path = ?'),
      saveFile: db.prepare(
        'INSERT INTO usage_files (path, scope, size, mtime, offset, tail_hash) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (path) DO UPDATE SET scope = excluded.scope, size = excluded.size, mtime = excluded.mtime, offset = excluded.offset, tail_hash = excluded.tail_hash',
      ),
      seen: db.prepare('INSERT OR IGNORE INTO usage_messages (key, scope, session_id, at, split, long) VALUES (?, ?, ?, ?, 1, 1)'),
      add: db.prepare(
        `INSERT INTO session_usage (scope, session_id, hour, model, input, output, cache_read, cache_write, cache_write_1h, turns, fast_turns, max_context,
           long_input, long_output, long_cache_read, long_cache_write, long_cache_write_1h, usd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (scope, session_id, hour, model) DO UPDATE SET
           input = input + excluded.input, output = output + excluded.output, cache_read = cache_read + excluded.cache_read,
           cache_write = cache_write + excluded.cache_write, cache_write_1h = cache_write_1h + excluded.cache_write_1h,
           turns = turns + excluded.turns, fast_turns = fast_turns + excluded.fast_turns, max_context = MAX(max_context, excluded.max_context),
           long_input = long_input + excluded.long_input, long_output = long_output + excluded.long_output,
           long_cache_read = long_cache_read + excluded.long_cache_read, long_cache_write = long_cache_write + excluded.long_cache_write,
           long_cache_write_1h = long_cache_write_1h + excluded.long_cache_write_1h,
           usd = CASE WHEN excluded.usd IS NULL THEN usd ELSE COALESCE(usd, 0) + excluded.usd END`,
      ),
      // A response counted before the cache writes were split (schema v30): its hour-long part is added once.
      split: db.prepare('UPDATE usage_messages SET split = 1 WHERE key = ? AND split = 0'),
      addHour: db.prepare(
        'UPDATE session_usage SET cache_write_1h = MIN(cache_write, cache_write_1h + ?) WHERE scope = ? AND session_id = ? AND hour = ? AND model = ?',
      ),
      // A response over its model's long-prompt size counted before those were kept apart (schema v64): added once.
      long: db.prepare('UPDATE usage_messages SET long = 1 WHERE key = ? AND long = 0'),
      addLong: db.prepare(
        `UPDATE session_usage SET long_input = MIN(input, long_input + ?), long_output = MIN(output, long_output + ?), long_cache_read = MIN(cache_read, long_cache_read + ?),
           long_cache_write = MIN(cache_write, long_cache_write + ?), long_cache_write_1h = MIN(cache_write, long_cache_write_1h + ?)
         WHERE scope = ? AND session_id = ? AND hour = ? AND model = ?`,
      ),
      prompt: db.prepare('INSERT OR IGNORE INTO usage_prompts (key, scope, session_id, at, text) VALUES (?, ?, ?, ?, ?)'),
      cwd: db.prepare('INSERT INTO usage_sessions (scope, session_id, cwd) VALUES (?, ?, ?) ON CONFLICT (scope, session_id) DO UPDATE SET cwd = COALESCE(cwd, excluded.cwd)'),
    };
  }

  /** Whether a scope has been read completely at least once since the engine started. */
  hasScanned(scope: string): boolean {
    return this.scanned.has(scope);
  }

  /**
   * Reads what is new in every target's transcripts (one at a time; a call during a scan waits for it and starts
   * another). `onProgress` follows the files; `onFile` is told after a file added tokens. Resolves to whether
   * anything was added.
   */
  scan(targets: readonly ScanTarget[], hooks: { onProgress?: (scope: string, progress: ScanProgress) => void; onFile?: (scope: string) => void } = {}): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      // Profiles on the same folder are read once.
      const unique = [...new Map(targets.map((t) => [t.scope, t])).values()];
      let added = false;
      for (const target of unique) {
        const layout = LAYOUT[target.provider ?? 'claude'];
        const files = (await Promise.all(layout.dirs.map((dir) => transcripts(join(target.configDir, dir), layout.file)))).flat();
        let done = 0;
        hooks.onProgress?.(target.scope, { done, total: files.length });
        for (const path of files) {
          if (await this.readFile(target.scope, path, target.provider ?? 'claude')) {
            added = true;
            hooks.onFile?.(target.scope);
          }
          done++;
          hooks.onProgress?.(target.scope, { done, total: files.length });
          await new Promise((r) => setImmediate(r));
        }
        if (existsSync(target.configDir)) this.scanned.add(target.scope);
      }
      return added;
    };
    const previous = this.running ?? Promise.resolve(false);
    const next = previous.catch(() => false).then(run);
    // The caller hears of a failure through `next`; the chain kept for the next scan must not reject unheard (a scan
    // the engine's close cut short would otherwise end as an unhandled rejection).
    const kept: Promise<boolean> = next
      .catch(() => false)
      .finally(() => {
        if (this.running === kept) this.running = null;
      });
    this.running = kept;
    return next;
  }

  /** Reads one file's new lines (another provider's: all of them). True when it added tokens. */
  private async readFile(scope: string, path: string, provider: SessionProvider): Promise<boolean> {
    const reader = READERS[provider];
    let info;
    try {
      info = await stat(path);
    } catch {
      return false;
    }
    const size = info.size;
    const mtime = Math.floor(info.mtimeMs);
    const known = this.statements.file.get(path) as { size: number; mtime: number; offset: number; tail_hash: string | null } | undefined;
    if (known && known.size === size && known.mtime === mtime) return false;

    if (reader && path.endsWith('.zst')) {
      // Compressed whole by Codex and never appended to: streamed through the decompressor, and only the marked lines are decoded, as for a plain rollout.
      const raw: string[] = [];
      let pending: Buffer[] = [];
      const take = (line: Buffer) => {
        if (reader.markers.some((marker) => line.indexOf(marker) !== -1)) raw.push(line.toString('utf8'));
      };
      try {
        for await (const chunk of pipeline(createReadStream(path), createZstdDecompress(), () => {}) as AsyncIterable<Buffer>) {
          let from = 0;
          for (let newline = chunk.indexOf(10); newline !== -1; newline = chunk.indexOf(10, from)) {
            const piece = chunk.subarray(from, newline);
            take(pending.length ? Buffer.concat([...pending, piece]) : piece);
            pending = [];
            from = newline + 1;
          }
          if (from < chunk.length) pending.push(Buffer.from(chunk.subarray(from)));
        }
      } catch {
        return false;
      }
      if (pending.length) take(Buffer.concat(pending));
      return this.store(scope, path, { size, mtime, offset: 0, tailHash: null }, reader.read(raw, path), []);
    }

    let handle;
    try {
      handle = await open(path, 'r');
    } catch {
      return false;
    }
    try {
      let start = reader ? 0 : (known?.offset ?? 0);
      if (known && start > 0) {
        // Rewritten or replaced rather than appended to: read it all again (counted responses stay counted once).
        const tail = Buffer.alloc(Math.min(TAIL, start));
        const { bytesRead } = await handle.read(tail, 0, tail.length, start - tail.length);
        if (size < start || bytesRead !== tail.length || hashOf(tail) !== known.tail_hash) start = 0;
      }
      const lines: UsageLine[] = [];
      const prompts: PromptLine[] = [];
      const raw: string[] = [];
      let offset = start;
      let pending: Buffer[] = [];
      let position = start;
      const buffer = Buffer.alloc(CHUNK);
      while (position < size) {
        const { bytesRead } = await handle.read(buffer, 0, Math.min(CHUNK, size - position), position);
        if (bytesRead === 0) break;
        const chunk = buffer.subarray(0, bytesRead);
        let from = 0;
        let newline = chunk.indexOf(10, from);
        while (newline !== -1) {
          const piece = chunk.subarray(from, newline);
          const line = pending.length ? Buffer.concat([...pending, piece]) : piece;
          pending = [];
          // Lines without the marker (tool results can be megabytes) are never decoded.
          if (reader) {
            if (reader.markers.some((marker) => line.indexOf(marker) !== -1)) raw.push(line.toString('utf8'));
          } else if (line.indexOf(MARKER) !== -1) {
            const parsed = parseUsageLine(line.toString('utf8'));
            if (parsed) lines.push(parsed);
          } else if (line.indexOf(USER_MARKER) !== -1 && line.indexOf(NOT_USER_MARKER) === -1) {
            const parsed = parsePromptLine(line.toString('utf8'));
            if (parsed) prompts.push(parsed);
          }
          offset = position + newline + 1;
          from = newline + 1;
          newline = chunk.indexOf(10, from);
        }
        // A line that runs on into the next chunk. A last line without its newline yet is left for the next scan.
        if (from < bytesRead) pending.push(Buffer.from(chunk.subarray(from)));
        position += bytesRead;
      }
      let tailHash: string | null = null;
      if (offset > 0) {
        const tail = Buffer.alloc(Math.min(TAIL, offset));
        await handle.read(tail, 0, tail.length, offset - tail.length);
        tailHash = hashOf(tail);
      }
      if (reader) lines.push(...reader.read(raw, path));
      return this.store(scope, path, { size, mtime, offset, tailHash }, lines, prompts);
    } finally {
      await handle.close();
    }
  }

  /** Counts a file's new responses and saves how far it was read, in one transaction. */
  private store(scope: string, path: string, file: { size: number; mtime: number; offset: number; tailHash: string | null }, lines: UsageLine[], prompts: PromptLine[]): boolean {
    let added = false;
    this.db.exec('BEGIN');
    try {
      for (const line of lines) {
        const long = isLong(line);
        if (this.statements.seen.run(line.key, scope, line.sessionId, line.at).changes === 0) {
          if (line.cacheWrite1h > 0 && this.statements.split.run(line.key).changes > 0) {
            this.statements.addHour.run(line.cacheWrite1h, scope, line.sessionId, hourOf(line.at), line.model);
            added = true;
          }
          if (long && this.statements.long.run(line.key).changes > 0) {
            this.statements.addLong.run(line.input, line.output, line.cacheRead, line.cacheWrite, line.cacheWrite1h, scope, line.sessionId, hourOf(line.at), line.model);
            added = true;
          }
          continue;
        }
        added = true;
        this.statements.add.run(
          scope,
          line.sessionId,
          hourOf(line.at),
          line.model,
          line.input,
          line.output,
          line.cacheRead,
          line.cacheWrite,
          line.cacheWrite1h,
          line.turns ?? 1,
          line.fast ? 1 : 0,
          line.input + line.cacheRead + line.cacheWrite,
          ...(long ? [line.input, line.output, line.cacheRead, line.cacheWrite, line.cacheWrite1h] : [0, 0, 0, 0, 0]),
          line.usd ?? null,
        );
        if (line.cwd) this.statements.cwd.run(scope, line.sessionId, line.cwd);
      }
      for (const prompt of prompts) {
        if (this.statements.prompt.run(prompt.key, scope, prompt.sessionId, prompt.at, prompt.text).changes > 0) added = true;
        if (prompt.cwd) this.statements.cwd.run(scope, prompt.sessionId, prompt.cwd);
      }
      this.statements.saveFile.run(path, scope, file.size, file.mtime, file.offset, file.tailHash);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return added;
  }
}
