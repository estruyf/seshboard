import { useEffect } from 'react';
import type { BrowserHistoryEntry, BrowserVisit } from '@seshboard/protocol/client';
import type { EngineClient } from '../engine/connection.ts';
import { useEngineConnection } from '../engine/useEngine.ts';
import { usePreferences } from './preferencesStore.ts';
import { useSessions } from './sessionsStore.ts';
import { BROWSER_OWNER } from '../components/webPreview/browserTabs.ts';

/*
 * The browser's history, kept in the engine (`browser.history.*`), on this computer only: the pages each tab opens,
 * per browser profile, for the address bar's suggestions, and as visits (when, in which session and project, opened
 * by the agent or not) for the History view. Only web pages: not an empty tab, a `data:` page or the app's own.
 */

let client: EngineClient | null = null;

const isWebPage = (url: string): boolean => /^https?:\/\//i.test(url);

/** The tab a visit comes from: its id, its owner (a session, or the Browser view) and its browser profile. */
export interface VisitTab {
  id: string;
  owner: string;
  profileId: string | null;
}

/** How long after the agent's open the tab's navigations count as the agent's (a redirect lands a moment later). */
const AGENT_MS = 10_000;
/** Tabs the session's agent just opened a page in or acted on (the `browser` tools), until when. */
const agentOpens = new Map<string, number>();

/**
 * The session's agent opened a page in `tabId`, or acted on its page (a click, a key, a script): the visits it lands on
 * in the next moments are marked as the agent's.
 */
export function markAgentOpen(tabId: string, now = Date.now()): void {
  agentOpens.set(tabId, now + AGENT_MS);
}

function openedByAgent(tabId: string, now = Date.now()): boolean {
  const until = agentOpens.get(tabId);
  if (until === undefined) return false;
  if (until >= now) return true;
  agentOpens.delete(tabId);
  return false;
}

/** Where a tab's visit happened: the session and its folder, or none for the Browser view. */
function placeOf(owner: string): { sessionId: string | null; project: string | null } {
  if (owner === BROWSER_OWNER) return { sessionId: null, project: null };
  const sessions = useSessions.getState();
  const project = sessions.sessions.get(owner)?.projectRoot ?? sessions.live.get(owner)?.projectRoot ?? sessions.live.get(owner)?.cwd ?? null;
  return { sessionId: owner, project };
}

/**
 * A tab opened `url` (`counted`), or its title changed. It goes in the browser profile's suggestions and, with the tab
 * given, in the History view's visits. A failed save is let go: the next visit tries again.
 */
export function noteVisit(url: string | null | undefined, title: string, counted: boolean, tab: VisitTab | null = null): void {
  if (!client || !url || !isWebPage(url) || url.length > 8000) return;
  const profileId = tab?.profileId ?? null;
  const visit = tab ? { tabId: tab.id, ...placeOf(tab.owner), byAgent: counted && openedByAgent(tab.id) } : {};
  client.call('browser.history.visit', { url, title: title.slice(0, 500), counted, profileId, ...visit }).catch(() => {});
}

/** The site's icon, for the History view (kept once per site). */
export function noteVisitIcon(url: string | null | undefined, favicon: string): void {
  if (!client || !url || !isWebPage(url) || url.length > 8000) return;
  client.call('browser.history.icon', { url, favicon }).catch(() => {});
}

/** The pages in a browser profile's history that match what was typed; none while the engine is away. */
export async function searchHistory(query: string, limit = 50, profileId: string | null = null): Promise<BrowserHistoryEntry[]> {
  if (!client || !query.trim()) return [];
  try {
    return (await client.call('browser.history.search', { query: query.trim().slice(0, 500), limit, profileId })).entries;
  } catch {
    return [];
  }
}

/** How many visits the History view lists at most. */
export const HISTORY_LIST_LIMIT = 1000;

/** The History view's visits, newest first; throws while the engine is away. */
export async function listVisits(query: string, sessionId: string | null): Promise<BrowserVisit[]> {
  if (!client) throw new Error('The engine is not connected.');
  const q = query.trim().slice(0, 500);
  return (await client.call('browser.history.list', { ...(q ? { query: q } : {}), ...(sessionId ? { sessionId } : {}), limit: HISTORY_LIST_LIMIT })).visits;
}

/** Removes one visit. */
export async function removeVisit(id: number): Promise<void> {
  if (!client) throw new Error('The engine is not connected.');
  await client.call('browser.history.remove', { id });
}

/** Clears a day ([from, to)), of one session when given; with neither, all history. Resolves with how many went. */
export async function clearVisits(range: { from: number; to: number } | null, sessionId: string | null): Promise<number> {
  if (!client) throw new Error('The engine is not connected.');
  return (await client.call('browser.history.clear', { ...(range ?? {}), ...(sessionId ? { sessionId } : {}) })).removed;
}

/** Keeps the history while the engine is connected with the browser on. */
export function useBrowserHistorySync(): void {
  const connection = useEngineConnection();
  const connected = connection.status === 'connected' ? connection.client : null;
  const on = usePreferences((s) => s.prefs.browserEnabled);
  useEffect(() => {
    client = on ? connected : null;
  }, [connected, on]);
}
