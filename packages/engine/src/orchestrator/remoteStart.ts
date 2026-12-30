import { z } from 'zod';
import { computerNameKey, namedApart, RemoteProject, type AgentLevel } from '@seshboard/protocol';

/*
 * start_session on another computer (docs/orchestrator.md): which paired computer, which of its projects is this one,
 * and what list_computers says. Pure, so the matching is tested without a connection.
 */

/** A computer paired with this one (Settings › Remote › Other computers), as the tools see it. */
export interface PairedComputer {
  id: string;
  /** The name shown here: yours, else what it calls itself, with its id when another has the same (`namedApart`). */
  name: string;
  connected: boolean;
  /** What its Seshboard takes beyond every version (`hello`'s features), such as `projects.clone`. */
  features?: readonly string[];
  /** The id that computer gave this one when it allowed it: this computer's device id there. Only where it is needed. */
  deviceId?: string;
}

/** A session on another computer as this one's windows key it: the sidebar's row id (`remoteRowId` in the UI). */
export const remoteSessionKey = (computerId: string, sessionId: string): string => `remote:${computerId}:${sessionId}`;

/** The computer and session of a key `remoteSessionKey` wrote; null for any other id. */
export function parseRemoteKey(key: string): { computerId: string; sessionId: string } | null {
  const match = /^remote:([^:]+):(.+)$/.exec(key.trim());
  return match ? { computerId: match[1]!, sessionId: match[2]! } : null;
}

/** What a repository brings that a session there runs without asking, one line each; empty when nothing. */
export function bringsLines(brings: { hooks: Array<{ event: string; command: string }>; mcpServers: string[]; allow: string[]; plugins: string[]; settings: string[] } | null): Array<[string, string]> {
  if (!brings) return [];
  return [
    ...brings.hooks.map((h): [string, string] => [`Hook (${h.event})`, h.command]),
    ...brings.mcpServers.map((m): [string, string] => ['MCP server', m]),
    ...brings.allow.map((a): [string, string] => ['Allowed without asking', a]),
    ...brings.plugins.map((p): [string, string] => ['Plugin', p]),
    ...brings.settings.map((x): [string, string] => ['Setting', x]),
  ];
}

/** This computer's project, as another computer's are compared with it. */
export interface LocalProject {
  name: string;
  /** The GitHub repositories its folder's remotes point at (`owner/name`, lowercased). */
  repos: readonly string[];
}

const squash = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * A paired computer by its id, or by the name list_computers gave (any case); else what to tell the agent. A name that
 * more than one has is refused, never guessed: the work would go to the wrong computer without a word.
 */
export function findComputer<C extends { id: string; name: string }>(computers: readonly C[], wanted: string): { computer: C } | { error: string } {
  const apart = namedApart(computers);
  const byId = apart.find((c) => c.id === wanted.trim());
  if (byId) return { computer: byId };
  const name = computerNameKey(wanted);
  const match = apart.find((c) => computerNameKey(c.name) === name);
  if (match) return { computer: match };
  const shared = apart.filter((c) => computerNameKey(c.name) === computerNameKey(`${wanted} (${c.id})`));
  if (shared.length) return { error: `More than one paired computer is called "${wanted}". Pick one by its id: ${shared.map((c) => c.name).join(', ')}. Ask the user which one when you can’t tell.` };
  return { error: `No paired computer called "${wanted}". Pick one of: ${apart.map((c) => c.name).join(', ')}.` };
}

/**
 * Another computer's project that is this one. Folders differ between computers, so the GitHub repository decides; by
 * name only where there is nothing to compare: this project has no GitHub remote, or that computer's Seshboard is too
 * old to say its projects' repositories. A project there with another repository is never a match, whatever its name.
 */
export function matchProject(projects: readonly RemoteProject[], local: LocalProject): { project: RemoteProject; by: 'repo' | 'name' } | null {
  if (local.repos.length) {
    const byRepo = projects.find((p) => p.repo && local.repos.includes(p.repo.toLowerCase()));
    if (byRepo) return { project: byRepo, by: 'repo' };
  }
  const name = squash(local.name);
  // With a repository here, a name only counts for a project whose computer can't say its repository.
  const byName = projects.find((p) => squash(p.name) === name && (!local.repos.length || p.repo === undefined));
  return byName ? { project: byName, by: 'name' } : null;
}

/**
 * `matchProject`, plus renamed repositories: a checkout made before GitHub renamed its repository still points at the
 * old name, which GitHub redirects. Without a match by repository, the project there with this project's name whose
 * repository differs has both names looked up (`currentName`: the repository's name now on GitHub, or null when it
 * can't tell) and matches when they are the same repository. Only same-named projects are looked up, so a normal match
 * asks GitHub nothing.
 */
export async function matchProjectFollowingRenames(projects: readonly RemoteProject[], local: LocalProject, currentName: (repo: string) => Promise<string | null>): Promise<{ project: RemoteProject; by: 'repo' | 'name' } | null> {
  const direct = matchProject(projects, local);
  if (direct || !local.repos.length) return direct;
  const name = squash(local.name);
  const candidates = projects.filter((p) => p.repo && squash(p.name) === name);
  if (!candidates.length) return null;
  const here = new Set((await Promise.all(local.repos.map((repo) => currentName(repo)))).filter((repo): repo is string => repo !== null));
  for (const project of candidates) {
    const there = await currentName(project.repo!.toLowerCase());
    if (there && here.has(there)) return { project, by: 'repo' };
  }
  return null;
}

/** `projects.list` from another computer, whose answer is checked here: it comes unchecked. */
export function readProjects(result: unknown): RemoteProject[] {
  const parsed = z.object({ projects: z.array(RemoteProject) }).safeParse(result);
  return parsed.success ? parsed.data.projects : [];
}

/** `options.get` from another computer: its profiles' ids and names, or null when it has none to say (an older version). */
export function readProfiles(result: unknown): Array<{ id: string; name: string }> | null {
  const parsed = z.object({ profiles: z.array(z.object({ id: z.string(), name: z.string() })) }).safeParse(result);
  return parsed.success ? parsed.data.profiles : null;
}

/** One row of list_computers. `project` is this project's name there; null when it has none, undefined while offline. */
export interface ComputerLine {
  name: string;
  connected: boolean;
  project?: string | null;
  /** What agents here may do there (#419): what both computers allow. */
  agents?: AgentLevel;
}

const AGENTS_MAY: Record<AgentLevel, string> = { off: 'agents may do nothing there', start: 'agents may start sessions there and read the ones they started', read: 'agents may start, find and read sessions there', message: 'agents may start, find, read and message sessions there' };

export const NO_COMPUTERS = 'No other computers are paired with Seshboard. The user pairs one in Settings › Remote › Other computers.';

/** list_computers' answer. */
export function writeComputerList(rows: readonly ComputerLine[]): string {
  if (!rows.length) return NO_COMPUTERS;
  const lines = rows.map((row) => {
    if (!row.connected) return `- ${row.name}: not connected now`;
    const may = row.agents ? `; ${AGENTS_MAY[row.agents]}` : '';
    if (row.project) return `- ${row.name}: connected, has this project as "${row.project}"${may}`;
    return `- ${row.name}: connected, does not have this project${may}`;
  });
  return [...lines, 'start_session, find_sessions and read_session take one of these names as their computer. A computer needs this project, and to be connected.'].join('\n');
}
