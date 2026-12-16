import { readdir, readFile, stat } from 'node:fs/promises';
import { existsSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import type { LogLevel } from '@seshboard/protocol';

// The Claude app (claude.ai's desktop app, Code tab) starts sessions from other sessions: a task it spawns, a side
// session, a fork. It nests them under their parent in its own list, but keeps that link only in its own files, one
// per session (`claude-code-sessions/<account>/<org>/local_<id>.json` in its data folder). Neither the transcript nor
// the Agent SDK has it. This module reads those files so the same sessions nest under their parent in Seshboard too.
// The format is the Claude app's own and may change: anything unexpected is skipped quietly.

/** The Claude app's data folders on this platform (the first that exists is read; all are tried). */
export function claudeAppDirs(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string[] {
  if (env.SESHBOARD_CLAUDE_APP_DIR) return [env.SESHBOARD_CLAUDE_APP_DIR];
  if (platform === 'darwin') return [join(home, 'Library', 'Application Support', 'Claude')];
  if (platform === 'win32') return [join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Claude')];
  return [join(env.XDG_CONFIG_HOME || join(home, '.config'), 'Claude')];
}

/** What one Claude app session file says about where the session comes from. */
export interface ClaudeAppLink {
  /** The Claude app's own id (`local_…`). */
  localId: string;
  /** The transcript's id: the session id Seshboard knows. */
  transcriptId: string;
  /** The parent's Claude app id, or null (none, or you detached it). */
  parentLocalId: string | null;
}

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length < 200;

/**
 * The link in one session file, or null when the file isn't one the Claude app wrote for a session with a transcript.
 * The parent is the session that spawned it (`spawnedFrom`), else the one it was forked from, as the Claude app
 * nests them, unless you detached it there (`lineageDetached`).
 */
export function linkOf(raw: unknown): ClaudeAppLink | null {
  if (!raw || typeof raw !== 'object') return null;
  const file = raw as Record<string, unknown>;
  if (!isId(file.sessionId) || !isId(file.cliSessionId)) return null;
  const spawned = file.spawnedFrom && typeof file.spawnedFrom === 'object' ? (file.spawnedFrom as Record<string, unknown>).sessionId : undefined;
  const parent = file.lineageDetached === true ? null : isId(spawned) ? spawned : isId(file.forkedFromSessionId) ? file.forkedFromSessionId : null;
  return { localId: file.sessionId, transcriptId: file.cliSessionId, parentLocalId: parent && parent !== file.sessionId ? parent : null };
}

/** Each transcript's parent transcript, from the links. A parent without a file (deleted there) is left out. */
export function parentsByTranscript(links: Iterable<ClaudeAppLink>): Map<string, string> {
  const all = [...links];
  const transcriptOf = new Map(all.map((link) => [link.localId, link.transcriptId]));
  const parents = new Map<string, string>();
  for (const link of all) {
    const parent = link.parentLocalId ? transcriptOf.get(link.parentLocalId) : undefined;
    if (parent && parent !== link.transcriptId) parents.set(link.transcriptId, parent);
  }
  return parents;
}

/** The transcripts whose parent differs between two maps. */
export function changedParents(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  const ids = new Set([...before.keys(), ...after.keys()]);
  return [...ids].filter((id) => before.get(id) !== after.get(id));
}

const SESSION_FILE = /^local_[\w-]+\.json$/;
/** Changes come in bursts (the Claude app writes a file several times a turn); one scan after they settle. */
const SETTLE_MS = 1_000;

export interface ClaudeAppLinksOptions {
  /** The Claude app's data folders (`claudeAppDirs`). */
  dirs: string[];
  log: (level: LogLevel, message: string) => void;
  /** Sessions whose parent changed (found, moved or gone), to publish again. */
  onChange: (transcriptIds: string[]) => void;
  /** Safety-net rescan, in case file events were missed. */
  rescanMs?: number;
}

/**
 * The Claude app's session links, kept up to date: a full read at start, then the files that changed (by time and
 * size) when the folder changes. Read only: Seshboard never writes there.
 */
export class ClaudeAppLinks {
  private readonly files = new Map<string, { mtimeMs: number; size: number; link: ClaudeAppLink | null }>();
  private parents = new Map<string, string>();
  private watchers: FSWatcher[] = [];
  private timer: NodeJS.Timeout | null = null;
  private interval: NodeJS.Timeout | null = null;
  private scanning: Promise<void> | null = null;
  private again = false;

  constructor(private readonly options: ClaudeAppLinksOptions) {}

  /** The parent transcript of a session the Claude app started from another, or null. */
  parentOf(transcriptId: string): string | null {
    return this.parents.get(transcriptId) ?? null;
  }

  start(): void {
    void this.scan();
    for (const dir of this.options.dirs) {
      const root = join(dir, 'claude-code-sessions');
      if (!existsSync(root)) continue;
      try {
        const watcher = watch(root, { recursive: true }, () => this.soon());
        watcher.on('error', () => watcher.close());
        this.watchers.push(watcher);
      } catch (error) {
        this.options.log('info', `Claude app sessions: cannot watch ${root}: ${(error as Error).message}`);
      }
    }
    this.interval = setInterval(() => void this.scan(), this.options.rescanMs ?? 120_000);
    this.interval.unref?.();
  }

  stop(): void {
    for (const watcher of this.watchers) watcher.close();
    this.watchers = [];
    if (this.timer) clearTimeout(this.timer);
    if (this.interval) clearInterval(this.interval);
    this.timer = this.interval = null;
  }

  private soon(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.scan();
    }, SETTLE_MS);
    this.timer.unref?.();
  }

  /** Reads the files that changed since the last scan and tells which sessions' parents moved. One at a time. */
  scan(): Promise<void> {
    if (this.scanning) {
      this.again = true;
      return this.scanning;
    }
    this.scanning = this.read()
      .catch((error: unknown) => this.options.log('warn', `Claude app sessions: ${(error as Error).message}`))
      .finally(() => {
        this.scanning = null;
        if (this.again) {
          this.again = false;
          void this.scan();
        }
      });
    return this.scanning;
  }

  private async read(): Promise<void> {
    const seen = new Set<string>();
    for (const dir of this.options.dirs) {
      const root = join(dir, 'claude-code-sessions');
      // <account>/<org>/local_<id>.json
      for (const account of await subfolders(root)) {
        for (const org of await subfolders(join(root, account))) {
          const folder = join(root, account, org);
          for (const name of await names(folder)) {
            if (!SESSION_FILE.test(name)) continue;
            const path = join(folder, name);
            seen.add(path);
            await this.readOne(path);
          }
        }
      }
    }
    for (const path of this.files.keys()) if (!seen.has(path)) this.files.delete(path);
    const next = parentsByTranscript([...this.files.values()].flatMap((f) => (f.link ? [f.link] : [])));
    const changed = changedParents(this.parents, next);
    this.parents = next;
    if (changed.length) this.options.onChange(changed);
  }

  private async readOne(path: string): Promise<void> {
    try {
      const info = await stat(path);
      const known = this.files.get(path);
      if (known && known.mtimeMs === info.mtimeMs && known.size === info.size) return;
      let link: ClaudeAppLink | null = null;
      try {
        link = linkOf(JSON.parse(await readFile(path, 'utf8')));
      } catch {
        // Half written, or not JSON: the next change reads it again.
      }
      this.files.set(path, { mtimeMs: info.mtimeMs, size: info.size, link });
    } catch {
      this.files.delete(path);
    }
  }
}

async function subfolders(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

async function names(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}
