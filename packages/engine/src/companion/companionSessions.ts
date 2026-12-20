import { PROVIDER_NAMES, archivedSince, isSameOrInside, listedInMainList, type CompanionSession, type CompanionStatus, type LiveSession, type PermissionRequest, type SessionHostInfo, type SessionSummary } from '@seshboard/protocol';

/** What the engine knows about sessions: transcripts, running processes, and the ones this app runs. */
export interface SessionSources {
  summaries: readonly SessionSummary[];
  live: readonly LiveSession[];
  hosts: readonly SessionHostInfo[];
  /** Permission prompts, questions and plans the sessions this app runs are waiting on. */
  permissions?: readonly PermissionRequest[];
  /** Sessions with an unsent message or a queued prompt: listed whatever their age, as the sidebar keeps them. */
  kept?: ReadonlySet<string>;
}

const activeHost = (host: SessionHostInfo | undefined): host is SessionHostInfo => !!host && host.state !== 'closed' && host.state !== 'error';

/** A running host's state in the registry's terms, as the sidebar merges them (`hostAsLive` in the UI). */
function hostLive(host: SessionHostInfo): Pick<LiveSession, 'status' | 'background'> {
  const status = host.state === 'needs-you' ? 'needs-you' : host.state === 'idle' ? 'idle' : 'running';
  return { status, background: host.backgroundTasks.map((t) => t.description) };
}

/** How a session is doing, in the sidebar's order of urgency (`rowStatus` in the UI). */
export function companionStatus(summary: SessionSummary | null, live: LiveSession | null, host: SessionHostInfo | undefined): CompanionStatus {
  // Sessions running in this app report their own state; it is more precise than the registry.
  const state = activeHost(host) ? hostLive(host) : live;
  if (state?.status === 'needs-you') return 'needs-you';
  if (state?.status === 'running') return 'working';
  if (host?.state === 'error') return 'error';
  if (summary?.unread) return 'unread';
  if (state?.status === 'idle') return state.background?.length ? 'background' : 'idle';
  return 'stopped';
}

const realBranch = (branch: string | null) => (branch && branch !== 'HEAD' ? branch : null);

interface Listing {
  status: CompanionStatus;
  pinned: boolean;
  archivedAt: number | null;
  /** When the user unarchived it by hand; listed until there's activity after it. */
  restoredAt: number | null;
  unread: boolean;
  updatedAt: number;
  /** Running in this app, or a process this app started. */
  openInApp: boolean;
  /** An unsent message or a queued prompt waits in it. */
  keep?: boolean;
}

/**
 * Whether Seshboard's sidebar shows the session in its main list rather than under Archived: the sidebar's own rule
 * (`listedInMainList`, which its `isActive` uses too), with the archive days from Settings › Projects and sessions.
 */
export function listedInSidebar(s: Listing, now: number, archiveAfterDays: number): boolean {
  return listedInMainList(
    {
      attention: s.status === 'needs-you' || s.status === 'error',
      working: s.status === 'working',
      pinned: s.pinned,
      archivedAt: s.archivedAt,
      restoredAt: s.restoredAt,
      unread: s.unread,
      updatedAt: s.updatedAt,
      openInApp: s.openInApp,
      keep: s.keep ?? false,
    },
    now,
    archiveAfterDays,
  );
}

export interface ListingOptions {
  now?: number;
  /** The session open in Seshboard: listed even when archived or out of scope, as the sidebar keeps it. */
  keep?: string | null;
  /** More sessions listed however old or done, as `keep` is: the companions' chats a paired computer opens (#424). */
  keepAll?: ReadonlySet<string>;
  /** The sidebar's choice: only sessions from Seshboard (the default), or every session. */
  scope?: 'switchboard' | 'all';
  /** Settings › Projects and sessions: finished sessions are archived after this many days. */
  archiveAfterDays: number;
}

/** A session in the sidebar's Done (Archived), with when it went there. */
export interface DoneSession {
  summary: SessionSummary;
  title: string;
  branch: string | null;
  archivedAt: number;
  /** It went there by itself, after the archive days, rather than marked done. */
  inactive: boolean;
}

/**
 * The sessions Seshboard's sidebar lists under Done, under its scope, most recently done first: those whose transcript
 * is indexed (a session still starting is never done). Every indexed session in scope is in one of the two: here or
 * in `companionSessions`, with the same rule (`listedInSidebar`, which leaves reminders out as it does).
 */
