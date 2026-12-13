import type { LogLevel } from '@seshboard/protocol';
import type { RawSessionInfo, SessionSource } from '../../claude/sessionSource.ts';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import { vibeMessages } from './vibeEvents.ts';
import { vibeEditAnchor, vibeForkAnchor } from './vibeFork.ts';
import type { VibeAppServer } from './vibeAppServer.ts';
import type { HistoryItem, VibeSessionItem } from './vibeProtocol.ts';

/** Sessions asked for per page of `session/list` (its own maximum). */
const PAGE_SIZE = 500;

/** A stop for a cursor that never ends (a Vibe bug must not loop forever). */
const MAX_PAGES = 200;

/** A list is asked again at least this often, even when no journal file changed. */
const MAX_LIST_AGE_MS = 10 * 60_000;

/** A session as a session in the sidebar; undefined for an archived one, or one without a prompt yet. A subagent's is left out by the caller (`VibeSourceOptions.subagent`). */
export function vibeSessionInfo(item: VibeSessionItem): RawSessionInfo | undefined {
  if (item.archivedAt !== null && item.archivedAt !== undefined) return undefined;
  const title = item.title?.trim() || undefined;
  const preview = item.preview?.trim() || undefined;
  if (!title && !preview) return undefined;
  return {
    sessionId: item.id,
    provider: 'vibe',
    // Vibe names a session later: until then the first prompt is its title.
    summary: title ?? preview!,
    ...(title ? { customTitle: title } : {}),
    ...(preview ? { firstPrompt: preview } : {}),
    lastModified: item.updatedAt,
    ...(typeof item.createdAt === 'number' ? { createdAt: item.createdAt } : {}),
    ...(item.cwd ? { cwd: item.cwd } : {}),
    origin: 'cli',
  };
}

export interface VibeSourceOptions {
  log?: (level: LogLevel, message: string) => void;
  /**
   * What the journal files are now (their names, sizes and times). While it stays the same, a timed `list()` answers
   * from the last list instead of asking Vibe, so an idle app-server isn't started again on every refresh.
   */
  changes?: () => string;
  maxListAgeMs?: number;
  /**
   * Whether a session that has a parent is a subagent's (it opens from its parent, and stays out of the list). A fork
   * has a parent too, so `parentSessionId` alone says nothing: Vibe marks a subagent with `subagent_spawn_key` in its
   * `listing-summary.json` (`vibeSubagentCheck`). Without it, or when it can't tell, a session stays in the list.
   */
  subagent?: (sessionId: string) => boolean;
  now?: () => number;
}

/**
 * Reads Mistral Vibe's sessions through `vibe-app-server` (`session/list`, `session/history/list`), never from its
 * files: they are a journal format of Vibe's own. A Vibe that isn't installed, or a server that crashed or timed out,
 * leaves the sessions as they were last listed (none before the first list) and is logged once until it works again.
 * A transcript that can't be read throws, so the view says so rather than show nothing.
 */
