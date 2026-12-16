import type { DatabaseSync } from 'node:sqlite';

/** One page a browser tab opened, as the History view lists it. */
export interface BrowserVisit {
  id: number;
  url: string;
  title: string;
  /** The site's icon (a small `data:` image), when the page had one. */
  favicon: string | null;
  visitedAt: number;
  /** The session whose browser opened it; null for the Browser view. */
  sessionId: string | null;
  /** That session's folder, for its label once the session is gone. */
  project: string | null;
  /** The session's agent opened it (the `browser` tools' open). */
  byAgent: boolean;
  /** Its browser profile (null: Default). */
  profileId: string | null;
}

/** What a tab reports when it opens a page. */
export interface VisitInput {
  url: string;
  title: string;
  tabId: string;
  sessionId: string | null;
  project: string | null;
  byAgent: boolean;
  profileId: string | null;
}

/** Which visits a list or a clear works on: those whose time is in [from, to), of one session; any when left out. */
export interface VisitFilter {
  query?: string;
  sessionId?: string;
  from?: number;
  to?: number;
}

interface Row {
  id: number;
  url: string;
  title: string;
  favicon: string | null;
  visited_at: number;
  session_id: string | null;
  project: string | null;
  by_agent: number;
  profile_id: string;
}

/** How many visits the history keeps: the oldest go first. */
export const VISITS_KEEP = 5000;
/** And for how long. */
export const VISITS_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
/** Old visits are dropped once every this many, not on each one. */
const PRUNE_EVERY = 50;

/** The address without its `#…`: a page that only moves to another anchor is the same page. */
export function withoutHash(url: string): string {
  const at = url.indexOf('#');
  return at < 0 ? url : url.slice(0, at);
}

