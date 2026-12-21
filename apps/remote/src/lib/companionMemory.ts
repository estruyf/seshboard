import type { RemoteCompanion, RemoteSessions } from '@seshboard/protocol/remote-client';

/*
 * What this phone knows of each computer's companions from its lists before: which session is whose chat, and how it
 * looks. A list comes late (the app opened, iOS threw the page away), is an old copy, or has a companion this version
 * can't read; until the computer says otherwise, a session that was a companion's chat still is one, and one it had
 * before leads to its chat of now. Pure, with tests; `computers.ts` keeps it.
 */

/** How a companion looks and what its chat's header says: the parts of it that don't change by the minute. */
type Look = Pick<RemoteCompanion, 'id' | 'name' | 'sessionId' | 'projects' | 'appearance' | 'body' | 'color' | 'personaName' | 'chatStyle' | 'canvasName' | 'projectNames'>;

/** A companion as last heard of, with every chat it had (its session goes on under another id), the newest last. */
export type KnownCompanion = Look & { chats: string[] };

export interface Known {
  companions: KnownCompanion[];
  /** What the computer can do, from its last hello: a chat keeps its style while the connection is away. */
  features: string[];
}

export const NOTHING_KNOWN: Known = { companions: [], features: [] };

/** Chats kept per companion: one a day for a month is far more than a history entry or a notification goes back. */
const CHATS = 30;

const lookOf = (c: Look): Look => ({
  id: c.id,
  name: c.name,
  sessionId: c.sessionId,
  projects: c.projects,
  ...(c.appearance ? { appearance: c.appearance } : {}),
  ...(c.body ? { body: c.body } : {}),
  ...(c.color ? { color: c.color } : {}),
  ...(c.personaName ? { personaName: c.personaName } : {}),
  ...(c.chatStyle ? { chatStyle: c.chatStyle } : {}),
  ...(c.canvasName ? { canvasName: c.canvasName } : {}),
  ...(c.projectNames ? { projectNames: c.projectNames } : {}),
});

const isString = (value: unknown): value is string => typeof value === 'string';

/** The companions a computer sent that `checkRemoteSessions` left out, by id: this version can't read them. */
export function unreadCompanions(sent: unknown, list: Pick<RemoteSessions, 'companions'>): string[] {
  const all = (sent as { companions?: unknown } | null)?.companions;
  if (!Array.isArray(all)) return [];
  const read = new Set((list.companions ?? []).map((c) => c.id));
  return all.map((c) => (c as { id?: unknown } | null)?.id).filter(isString).filter((id) => !read.has(id));
}

/** What is known after a list from the computer. One it no longer has is forgotten; one that couldn't be read stays. */
export function remember(known: Known, list: Pick<RemoteSessions, 'companions'>, unread: readonly string[] = []): Known {
  const before = new Map(known.companions.map((c) => [c.id, c]));
  const companions = (list.companions ?? []).map((c): KnownCompanion => {
    const chats = (before.get(c.id)?.chats ?? []).filter((id) => id !== c.sessionId);
    return { ...lookOf(c), chats: (c.sessionId ? [...chats, c.sessionId] : chats).slice(-CHATS) };
  });
  const listed = new Set(companions.map((c) => c.id));
  return { ...known, companions: [...companions, ...known.companions.filter((c) => unread.includes(c.id) && !listed.has(c.id))] };
}

/** A companion as its chat needs it until the computer's list is there: its look, and nothing it does now. */
const standIn = (c: KnownCompanion): RemoteCompanion => ({ ...lookOf(c), paused: false, state: 'idle', working: 0, needsYou: 0, started: [] });

/**
 * The list with the companions it lacks put back: in one the computer sent (`fresh`) only those this version couldn't
 * read, in an old copy or before the first list every one known.
 */
export function withKnown(list: RemoteSessions, known: Known, { fresh, unread = [] }: { fresh: boolean; unread?: readonly string[] }): RemoteSessions {
  const listed = new Set((list.companions ?? []).map((c) => c.id));
  const missing = known.companions.filter((c) => !listed.has(c.id) && (!fresh || unread.includes(c.id)));
  return missing.length ? { ...list, companions: [...(list.companions ?? []), ...missing.map(standIn)] } : list;
}

/** A session of a computer in a history entry, a link or a notification. */
export interface Place {
  sessionId: string;
  /** The companion whose chat it was when it was opened. */
  companion?: string;
  /** Picked by itself, from a list of sessions: a chat a companion had before then opens as it is. */
  asIs?: boolean;
}

/** What to show for it now: a companion's chat of now for one it had before, else the session itself. */
export function placeNow(place: Place, companions: readonly Pick<RemoteCompanion, 'id' | 'sessionId'>[], known: Known): { sessionId: string; companion: string | null } {
  const own = companions.find((c) => c.sessionId === place.sessionId);
  if (own) return { sessionId: place.sessionId, companion: own.id };
  const id = place.companion ?? (place.asIs ? undefined : known.companions.find((c) => c.chats.includes(place.sessionId))?.id);
  const now = id === undefined ? undefined : companions.find((c) => c.id === id);
  return now?.sessionId ? { sessionId: now.sessionId, companion: now.id } : { sessionId: place.sessionId, companion: null };
}

/** A session went on under another id (/clear) before the next list says so: its companion's chat and its row go along. */
export function movedOn(list: RemoteSessions, from: string, to: string): RemoteSessions {
  const row = list.sessions.find((s) => s.id === from);
  return {
    ...list,
    sessions: row && !list.sessions.some((s) => s.id === to) ? [...list.sessions, { ...row, id: to }] : list.sessions,
    ...(list.companions ? { companions: list.companions.map((c) => (c.sessionId === from ? { ...c, sessionId: to } : c)) } : {}),
  };
}

/** What was kept, as it is read back: anything else counts as nothing. */
export function parseKnown(text: string | null): Known {
  try {
    const value = JSON.parse(text ?? 'null') as Partial<Known> | null;
    if (!value || !Array.isArray(value.companions) || !Array.isArray(value.features)) return NOTHING_KNOWN;
    const companions = value.companions.filter((c) => c && isString(c.id) && isString(c.name) && isString(c.projects) && (c.sessionId === null || isString(c.sessionId)) && Array.isArray(c.chats));
    return { companions: companions.map((c) => ({ ...lookOf(c), chats: c.chats.filter(isString) })), features: value.features.filter(isString) };
  } catch {
    return NOTHING_KNOWN;
  }
}