export function vibeSessionSource(server: VibeAppServer, { log = () => {}, changes, maxListAgeMs = MAX_LIST_AGE_MS, subagent, now = Date.now }: VibeSourceOptions = {}): SessionSource {
  /** What failed and was logged: logged again only after it worked once. */
  const failing = new Set<string>();
  const attempt = async <T>(what: string, run: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      const result = await run();
      failing.delete(what);
      return result;
    } catch (error) {
      if (!failing.has(what)) log('warn', `Vibe: ${what} failed: ${(error as Error).message}`);
      failing.add(what);
      return fallback;
    }
  };
  /** The last list that worked: a server that fails for a moment doesn't empty the sidebar. */
  let lastList: RawSessionInfo[] = [];
  /** The sessions behind it, for a transcript's model and one session's details. */
  let lastItems = new Map<string, VibeSessionItem>();
  /** When it was listed, and what the journal files were then; null until a list worked. */
  let listed: { at: number; changes: string | null } | null = null;

  const listSessions = async (): Promise<VibeSessionItem[]> => {
    const items: VibeSessionItem[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const { items: pageItems, nextCursor }: { items: VibeSessionItem[]; nextCursor: string | null } = await server.request('session/list', { cursor, limit: PAGE_SIZE, includeArchived: false });
      items.push(...pageItems);
      if (!nextCursor || nextCursor === cursor) break;
      cursor = nextCursor;
    }
    return items;
  };

  const changesNow = () => {
    try {
      return changes?.() ?? null;
    } catch {
      return null;
    }
  };

  const isSubagent = (item: VibeSessionItem) => !!item.parentSessionId && !!subagent?.(item.id);

  /** The list, asked again when a journal file changed or it is old; what failed keeps the last one. */
  const refresh = async (): Promise<boolean> => {
    const current = changesNow();
    if (listed && current !== null && current === listed.changes && now() - listed.at < maxListAgeMs) return true;
    const items = await attempt('listing sessions', listSessions, null);
    if (!items) return false;
    const infos: RawSessionInfo[] = [];
    const byId = new Map<string, VibeSessionItem>();
    const seen = new Set<string>();
    for (const item of items) {
      // A subagent's session opens from its parent's tool call; an archived one stays archived.
      if (isSubagent(item) || (item.archivedAt !== null && item.archivedAt !== undefined)) continue;
      // The same session twice (a cursor that repeats): once.
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      byId.set(item.id, item);
      const info = vibeSessionInfo(item);
      if (info) infos.push(info);
    }
    lastList = infos;
    lastItems = byId;
    listed = { at: now(), changes: current };
    return true;
  };

  /** One session as `session/list` gives it: from the last list when it has it, else a fresh one. */
  const session = async (sessionId: string): Promise<VibeSessionItem | undefined> => {
    if (lastItems.has(sessionId)) return lastItems.get(sessionId);
    const items = await attempt('listing sessions', listSessions, null);
    if (!items) return undefined;
    return items.find((item) => item.id === sessionId);
  };

  const history = async (sessionId: string): Promise<HistoryItem[]> => {
    const all: HistoryItem[] = [];
    let cursor: string | null = null;
    try {
      for (let page = 0; page < MAX_PAGES; page++) {
        const { items, nextCursor }: { items: HistoryItem[]; nextCursor: string | null } = await server.request('session/history/list', { sessionId, page: { cursor, limit: PAGE_SIZE, direction: 'forward' } });
        all.push(...items);
        if (!nextCursor || nextCursor === cursor) break;
        cursor = nextCursor;
      }
    } catch (error) {
      throw new Error(`Couldn't read this Vibe session: ${(error as Error).message}`);
    }
    return all;
  };

  return {
    async list() {
      await refresh();
      return lastList;
    },
    async info(sessionId) {
      const item = await session(sessionId);
      return item && !isSubagent(item) ? vibeSessionInfo(item) : undefined;
    },
    async messages(sessionId): Promise<RawSessionMessage[]> {
      // The session's own model stands above `setup/status`'s `activeModel`: they can differ.
      const { model } = (await session(sessionId)) ?? {};
      return vibeMessages(await history(sessionId), model ?? null);
    },
    async rename(sessionId, title) {
      await server.request('session/rename', { sessionId, title });
      // The name is Vibe's own now, but nothing in its journal changed: the next list is asked again, and the one in
      // hand already says the new name, so a rename shows at once.
      const item = lastItems.get(sessionId);
      if (item) lastItems.set(sessionId, { ...item, title });
      lastList = lastList.map((info) => (info.sessionId === sessionId ? { ...info, summary: title, customTitle: title } : info));
      listed = null;
    },

    async fork(sessionId, upToMessageId, options) {
      // Vibe forks at a user message and keeps its whole turn: the anchor is the user message of the picked one's
      // turn, or the one before the prompt's own for Edit and resend (vibeFork.ts).
      const anchor = options?.editing ? vibeEditAnchor(await history(sessionId), options.editing) : vibeForkAnchor(await history(sessionId), upToMessageId);
      const { state } = await server.request('session/fork', { sourceSessionId: sessionId, entryId: anchor.id, attach: false });
      return state.session.id;
    },
  };
}