export function doneSessions(sources: SessionSources, { now = Date.now(), scope = 'all', archiveAfterDays }: Omit<ListingOptions, 'keep'>): DoneSession[] {
  const live = new Map(sources.live.map((l) => [l.sessionId, l]));
  const hosts = new Map(sources.hosts.map((h) => [h.sessionId, h]));
  const out: DoneSession[] = [];
  for (const summary of sources.summaries) {
    const l = live.get(summary.id) ?? null;
    const host = hosts.get(summary.id);
    if (scope === 'switchboard' && !(summary.inApp || l?.origin === 'app')) continue;
    const status = companionStatus(summary, l, host);
    const updatedAt = Math.max(summary.updatedAt, l && l.status !== 'idle' ? (l.updatedAt ?? 0) : 0);
    const archivedAt = archivedSince(
      {
        attention: status === 'needs-you' || status === 'error',
        working: status === 'working',
        pinned: summary.pinned,
        archivedAt: summary.archivedAt,
        restoredAt: summary.restoredAt,
        unread: summary.unread,
        updatedAt,
        openInApp: activeHost(host) || l?.origin === 'app',
        keep: sources.kept?.has(summary.id) ?? false,
      },
      now,
      archiveAfterDays,
    );
    if (archivedAt === null) continue;
    out.push({ summary, title: summary.customTitle ?? (l?.name || summary.title), branch: summary.worktree?.branch ?? realBranch(summary.gitBranch), archivedAt, inactive: archivedAt !== summary.archivedAt });
  }
  return out.sort((a, b) => b.archivedAt - a.archivedAt);
}

/**
 * The sessions Seshboard's sidebar lists outside Archived, under its scope: indexed ones, and running ones that
 * haven't written a transcript yet.
 */
export function companionSessions(sources: SessionSources, { now = Date.now(), keep = null, keepAll, scope = 'all', archiveAfterDays }: ListingOptions): CompanionSession[] {
  const kept = (id: string) => id === keep || (keepAll?.has(id) ?? false);
  const live = new Map(sources.live.map((l) => [l.sessionId, l]));
  const hosts = new Map(sources.hosts.map((h) => [h.sessionId, h]));
  const out: CompanionSession[] = [];
  const seen = new Set<string>();
  for (const summary of sources.summaries) {
    seen.add(summary.id);
    const l = live.get(summary.id) ?? null;
    const host = hosts.get(summary.id);
    const status = companionStatus(summary, l, host);
    const updatedAt = Math.max(summary.updatedAt, l && l.status !== 'idle' ? (l.updatedAt ?? 0) : 0);
    const openInApp = activeHost(host) || l?.origin === 'app';
    const inApp = summary.inApp || l?.origin === 'app';
    if (!kept(summary.id)) {
      if (scope === 'switchboard' && !inApp) continue;
      const listing = { status, pinned: summary.pinned, archivedAt: summary.archivedAt, restoredAt: summary.restoredAt, unread: summary.unread, updatedAt, openInApp, keep: sources.kept?.has(summary.id) ?? false };
      if (!listedInSidebar(listing, now, archiveAfterDays)) continue;
    }
    out.push({
      id: summary.id,
      agent: PROVIDER_NAMES[summary.provider ?? 'claude'],
      title: summary.customTitle ?? (l?.name || summary.title),
      cwd: (activeHost(host) ? host.cwd : null) ?? summary.cwd,
      projectRoot: summary.projectRoot,
      branch: summary.worktree?.branch ?? realBranch(summary.gitBranch),
      status,
      updatedAt,
      inApp,
    });
  }
  const pending = [...sources.hosts.filter(activeHost).map((h) => ({ id: h.sessionId, cwd: h.cwd, origin: 'app' as const, name: null, at: h.startedAt })), ...sources.live.map((l) => ({ id: l.sessionId, cwd: l.cwd, origin: l.origin, name: l.name, at: l.updatedAt ?? l.startedAt ?? 0 }))];
  for (const p of pending) {
    // SDK processes without a conversation are helpers (command lists, usage), not sessions.
    if (seen.has(p.id) || p.origin === 'sdk') continue;
    seen.add(p.id);
    const host = hosts.get(p.id);
    const l = live.get(p.id) ?? null;
    const status = companionStatus(null, l, host);
    if (!kept(p.id)) {
      if (scope === 'switchboard' && p.origin !== 'app') continue;
      if (!listedInSidebar({ status, pinned: false, archivedAt: null, restoredAt: null, unread: false, updatedAt: p.at, openInApp: p.origin === 'app' }, now, archiveAfterDays)) continue;
    }
    out.push({
      id: p.id,
      agent: PROVIDER_NAMES[host?.provider ?? 'claude'],
      title: p.name ?? 'New session',
      cwd: p.cwd,
      projectRoot: l?.projectRoot ?? p.cwd?.replace(/\/\.claude\/worktrees\/[^/]+.*$/, '') ?? 'Unknown folder',
      branch: null,
      status,
      updatedAt: p.at,
      inApp: p.origin === 'app',
    });
  }
  return out;
}

