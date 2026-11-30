import { joinWords, PROVIDER_NAMES, SESSION_PROVIDERS, type SessionProvider } from '@seshboard/protocol/client';

/** What step 2 reads from a session row. */
export interface CountedRow {
  projectRoot: string;
  updatedAt: number;
  provider: SessionProvider;
}

export interface ProjectCount {
  root: string;
  sessions: number;
  /** Its newest session's last activity. */
  lastUsed: number;
}

export interface SessionCounts {
  total: number;
  /** Most recent first. */
  projects: ProjectCount[];
  /** Per agent, in `SESSION_PROVIDERS` order, only the agents with sessions. */
  byProvider: Array<{ provider: SessionProvider; sessions: number }>;
}

/** The sessions found, by project (most recent first) and by agent. */
export function countSessions(rows: readonly CountedRow[]): SessionCounts {
  const projects = new Map<string, ProjectCount>();
  const providers = new Map<SessionProvider, number>();
  for (const row of rows) {
    const project = projects.get(row.projectRoot);
    if (project) {
      project.sessions++;
      project.lastUsed = Math.max(project.lastUsed, row.updatedAt);
    } else projects.set(row.projectRoot, { root: row.projectRoot, sessions: 1, lastUsed: row.updatedAt });
    providers.set(row.provider, (providers.get(row.provider) ?? 0) + 1);
  }
  return {
    total: rows.length,
    projects: [...projects.values()].sort((a, b) => b.lastUsed - a.lastUsed || a.root.localeCompare(b.root)),
    byProvider: SESSION_PROVIDERS.filter((p) => providers.has(p)).map((provider) => ({ provider, sessions: providers.get(provider)! })),
  };
}

/** The projects shown before "+ N more projects", unless the list is expanded. */
export const PROJECTS_SHOWN = 6;

/** The projects to show and how many more there are. */
export function projectsCut(projects: readonly ProjectCount[], expanded: boolean): { shown: ProjectCount[]; more: number } {
  if (expanded || projects.length <= PROJECTS_SHOWN) return { shown: [...projects], more: 0 };
  return { shown: projects.slice(0, PROJECTS_SHOWN), more: projects.length - PROJECTS_SHOWN };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The step's heading: "We found 38 sessions in 7 projects", or the way to add a first project. */
export function sessionsHeading(counts: SessionCounts): string {
  if (counts.total === 0) return "Let's add your first project";
  return `We found ${plural(counts.total, 'session', 'sessions')} in ${plural(counts.projects.length, 'project', 'projects')}`;
}

/** "29 Claude Code and 6 GitHub Copilot": only the agents with sessions. */
export function agentsLine(counts: SessionCounts): string {
  return joinWords(counts.byProvider.map(({ provider, sessions }) => `${sessions} ${PROVIDER_NAMES[provider]}`));
}
