import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ProviderFiles } from '../provider.ts';

/** Where Vibe keeps its sessions, one folder per session: `$VIBE_HOME/logs/session/unified/<session id>/`. */
export const vibeSessionsDir = (vibeHomeDir: string) => join(vibeHomeDir, 'logs', 'session', 'unified');

/**
 * What Delete moves to the Trash for a session: its folder under `logs/session/unified/`, journal and all. Only a real
 * folder by a session id's name; never a link or anything else, and never Vibe's own `session/delete`, which deletes
 * for good.
 */
export function vibeTrashPaths(vibeHomeDir: string, sessionId: string): string[] {
  if (!SESSION_DIR.test(sessionId)) return [];
  const path = join(vibeSessionsDir(vibeHomeDir), sessionId);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  return stat && !stat.isSymbolicLink() && stat.isDirectory() ? [path] : [];
}

/**
 * Whether a session is a subagent's. A subagent and a fork both have a parent, so `parentSessionId` can't tell them
 * apart; Vibe's `listing-summary.json` beside the session's journal (the app-server's own file, written for each
 * session, a subagent's too, which has no `meta.json`) does: `entry.metadata.subagent_spawn_key` is set on a subagent
 * only (checked live, Vibe 3.2.3). A file that is missing or unreadable says nothing: the session stays listed and is
 * read again next time. A subagent is kept per session (it never stops being one); a session that is not one is read
 * again each time, as Vibe may write its summary after the first list (only sessions with a parent are asked).
 */
export function vibeSubagentCheck(sessionsDir: string): (sessionId: string) => boolean {
  const known = new Map<string, boolean>();
  return (sessionId) => {
    const cached = known.get(sessionId);
    if (cached !== undefined) return cached;
    if (!SESSION_DIR.test(sessionId)) return false;
    try {
      const summary: unknown = JSON.parse(readFileSync(join(sessionsDir, sessionId, 'listing-summary.json'), 'utf8'));
      const metadata = ((summary as { entry?: { metadata?: unknown } } | null)?.entry?.metadata ?? null) as Record<string, unknown> | null;
      // No `metadata` is a file of a shape not known: unknown, not "not a subagent".
      if (!metadata || typeof metadata !== 'object') return false;
      const key = metadata.subagent_spawn_key;
      const subagent = key !== null && key !== undefined && key !== '';
      if (subagent) known.set(sessionId, true);
      return subagent;
    } catch {
      return false;
    }
  };
}

/** Where a session's journal (its `.jsonl` files, with chunk files beside them) is. */
export const vibeJournalDir = (sessionsDir: string, sessionId: string) => join(sessionsDir, sessionId, 'journal');

/** A session folder's name: loose, since the id's shape is Vibe's own (read through the app-server, never parsed here). */
const SESSION_DIR = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const names = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/** Every `.jsonl` under a journal folder, deepest last. */
function journalFiles(dir: string): string[] {
  const found: string[] = [];
  for (const name of names(dir)) {
    const path = join(dir, name);
    const stat = statSync(path, { throwIfNoEntry: false });
    if (stat?.isDirectory()) found.push(...journalFiles(path));
    else if (name.endsWith('.jsonl')) found.push(path);
  }
  return found;
}

/**
 * Vibe's session files under `logs/session/unified/`, for the session index. A change anywhere under a session's
 * folder (its journal above all: Vibe appends to it on every turn) means that session changed; the journal's newest
 * `.jsonl` stands for the session in a full scan. Nothing of Vibe's format is read.
 */
export function vibeSessionFiles(sessionsDir: string): ProviderFiles {
  return {
    sessionOf(relativePath) {
      // Either separator: the watcher's on Windows has `\`.
      const segments = relativePath.split(/[\\/]/).filter(Boolean);
      const [id] = segments;
      // A change directly in `unified/` (Vibe's own housekeeping) is no session's.
      if (!id || segments.length < 2 || !SESSION_DIR.test(id)) return null;
      return { sessionId: id, file: join(sessionsDir, ...segments) };
    },
    files() {
      const files = new Map<string, string>();
      for (const id of names(sessionsDir)) {
        if (!SESSION_DIR.test(id)) continue;
        let newest: { path: string; mtimeMs: number } | null = null;
        for (const path of journalFiles(vibeJournalDir(sessionsDir, id))) {
          const stat = statSync(path, { throwIfNoEntry: false });
          if (stat?.isFile() && (!newest || stat.mtimeMs > newest.mtimeMs)) newest = { path, mtimeMs: stat.mtimeMs };
        }
        if (newest) files.set(id, newest.path);
      }
      return files;
    },
  };
}