/**
 * `path` is `folder` or inside it. On Windows without regard to case or slash: VS Code reports `c:\…` where
 * Claude Code writes `C:\…`.
 */
export const isWithin = (path: string, folder: string) => isSameOrInside(path, folder);

/**
 * Whether a session belongs to one of the workspace folders: it works in one of them (or below it), or one of them
 * is inside the folder it works in. No folders means every session.
 */
export function inFolders(session: Pick<CompanionSession, 'cwd' | 'projectRoot'>, folders: readonly string[]): boolean {
  if (folders.length === 0) return true;
  const where = session.cwd ?? session.projectRoot;
  return folders.some((folder) => isWithin(where, folder) || isWithin(folder, where));
}

const URGENCY: Record<CompanionStatus, number> = { 'needs-you': 0, working: 1, error: 2, unread: 3, background: 4, idle: 5, stopped: 6 };

/**
 * The sessions for some folders: what needs you first, then what is working, then the most recent. Past `limit`, what
 * needs you or works stays, and the rest are the newest: many old unread sessions don't push out the one you just used.
 */
export function sessionsFor(all: readonly CompanionSession[], folders: readonly string[], limit = 50): CompanionSession[] {
  const inScope = all.filter((s) => inFolders(s, folders));
  const urgent = (s: CompanionSession) => s.status === 'needs-you' || s.status === 'working';
  const newest = [...inScope].sort((a, b) => b.updatedAt - a.updatedAt);
  const kept = new Set([...newest.filter(urgent), ...newest].map((s) => s.id).filter((id, i, ids) => ids.indexOf(id) === i).slice(0, limit));
  return inScope.filter((s) => kept.has(s.id)).sort((a, b) => URGENCY[a.status] - URGENCY[b.status] || b.updatedAt - a.updatedAt);
}

/** The prompts of these sessions, oldest first. */
export function promptsFor(permissions: readonly PermissionRequest[], sessions: readonly Pick<CompanionSession, 'id'>[], { cards = false }: { cards?: boolean } = {}): PermissionRequest[] {
  const ids = new Set(sessions.map((s) => s.id));
  // Phones and other computers: all of them. `RemoteHub.forClient` then sends each connection what it can show.
  if (cards) return permissions.filter((p) => ids.has(p.sessionId)).sort((a, b) => a.createdAt - b.createdAt);
  // The VS Code companion draws no approval card (docs/seshboard-tools.md) and no MCP server's form: those are answered
  // in Seshboard. Its session still says it needs you.
  return permissions.filter((p) => ids.has(p.sessionId) && !p.approval && !p.elicitation).sort((a, b) => a.createdAt - b.createdAt);
}

/** GitHub's own pages under `github.com/<first>/…` that are not a repository's owner. */
const GITHUB_NOT_OWNERS = new Set(['orgs', 'settings', 'notifications', 'marketplace', 'sponsors', 'topics', 'apps', 'users', 'search', 'login', 'features', 'explore', 'pulls', 'issues', 'codespaces', 'collections', 'trending', 'new', 'organizations']);

/**
 * The GitHub repository (`owner/name`, lowercased) a page in the browser is on, such as an issue, a pull request or a
 * file: `https://github.com/acme/web/issues/412` is `acme/web`. Null for any other page.
 */
export function githubRepoOfPage(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.hostname.toLowerCase() !== 'github.com' && parsed.hostname.toLowerCase() !== 'www.github.com') return null;
  const [owner, name] = parsed.pathname.split('/').filter(Boolean);
  if (!owner || !name || GITHUB_NOT_OWNERS.has(owner.toLowerCase())) return null;
  const valid = /^[A-Za-z0-9._-]+$/;
  if (!valid.test(owner) || !valid.test(name)) return null;
  return `${owner}/${name.replace(/\.git$/i, '')}`.toLowerCase();
}
