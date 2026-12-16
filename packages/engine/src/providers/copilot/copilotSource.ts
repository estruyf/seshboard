import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SessionOrigin } from '@seshboard/protocol';
import type { RawSessionInfo, SessionSource } from '../../claude/sessionSource.ts';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import { CopilotEventLog } from './copilotEventLog.ts';
import { ACTIVITY_EVENTS, copilotMessages, parseEvents, userText, type CopilotEvent } from './copilotEvents.ts';
import { parseWorkspaceYaml } from './workspaceYaml.ts';

/** Copilot CLI's data folder: `$COPILOT_HOME`, else `~/.copilot`. */
export function copilotHome(env: NodeJS.ProcessEnv, home: string): string {
  return env.COPILOT_HOME || join(home, '.copilot');
}

/** Where Copilot CLI keeps its sessions, one folder each. */
export const copilotSessionsDir = (copilotHomeDir: string) => join(copilotHomeDir, 'session-state');

/** A session's events, the file the index watches and reads. */
export const EVENTS_FILE = 'events.jsonl';

export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How much of the start of `events.jsonl` is read for the folder and the first prompt (a long system prompt comes first). */
const HEAD_BYTES = 256 * 1024;
/** How much of the end is read for the last activity. */
const TAIL_BYTES = 64 * 1024;

/** Copilot's `client_name` → where the session was started. */
function originOf(client: string | undefined): SessionOrigin {
  if (client === 'github/cli') return 'cli';
  if (client === 'vscode') return 'ide';
  // Started from Seshboard (`SESHBOARD_CLIENT` in copilotDriver.ts).
  if (client === 'seshboard') return 'app';
  return 'unknown';
}