/** The origin an icon is kept under; null for an address without one. */
function originOf(url: string): string | null {
  try {
    const origin = new URL(url).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

const likeText = (text: string): string => text.replace(/[\\%_]/g, (c) => `\\${c}`);

const toVisit = (row: Row): BrowserVisit => ({
  id: row.id,
  url: row.url,
  title: row.title,
  favicon: row.favicon,
  visitedAt: row.visited_at,
  sessionId: row.session_id,
  project: row.project,
  byAgent: row.by_agent === 1,
  profileId: row.profile_id || null,
});

/**
 * The browser's history as visits (`browser_visits`), for the History view: one row per page a tab opened. A reload,
 * or a move to another anchor on the same page, updates the tab's last row instead of adding one. Kept on this
 * computer, capped at `VISITS_KEEP` rows and `VISITS_MAX_AGE_MS`. The address bar's suggestions stay in
 * `browser_history` (`history.ts`); a visit removed here takes its page out of those too once no visit to it is left.
 */
export class BrowserVisits {
  private readonly statements;
  private sincePrune = 0;

  constructor(private readonly db: DatabaseSync) {
    this.statements = {
      lastOfTab: db.prepare('SELECT id, url FROM browser_visits WHERE tab_id = ? ORDER BY id DESC LIMIT 1'),
      insert: db.prepare('INSERT INTO browser_visits (url, origin, title, visited_at, tab_id, session_id, project, by_agent, profile_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
      touch: db.prepare("UPDATE browser_visits SET visited_at = ?, title = CASE WHEN ? = '' THEN title ELSE ? END, by_agent = MAX(by_agent, ?) WHERE id = ?"),
      title: db.prepare('UPDATE browser_visits SET title = ? WHERE id = ?'),
      icon: db.prepare('INSERT INTO browser_visit_icons (origin, favicon) VALUES (?, ?) ON CONFLICT (origin) DO UPDATE SET favicon = excluded.favicon'),
      byId: db.prepare('SELECT url, profile_id FROM browser_visits WHERE id = ?'),
      remove: db.prepare('DELETE FROM browser_visits WHERE id = ?'),
      pruneAge: db.prepare('DELETE FROM browser_visits WHERE visited_at < ?'),
      pruneCount: db.prepare('DELETE FROM browser_visits WHERE id NOT IN (SELECT id FROM browser_visits ORDER BY visited_at DESC, id DESC LIMIT ?)'),
      // A page's suggestion goes with its last visit (only pages that had one: older suggestions stay).
      suggestion: db.prepare('DELETE FROM browser_history WHERE url = ? AND profile_id = ? AND NOT EXISTS (SELECT 1 FROM browser_visits WHERE url = ? AND profile_id = ?)'),
      icons: db.prepare('DELETE FROM browser_visit_icons WHERE origin NOT IN (SELECT origin FROM browser_visits WHERE origin IS NOT NULL)'),
      forget: db.prepare('DELETE FROM browser_visits WHERE profile_id = ?'),
    };
  }

  /**
   * A tab opened `input.url`: a new visit, or the tab's last one again when it is the same page (a reload, another
   * anchor), which then takes the new time. Returns the visit's id.
   */
  record(input: VisitInput, now = Date.now()): number {
    const last = this.statements.lastOfTab.get(input.tabId) as { id: number; url: string } | undefined;
    if (last && withoutHash(last.url) === withoutHash(input.url)) {
      const title = input.title.slice(0, 500);
      this.statements.touch.run(now, title, title, input.byAgent ? 1 : 0, last.id);
      return last.id;
    }
    const result = this.statements.insert.run(input.url, originOf(input.url), input.title.slice(0, 500), now, input.tabId, input.sessionId, input.project, input.byAgent ? 1 : 0, input.profileId ?? '');
    if (++this.sincePrune >= PRUNE_EVERY) this.prune(now);
    return Number(result.lastInsertRowid);
  }

  /** The page's title as it arrives: on the tab's last visit, when that is the same page. */
  title(tabId: string, url: string, title: string): void {
    if (!title) return;
    const last = this.statements.lastOfTab.get(tabId) as { id: number; url: string } | undefined;
    if (last && withoutHash(last.url) === withoutHash(url)) this.statements.title.run(title.slice(0, 500), last.id);
  }

  /** The icon of the site `url` is on, kept once per site. */
  icon(url: string, favicon: string): void {
    const origin = originOf(url);
    if (origin) this.statements.icon.run(origin, favicon);
  }

  /** The visits that match, newest first: by title or address (any case), of one session, in a time range. */
  list(filter: VisitFilter, limit: number): BrowserVisit[] {
    const { where, params } = this.where(filter);
    const rows = this.db
      .prepare(
        `SELECT v.*, i.favicon FROM browser_visits v
         LEFT JOIN browser_visit_icons i ON i.origin = v.origin
         ${where} ORDER BY v.visited_at DESC, v.id DESC LIMIT ?`,
      )
      .all(...params, limit) as unknown as Row[];
    return rows.map(toVisit);
  }

  /** Removes one visit. */
  remove(id: number): void {
    const row = this.statements.byId.get(id) as { url: string; profile_id: string } | undefined;
    if (!row) return;
    this.transaction(() => {
      this.statements.remove.run(id);
      this.dropSuggestion(row.url, row.profile_id);
      this.statements.icons.run();
    });
  }

  /**
   * Removes the visits that match (a day, a session's, or all of them with an empty filter). Clearing all also empties
   * the address bar's suggestions. Returns how many went.
   */
  clear(filter: Omit<VisitFilter, 'query'>): number {
    const { where, params } = this.where(filter);
    const all = filter.sessionId === undefined && filter.from === undefined && filter.to === undefined;
    let count = 0;
    this.transaction(() => {
      const pages = this.db.prepare(`SELECT DISTINCT url, profile_id FROM browser_visits v ${where}`).all(...params) as Array<{ url: string; profile_id: string }>;
      count = Number(this.db.prepare(`DELETE FROM browser_visits AS v ${where}`).run(...params).changes);
      if (all) {
        this.db.exec('DELETE FROM browser_history; DELETE FROM browser_visit_icons;');
        return;
      }
      for (const page of pages) this.dropSuggestion(page.url, page.profile_id);
      this.statements.icons.run();
    });
    return count;
  }

  /** Forgets a browser profile's visits (Reset or Delete; null: the Default profile's). */
  forget(profileId: string | null): void {
    this.statements.forget.run(profileId ?? '');
    this.statements.icons.run();
  }

  /** Drops visits older than `VISITS_MAX_AGE_MS` and past the newest `keep`. */
  prune(now = Date.now(), keep = VISITS_KEEP): void {
    this.sincePrune = 0;
    this.statements.pruneAge.run(now - VISITS_MAX_AGE_MS);
    this.statements.pruneCount.run(keep);
    this.statements.icons.run();
  }

  private dropSuggestion(url: string, profileId: string): void {
    this.statements.suggestion.run(url, profileId, url, profileId);
  }

  private where(filter: VisitFilter): { where: string; params: Array<string | number> } {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    const query = filter.query?.trim();
    if (query) {
      const pattern = `%${likeText(query)}%`;
      clauses.push("(v.url LIKE ? ESCAPE '\\' OR v.title LIKE ? ESCAPE '\\')");
      params.push(pattern, pattern);
    }
    if (filter.sessionId !== undefined) {
      clauses.push('v.session_id = ?');
      params.push(filter.sessionId);
    }
    if (filter.from !== undefined) {
      clauses.push('v.visited_at >= ?');
      params.push(filter.from);
    }
    if (filter.to !== undefined) {
      clauses.push('v.visited_at < ?');
      params.push(filter.to);
    }
    return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
  }

  private transaction(run: () => void): void {
    this.db.exec('BEGIN');
    try {
      run();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
