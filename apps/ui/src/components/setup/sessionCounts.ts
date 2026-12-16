/** What step 2 reads from a session row. */
export interface CountedRow {
  projectRoot: string;
  updatedAt: number;
  /** Started or continued in Seshboard: listed whatever the sidebar's scope. */
  inApp: boolean;
}

export interface ProjectFound {
  root: string;
  /** Its newest session's last activity. */
  lastUsed: number;
}

export interface ProjectsFound {
  /** Most recent first. */
  projects: ProjectFound[];
  /** Sessions from other apps (a terminal, an editor), which the sidebar lists only with the switch on. */
  otherSessions: number;
}

/** The projects found in the sessions, most recent first, and how many sessions came from other apps. */
export function findProjects(rows: readonly CountedRow[]): ProjectsFound {
  const projects = new Map<string, ProjectFound>();
  let otherSessions = 0;
  for (const row of rows) {
    const project = projects.get(row.projectRoot);
    if (project) project.lastUsed = Math.max(project.lastUsed, row.updatedAt);
    else projects.set(row.projectRoot, { root: row.projectRoot, lastUsed: row.updatedAt });
    if (!row.inApp) otherSessions++;
  }
  return {
    projects: [...projects.values()].sort((a, b) => b.lastUsed - a.lastUsed || a.root.localeCompare(b.root)),
    otherSessions,
  };
}

/** The projects shown before "+ N more projects", unless the list is expanded. */
export const PROJECTS_SHOWN = 6;

/** The projects to show and how many more there are. */
export function projectsCut(projects: readonly ProjectFound[], expanded: boolean): { shown: ProjectFound[]; more: number } {
  if (expanded || projects.length <= PROJECTS_SHOWN) return { shown: [...projects], more: 0 };
  return { shown: projects.slice(0, PROJECTS_SHOWN), more: projects.length - PROJECTS_SHOWN };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The step's heading: "Seshboard found 16 projects", or the way to add a first project. */
export function projectsHeading(found: number): string {
  if (found === 0) return "Let's add your first project";
  return `Seshboard found ${plural(found, 'project', 'projects')}`;
}

/** The All projects box: on when every project is added, mixed when some are. */
export function allState(roots: readonly string[], added: ReadonlySet<string>): boolean | 'mixed' {
  const count = roots.filter((root) => added.has(root)).length;
  return count === 0 ? false : count === roots.length ? true : 'mixed';
}

/** The switch's label: "Show 55 sessions from other apps". */
export const otherSessionsLabel = (n: number): string => `Show ${plural(n, 'session', 'sessions')} from other apps`;