function readRange(path: string, start: number, length: number): string {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const read = readSync(fd, buffer, 0, length, start);
    return buffer.subarray(0, read).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/** The whole lines in a slice of the file (the first and last may be cut). */
function eventsIn(text: string, cutStart: boolean): CopilotEvent[] {
  const lines = text.split('\n');
  if (cutStart) lines.shift();
  return parseEvents(lines.join('\n'));
}

const time = (value: string | undefined | null): number | undefined => {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
};

/**
 * The prompts you wrote, in order: not a subagent's, and not autopilot's nudges to carry on (their `content` is empty;
 * the nudge is only in `transformedContent`).
 */
function promptsIn(events: CopilotEvent[]): string[] {
  const prompts: string[] = [];
  for (const event of events) {
    if (event.type !== 'user.message' || event.data?.parentToolCallId) continue;
    const text = typeof event.data?.content === 'string' ? userText(event.data.content) : '';
    if (text) prompts.push(text);
  }
  return prompts;
}

/**
 * The folder a hook ran in (`hook.start`'s `input.cwd`). A session whose file has no `session.start` and no
 * `workspace.yaml` (some the Copilot app wrote) still names its folder there; without it the session has no project.
 */
function hookCwd(events: CopilotEvent[]): string | undefined {
  for (const event of events) {
    const cwd = (event.data?.input as { cwd?: unknown } | undefined)?.cwd;
    if (event.type === 'hook.start' && typeof cwd === 'string' && cwd) return cwd;
  }
  return undefined;
}

export interface CopilotSourceOptions {
  /**
   * Reads a session's events through Copilot's own API (`sessions.readPersistedEvents`), which doesn't resume it. Null
   * when it can't right now (its runtime isn't running). The transcript reads the file first (`transcriptEvents`).
   */
  readEvents?(sessionId: string): Promise<CopilotEvent[] | null>;
}

/**
 * Reads GitHub Copilot CLI's sessions, read-only, from `<COPILOT_HOME>/session-state/<id>/`: `workspace.yaml` for the
 * title, folder and branch, `events.jsonl` for the conversation. The conversation is read from the file, only the
 * events it is made of and only what was appended since the last read (`CopilotEventLog`): Copilot's own API
 * (`readEvents`) returns every event whole, in pages of 1 MiB, which took seconds for a long session. The API is
 * still used when there is no file, and for a fork's boundary (`events`). Both files are undocumented: a field that's missing or
 * changed leaves the session with less, never an error. Only sessions with an `events.jsonl` and a prompt are listed
 * (the Copilot desktop app keeps others there too).
 */
export function copilotSessionSource(sessionsDir: string, options: CopilotSourceOptions = {}): SessionSource & { eventsPath(sessionId: string): string; events(sessionId: string): Promise<CopilotEvent[]>; transcriptEvents(sessionId: string): Promise<CopilotEvent[]> } {
  // Reading heads and tails is the cost of a scan: kept per session until its events change.
  const cache = new Map<string, { mtime: number; size: number; yamlMtime: number; info: RawSessionInfo }>();
  const eventsPath = (id: string) => join(sessionsDir, id, EVENTS_FILE);
  const log = new CopilotEventLog();

  const info = async (sessionId: string): Promise<RawSessionInfo | undefined> => {
    if (!SESSION_ID.test(sessionId)) return undefined;
    const path = eventsPath(sessionId);
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat?.isFile()) {
      cache.delete(sessionId);
      return undefined;
    }
    const yamlPath = join(sessionsDir, sessionId, 'workspace.yaml');
    const yamlMtime = statSync(yamlPath, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    const cached = cache.get(sessionId);
    if (cached && cached.mtime === stat.mtimeMs && cached.size === stat.size && cached.yamlMtime === yamlMtime) return cached.info;

    let yaml: Record<string, string> = {};
    try {
      yaml = parseWorkspaceYaml(readFileSync(yamlPath, 'utf8'));
    } catch {
      // Older sessions have no workspace.yaml: the events have the folder and the first prompt.
    }
    const head = eventsIn(readRange(path, 0, Math.min(stat.size, HEAD_BYTES)), false);
    const start = head.find((e) => e.type === 'session.start')?.data ?? {};
    const context = (start.context ?? {}) as Record<string, unknown>;
    const firstPrompt = promptsIn(head)[0];
    const tail = stat.size > TAIL_BYTES ? eventsIn(readRange(path, stat.size - TAIL_BYTES, TAIL_BYTES), true) : head;
    const lastActive = [...tail].reverse().find((e) => ACTIVITY_EVENTS.has(e.type) && time(e.timestamp) !== undefined);

    const name = yaml.name?.trim();
    const summary = yaml.summary?.trim();
    // A file that starts mid-conversation (no session.start, its head only autopilot's empty nudges) still has your
    // prompts further on: the last one in the tail names it, so it is listed and can be pinned, archived or renamed.
    const laterPrompt = firstPrompt ? undefined : promptsIn(tail).at(-1);
    // Nothing asked yet (a session just started, or one Copilot opened for itself): it shows up with its first prompt.
    if (!name && !summary && !firstPrompt && !laterPrompt) {
      cache.delete(sessionId);
      return undefined;
    }
    const result: RawSessionInfo = {
      sessionId,
      summary: name || summary || firstPrompt || laterPrompt || '',
      ...(name && yaml.user_named === 'true' ? { customTitle: name } : {}),
      ...(firstPrompt ? { firstPrompt } : {}),
      lastModified: time(lastActive?.timestamp) ?? time(yaml.updated_at) ?? Math.round(stat.mtimeMs),
      fileSize: stat.size,
      cwd: yaml.cwd || (typeof context.cwd === 'string' ? context.cwd : undefined) || hookCwd(head),
      gitBranch: yaml.branch || (typeof context.branch === 'string' ? context.branch : undefined),
      createdAt: time(yaml.created_at) ?? time(typeof start.startTime === 'string' ? start.startTime : undefined),
      provider: 'copilot',
      origin: originOf(yaml.client_name),
    };
    for (const key of Object.keys(result) as Array<keyof RawSessionInfo>) if (result[key] === undefined) delete result[key];
    cache.set(sessionId, { mtime: stat.mtimeMs, size: stat.size, yamlMtime, info: result });
    return result;
  };

  /** A session's events: through Copilot when it can, else from the file. */
  const events = async (sessionId: string): Promise<CopilotEvent[]> => {
    if (!SESSION_ID.test(sessionId)) return [];
    const read = await options.readEvents?.(sessionId).catch(() => null);
    if (read) return read;
    let text: string;
    try {
      text = await readFile(eventsPath(sessionId), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    return parseEvents(text);
  };

  /** The events a transcript is made of: from the file, else through Copilot. */
  const transcriptEvents = async (sessionId: string): Promise<CopilotEvent[]> => {
    if (!SESSION_ID.test(sessionId)) return [];
    try {
      return await log.read(eventsPath(sessionId));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      log.forget(eventsPath(sessionId));
      return (await options.readEvents?.(sessionId).catch(() => null)) ?? [];
    }
  };

  return {
    eventsPath,
    events,
    transcriptEvents,
    async list() {
      let names: string[];
      try {
        names = readdirSync(sessionsDir);
      } catch {
        return [];
      }
      const known = new Set(names);
      for (const id of cache.keys()) if (!known.has(id)) cache.delete(id);
      const infos = await Promise.all(names.filter((n) => SESSION_ID.test(n)).map((id) => info(id).catch(() => undefined)));
      return infos.filter((i): i is RawSessionInfo => !!i);
    },
    info,
    async messages(sessionId: string): Promise<RawSessionMessage[]> {
      return copilotMessages(await transcriptEvents(sessionId));
    },
  };
}
